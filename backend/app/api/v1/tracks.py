# app/api/v1/tracks.py

import asyncio
import logging
from collections import OrderedDict
from itertools import zip_longest
from time import monotonic
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select, and_, text
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import config
from app.core import storage
from app.core.sources import SOURCES, get_source
from app.core.track_source import SourceError
from app.db.session import get_db
from app.models.library import Album, Artist, Track, SourceType, TrackStatus
from app.schemas.track_metadata import TrackMetadata
from app.schemas.tracks import TrackRead
from app.tasks.track_import import enqueue_attempt, enqueue_fetch
from app.core.import_jobs import MESSAGES, PERMANENT, classify_error, fail_job, jobs_available, locked_track, may_schedule, new_job, now_utc
from app.models.track_import_job import TrackImportJob

log = logging.getLogger(__name__)
router = APIRouter(prefix="/tracks", tags=["tracks"])

SEARCH_TIMEOUT = 8


class SearchResponse(BaseModel):
    results: list[TrackMetadata]
    errors: dict[str, str] = {}


class ArtistPage(BaseModel):
    profile: dict
    tracks: list[TrackMetadata]
    albums: list[dict]


def _dedup(items: list[TrackMetadata]) -> list[TrackMetadata]:
    seen: set[str] = set()
    out: list[TrackMetadata] = []
    for md in items:
        key = md.isrc or f"{md.artist_name.lower().strip()}|{md.name.lower().strip()}"
        if key in seen:
            continue
        seen.add(key)
        out.append(md)
    return out


@router.get("/sources", response_model=list[str])
async def search_sources() -> list[str]:
    return list(SOURCES)


@router.get("/search", response_model=SearchResponse)
async def search(
    query: str,
    sources: list[str] | None = Query(None),
    limit: int = Query(40, ge=1, le=50),
) -> SearchResponse:
    names = tuple(sorted(set(sources or SOURCES)))
    try:
        for name in names:
            get_source(name)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    key = (query.strip(), names, limit)
    cached = _search_cache.get(key)
    if cached and monotonic() - cached[0] < 60:
        _search_cache.move_to_end(key)
        return cached[1]
    pending = _search_pending.get(key)
    if pending is None:
        pending = asyncio.create_task(_run_search(key))
        _search_pending[key] = pending
        pending.add_done_callback(lambda task: None if task.cancelled() else task.exception())
    return await asyncio.shield(pending)


_search_cache: OrderedDict[tuple, tuple[float, SearchResponse]] = OrderedDict()
_search_pending: dict[tuple, asyncio.Task] = {}


async def _run_search(key: tuple) -> SearchResponse:
    try:
        result = await _search_sources(*key)
        if not result.errors:
            _search_cache[key] = (monotonic(), result)
            _search_cache.move_to_end(key)
            if len(_search_cache) > 128:
                _search_cache.popitem(last=False)
        return result
    finally:
        _search_pending.pop(key, None)


