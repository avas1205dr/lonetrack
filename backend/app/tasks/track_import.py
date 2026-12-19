# app/tasks/track_import.py
import asyncio
import logging
import time
from datetime import datetime, timezone

from celery.result import AsyncResult
from sqlalchemy import select, and_

from app.core import storage
from app.core.celery_app import celery_app
from app.core.sources import get_source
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