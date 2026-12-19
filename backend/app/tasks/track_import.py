# app/tasks/track_import.py
import asyncio
import logging
import re
import time
from datetime import datetime, timezone

from celery.result import AsyncResult
from sqlalchemy import select, and_

from app.core import storage
from app.core.celery_app import celery_app
from app.core.sources import get_source
from app.core.import_jobs import (QUEUED_LEASE, RUNNING_LEASE, classify_error, fail_job, jobs_available, locked_track, now_utc, provider_backoff)
from app.models.track_import_job import TrackImportJob
from app.core.track_source import DrmError, SourceError
from app.db.session import async_session
from app.models.library import Track, SourceType, TrackStatus

log = logging.getLogger(__name__)

MAX_BYTES = 60 * 1024 * 1024


@celery_app.task(bind=True, max_retries=3)
def fetch_and_store_track(self, source: str, external_id: str):
    is_last = self.request.retries >= self.max_retries
    try:
        asyncio.run(_run(source, external_id, mark_failed=is_last))
    except DrmError as exc:
        log.warning("track %s/%s: DRM / недоступен: %s", source, external_id, exc)
    except Exception as exc:
        if is_last:
            log.exception("track %s/%s: окончательно не удалось", source, external_id)
            raise
        log.warning(
            "track %s/%s: ошибка, попытка %d из %d: %r",
            source, external_id, self.request.retries + 1, self.max_retries, exc,
        )
        raise self.retry(exc=exc, countdown=2 ** self.request.retries)


async def _run(source_name: str, external_id: str, mark_failed: bool):
    source_enum = SourceType(source_name)
    try:
        await _fetch_and_store(source_enum, source_name, external_id)
    except DrmError as exc:
        await _set_failed(source_enum, external_id, str(exc))
        raise
    except Exception as exc:
        if mark_failed:
            await _set_failed(source_enum, external_id, repr(exc))
        raise
    finally:
        await async_session.kw["bind"].dispose()