async def _search_sources(query: str, names: tuple[str, ...], limit: int) -> SearchResponse:
    try:
        getters = [get_source(n) for n in names]
    except ValueError as e:
        raise HTTPException(400, str(e))

    results = await asyncio.gather(
        *(asyncio.wait_for(s.search(query, min(limit, max(10, (limit * 2 + len(getters) - 1) // len(getters)))), timeout=SEARCH_TIMEOUT) for s in getters),
        return_exceptions=True,
    )

    successful: list[list[TrackMetadata]] = []
    errors: dict[str, str] = {}
    for src, res in zip(getters, results):
        if isinstance(res, BaseException):
            if isinstance(res, asyncio.TimeoutError):
                errors[src.name] = "timeout"
                log.warning("source %s: timeout (%ss)", src.name, SEARCH_TIMEOUT)
            else:
                errors[src.name] = str(res) or type(res).__name__
                log.error(
                    "source %s failed: %r", src.name, res,
                    exc_info=(type(res), res, res.__traceback__),
                )
            continue
        successful.append(res)
    interleaved = [track for batch in zip_longest(*successful) for track in batch if track is not None]
    return SearchResponse(results=_dedup(interleaved)[:limit], errors=errors)


@router.get("/artist/{source}/{external_id}", response_model=ArtistPage)
async def artist_page(
    source: str,
    external_id: str,
    limit: int = Query(25, ge=1, le=50),
) -> ArtistPage:
    try:
        src = get_source(source)
    except ValueError as e:
        raise HTTPException(400, str(e))
    try:
        profile, tracks, albums = await asyncio.gather(
            src.artist_profile(external_id),
            src.artist_tracks(external_id, limit),
            src.artist_albums(external_id, limit),
        )
    except NotImplementedError:
        raise HTTPException(400, f"{source}: страницы артистов не поддерживаются")
    except SourceError as e:
        raise HTTPException(502, str(e))
    return ArtistPage(profile=profile, tracks=tracks, albums=albums)


@router.get("/album/{source}/{external_id}", response_model=list[TrackMetadata])
async def album_page(source: str, external_id: str) -> list[TrackMetadata]:
    try:
        return await get_source(source).album_tracks(external_id)
    except NotImplementedError:
        raise HTTPException(400, f"{source}: альбомы не поддерживаются")
    except SourceError as e:
        raise HTTPException(502, str(e))
    except ValueError as e:  # неизвестный источник
        raise HTTPException(400, str(e))


@router.get("/sources/health")
async def sources_health() -> dict:
    from app.core.deezer_source import get_parser as dz_parser
    from app.core.yt_source import get_parser as yt_parser

    async def probe(get_parser) -> object:
        try:
            return await asyncio.to_thread(lambda: get_parser().stats())
        except Exception as e:  # нет куки / ARL: показываем причину, а не 500
            return {"error": str(e)}

    return {"youtube": await probe(yt_parser), "deezer": await probe(dz_parser)}


async def _get_or_create_artist(db: AsyncSession, md: TrackMetadata, source: SourceType) -> Artist:
    if md.artist_external_id:
        await db.execute(text("select pg_advisory_xact_lock(9241, hashtext(:key))"), {"key": f"{source.value}:{md.artist_external_id}"})
        artist = await db.scalar(
            select(Artist).where(
                and_(Artist.external_id == md.artist_external_id, Artist.source == source)
            )
        )
        if artist is not None:
            return artist

    artist = Artist(
        name=md.artist_name, external_id=md.artist_external_id, source=source
    )
    db.add(artist)
    await db.flush()
    return artist


async def _get_or_create_album(db: AsyncSession, md: TrackMetadata, artist: Artist) -> Album | None:
    if not md.album_name or not md.album_cover_url:
        return None

    album = await db.scalar(
        select(Album).where(and_(Album.artist_id == artist.id, Album.title == md.album_name))
    )
    if album is not None:
        return album

    album = Album(
        title=md.album_name,
        artist_id=artist.id,
        cover_url=md.album_cover_url,
        external_id=md.album_external_id,
    )
    db.add(album)
    await db.flush()
    return album


async def _public_track(db, track, known_enabled=None):
    if track.status == TrackStatus.READY:
        return TrackRead.model_validate(track)
    enabled = known_enabled if known_enabled is not None else await jobs_available(db)
    job = await db.get(TrackImportJob, track.id) if enabled else None
    clock = now_utc()
    if track.status == TrackStatus.PENDING:
        stale = job.lease_until <= clock if job else may_schedule(track, None, clock)
        return TrackRead.model_validate(track).model_copy(update={
            "preparation": "stale" if stale else job.phase if job else "queued",
        })
    code = job.failure_code if job else classify_error(track.error)
    return TrackRead.model_validate(track).model_copy(update={
        "preparation": code, "retryable": code not in PERMANENT, "error": MESSAGES.get(code, MESSAGES["temporary"]),
    })


async def _dispatch(db, track, job):
    generation, track_id = job.generation, track.id
    await db.commit()
    try:
        await asyncio.wait_for(asyncio.to_thread(enqueue_attempt, track_id, generation), timeout=5)
    except Exception:
        # A late publish is harmless: the consumer will refuse a terminal or superseded generation.
        current = await locked_track(db, track_id)
        owned = await db.get(TrackImportJob, track_id, populate_existing=True)
        if current is not None and owned is not None and owned.generation == generation and owned.phase == "queued":
            fail_job(current, owned, "worker_unavailable", now_utc())
            await db.commit()
        log.warning("audio preparation dispatch failed for track id=%s", track_id)


@router.post("/import", response_model=TrackRead)
async def import_track(track_metadata: TrackMetadata, retry: bool = False, db: AsyncSession = Depends(get_db)):
    source = SourceType(track_metadata.source.value)
    # Serialize the creation path, including the case where the track row does not exist yet.
    await db.execute(text("select pg_advisory_xact_lock(9240, hashtext(:key))"), {"key": f"{source.value}:{track_metadata.external_id}"})
    track = await db.scalar(select(Track).where(
        Track.external_id == track_metadata.external_id, Track.source == source,
    ).with_for_update())
    fresh = track is None

    if fresh:
        artist = await _get_or_create_artist(db, track_metadata, source)
        album = await _get_or_create_album(db, track_metadata, artist)
        track = Track(
            external_id=track_metadata.external_id, name=track_metadata.name,
            duration=timedelta(seconds=track_metadata.duration_seconds), source=source,
            artists=[artist], album=album, license_url=track_metadata.license_url, status=TrackStatus.PENDING,
        )
        db.add(track)
        await db.flush()
        await db.refresh(track)

    enabled = await jobs_available(db)
    if not enabled:
        # Rolling-deployment compatibility until the separate lease table has been migrated.
        if fresh or (retry and track.status == TrackStatus.FAILED and classify_error(track.error) not in (PERMANENT | {'rate_limited'})):
            track.status, track.error = TrackStatus.PENDING, None
            await db.commit()
            try:
                await asyncio.wait_for(asyncio.to_thread(enqueue_fetch, source.value, track.external_id), timeout=5)
            except Exception:
                raise HTTPException(503, "Сервис подготовки треков сейчас недоступен.") from None
        return await _public_track(db, track, False)

    job = await db.get(TrackImportJob, track.id)
    clock = now_utc()
    if retry and job is None and track.status == TrackStatus.FAILED and classify_error(track.error) == 'rate_limited':
        job = new_job(db, track, None, clock)
        fail_job(track, job, 'rate_limited', clock)
        await db.commit()
    elif fresh or may_schedule(track, job, clock, explicit=retry):
        await _dispatch(db, track, new_job(db, track, job, clock))
    return await _public_track(db, track, True)


@router.get("/{track_id}", response_model=TrackRead)
async def get_track_by_id(track_id: int, db: AsyncSession = Depends(get_db)):
    track = await db.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "Track not found")
    return await _public_track(db, track)


@router.post("/{track_id}/repair", response_model=TrackRead)
async def repair_track(track_id: int, db: AsyncSession = Depends(get_db)):
    track = await locked_track(db, track_id)
    if track is None:
        raise HTTPException(404, "Track not found")
    if track.status != TrackStatus.READY:
        return await _public_track(db, track)

    if track.file_url:
        try:
            exists = await asyncio.wait_for(storage.object_exists("music-tracks", track.file_url), timeout=4)
        except Exception:
            raise HTTPException(503, "Хранилище аудио сейчас недоступно.") from None
        if exists:
            # Fresh stream redirect on the next playback attempt; do not download again.
            return await _public_track(db, track)
    if not track.external_id or track.source == SourceType.USER_UPLOAD:
        raise HTTPException(409, "Файл этой записи отсутствует; исходный файл нужен заново.")
    if not await jobs_available(db):
        raise HTTPException(503, "Восстановление файлов пока недоступно.")
    job = await db.get(TrackImportJob, track.id)
    await _dispatch(db, track, new_job(db, track, job, now_utc()))
    return await _public_track(db, track, True)


@router.get("/{track_id}/stream")
async def stream_track(track_id: int, db: AsyncSession = Depends(get_db)):
    track = await db.get(Track, track_id)
    if track is None or track.status != TrackStatus.READY or not track.file_url:
        raise HTTPException(404, "Track not ready")

    try:
        url = await asyncio.wait_for(storage.get_presigned_url(
            bucket="music-tracks", key=track.file_url, content_type=track.mime_type
        ), timeout=4)
    except Exception:
        raise HTTPException(503, "Хранилище аудио сейчас недоступно.") from None
    url = url.replace(config.MINIO_ENDPOINT_URL, config.MINIO_PUBLIC_URL, 1)
    return RedirectResponse(url, headers={"Cache-Control": "private, no-store"})
