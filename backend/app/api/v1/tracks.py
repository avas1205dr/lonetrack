# app/api/v1/tracks.py

import asyncio
import logging
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select, and_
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
from app.tasks.track_import import fetch_and_store_track, enqueue_fetch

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


@router.get("/search", response_model=SearchResponse)
async def search(
    query: str,
    sources: list[str] | None = Query(None),
    limit: int = Query(10, ge=1, le=50),
) -> SearchResponse:
    names = sources or list(SOURCES)
    try:
        getters = [get_source(n) for n in names]
    except ValueError as e:
        raise HTTPException(400, str(e))

    results = await asyncio.gather(
        *(asyncio.wait_for(s.search(query, limit), timeout=SEARCH_TIMEOUT) for s in getters),
        return_exceptions=True,
    )

    out: list[TrackMetadata] = []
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
        out.extend(res)
    return SearchResponse(results=_dedup(out), errors=errors)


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


@router.post("/import", response_model=TrackRead)
async def import_track(track_metadata: TrackMetadata, db: AsyncSession = Depends(get_db)):
    source = SourceType(track_metadata.source.value)

    existing = await db.scalar(
        select(Track).where(
            and_(Track.external_id == track_metadata.external_id, Track.source == source)
        )
    )
    if existing is not None:
        if existing.status == TrackStatus.FAILED:
            existing.status = TrackStatus.PENDING
            existing.error = None
            await db.commit()
            enqueue_fetch(source.value, existing.external_id)
        return existing

    artist = await _get_or_create_artist(db, track_metadata, source)
    album = await _get_or_create_album(db, track_metadata, artist)

    track = Track(
        external_id=track_metadata.external_id,
        name=track_metadata.name,
        duration=timedelta(seconds=track_metadata.duration_seconds),
        source=source,
        artists=[artist],
        album=album,
        license_url=track_metadata.license_url,
        status=TrackStatus.PENDING,
    )
    db.add(track)
    await db.commit()
    await db.refresh(track)

    enqueue_fetch(source.value, track.external_id)
    return track


@router.get("/{track_id}", response_model=TrackRead)
async def get_track_by_id(track_id: int, db: AsyncSession = Depends(get_db)):
    track = await db.scalar(
        select(Track).where(Track.id == track_id).options(selectinload(Track.artists))
    )
    if track is None:
        raise HTTPException(404, "Track not found")
    return track


@router.get("/{track_id}/stream")
async def stream_track(track_id: int, db: AsyncSession = Depends(get_db)):
    track = await db.get(Track, track_id)
    if track is None or track.status != TrackStatus.READY or not track.file_url:
        raise HTTPException(404, "Track not ready")

    url = await storage.get_presigned_url(
        bucket="music-tracks", key=track.file_url, content_type=track.mime_type
    )
    url = url.replace(config.MINIO_ENDPOINT_URL, config.MINIO_PUBLIC_URL, 1)
    return RedirectResponse(url)