async def _fetch_and_store(source_enum: SourceType, source_name: str, external_id: str):
    async with async_session() as db:
        track = await db.scalar(
            select(Track).where(
                and_(Track.external_id == external_id, Track.source == source_enum)
            )
        )
        if track is None:
            raise ValueError(f"track not found: {source_name}/{external_id}")

        if await jobs_available(db) and await db.get(TrackImportJob, track.id) is not None:
            return
        track.status = TrackStatus.PENDING
        track.error = None
        await db.commit()

        t0 = time.perf_counter()
        data, ext, mime = await get_source(source_name).fetch_track(external_id)
        log.info("track %s/%s: скачано %d КБ (.%s) за %.1f с", source_name, external_id, len(data) // 1024, ext, time.perf_counter() - t0)

        if not data:
            raise SourceError("источник вернул пустой файл")
        if len(data) > MAX_BYTES:
            raise DrmError(f"файл больше лимита: {len(data)} байт")

        key = f"{track.id}.{ext}"
        await storage.upload_bytes(
            bucket="music-tracks", key=key, data=data, content_type=mime
        )

        log.info("track %s/%s: загружено в хранилище, всего %.1f с", source_name, external_id, time.perf_counter() - t0)
        track = await locked_track(db, track.id)
        if track is None or (await jobs_available(db) and await db.get(TrackImportJob, track.id) is not None):
            return
        track.file_url = key
        track.mime_type = mime
        track.size_bytes = len(data)
        track.fetched_at = datetime.now(timezone.utc)
        track.error = None
        track.status = TrackStatus.READY
        await db.commit()


async def _set_failed(source_enum: SourceType, external_id: str, reason: str | None = None):
    """Отдельная сессия: основная после ошибки может быть в плохом состоянии."""
    try:
        async with async_session() as db:
            track = await db.scalar(
                select(Track).where(
                    and_(Track.external_id == external_id, Track.source == source_enum)
                )
            )
            if track is not None:
                track = await locked_track(db, track.id)
                if track is None or (await jobs_available(db) and await db.get(TrackImportJob, track.id) is not None):
                    return
                track.status = TrackStatus.FAILED
                track.error = (reason or "unknown")[:500]
                await db.commit()
    except Exception:
        log.exception("не удалось выставить FAILED для %s/%s", source_enum, external_id)


def enqueue_fetch(source: str, external_id: str | None) -> AsyncResult | None:
    """Обёртка: у декорированной задачи .delay не виден статическому анализатору."""
    if not external_id:
        return None
    return fetch_and_store_track.delay(source=source, external_id=external_id)  # type: ignore[attr-defined]

async def claim_attempt(track_id: int, generation: str):
    async with async_session() as db:
        track = await locked_track(db, track_id)
        job = await db.get(TrackImportJob, track_id)
        if track is None or job is None or job.generation != generation or job.phase != "queued" or job.lease_until <= now_utc():
            return None
        if not track.external_id:
            fail_job(track, job, "unsupported", now_utc())
            await db.commit()
            return None
        job.phase = "running"
        job.lease_until = now_utc() + RUNNING_LEASE
        source, external_id = track.source.value, track.external_id
        await db.commit()
        return source, external_id


async def finish_attempt(track_id: int, generation: str, file_info=None, failure=None, retry=False, backoff=None):
    """The row lock makes the ownership check and final update atomic with a replacement."""
    async with async_session() as db:
        track = await locked_track(db, track_id)
        job = await db.get(TrackImportJob, track_id)
        if track is None or job is None or job.generation != generation or job.phase != "running":
            return False
        if retry:
            job.phase = "queued"
            job.lease_until = now_utc() + QUEUED_LEASE
        elif failure:
            fail_job(track, job, failure, now_utc(), backoff=backoff)
        else:
            assert file_info is not None
            key, mime, size = file_info
            track.file_url, track.mime_type, track.size_bytes = key, mime, size
            track.fetched_at = now_utc()
            track.status, track.error = TrackStatus.READY, None
            job.phase, job.failure_code = "ready", None
        await db.commit()
        return True


async def run_attempt(track_id: int, generation: str, allow_retry: bool):
    try:
        claimed = await claim_attempt(track_id, generation)
        if claimed is None:
            return False
        try:
            source, external_id = claimed
            data, ext, mime = await asyncio.wait_for(get_source(source).fetch_track(external_id), timeout=82)
            if not data:
                raise SourceError("пустой файл")
            if len(data) > MAX_BYTES or not re.fullmatch(r"[a-z0-9]{1,6}", ext):
                raise NotImplementedError("неподдерживаемый медиафайл")
            key = f"{track_id}/{generation}.{ext}"
            await asyncio.wait_for(storage.upload_bytes("music-tracks", key, data, mime), timeout=12)
        except Exception as error:
            code = classify_error(error)
            retry = code == "temporary" and allow_retry
            owned = await finish_attempt(track_id, generation, failure=code, retry=retry,
                                         backoff=provider_backoff(error, now_utc()) if code == 'rate_limited' else None)
            return retry and owned
        if not await finish_attempt(track_id, generation, file_info=(key, mime, len(data))):
            # A late worker may delete only the immutable object of its own losing generation.
            try:
                await asyncio.wait_for(storage.delete_attempt_object("music-tracks", key), timeout=5)
            except Exception:
                log.warning("could not clean up expired audio attempt")
        return False
    finally:
        await async_session.kw["bind"].dispose()


@celery_app.task(bind=True, max_retries=1, soft_time_limit=101, time_limit=110, acks_late=True, reject_on_worker_lost=True)
def fetch_track_attempt(self, track_id: int, generation: str):
    if asyncio.run(run_attempt(track_id, generation, self.request.retries < self.max_retries)):
        raise self.retry(exc=RuntimeError("temporary audio import failure"), countdown=3)


def enqueue_attempt(track_id: int, generation: str):
    return fetch_track_attempt.apply_async(args=[track_id, generation], task_id=generation)
