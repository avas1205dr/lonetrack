from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from uuid import uuid4

from sqlalchemy import select, text

from app.models.library import Track, TrackStatus
from app.models.track_import_job import TrackImportJob

QUEUED_LEASE = timedelta(minutes=4)
RUNNING_LEASE = timedelta(seconds=115)
TRANSIENT_BACKOFF = timedelta(seconds=15)
PERMANENT = {"blocked", "unavailable", "unsupported"}
MESSAGES = {
    "blocked": "Источник не разрешает воспроизвести этот трек.",
    "unavailable": "Эта запись больше недоступна у источника.",
    "unsupported": "Эта запись или формат не поддерживается.",
    "rate_limited": "Источник ограничил запросы. Попробуйте позже.",
    "temporary": "Не удалось подготовить трек. Попробуйте ещё раз.",
    "worker_unavailable": "Сервис подготовки треков сейчас недоступен.",
}


def now_utc():
    return datetime.now(timezone.utc)


async def jobs_available(db):
    return bool(await db.scalar(text("select to_regclass('track_import_jobs') is not null")))


async def locked_track(db, track_id):
    return await db.scalar(select(Track).where(Track.id == track_id).with_for_update().execution_options(populate_existing=True))


def classify_error(error):
    # Fail closed for explicit provider refusals. Do not retry unknown rate-limit delays automatically.
    info = str(error or "").lower()
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None)
    if status == 429 or "429" in info or "too many requests" in info or "rate limit" in info:
        return "rate_limited"
    if status in {401, 403, 451} or any(term in info for term in (
        "403", "forbidden", "not permitted", "private track", "login required", "sign in to confirm",
        "доступ ограничен", "download is disabled", "not allowed", "copyright", "drm",
    )):
        return "blocked"
    if status in {404, 410} or any(term in info for term in ("video unavailable", "track not found", "has been removed")):
        return "unavailable"
    if isinstance(error, NotImplementedError) or "файл больше лимита" in info:
        return "unsupported"
    if type(error).__name__ == "DrmError":
        return "blocked"
    return "temporary"


def provider_backoff(error, now):
    response = getattr(error, "response", None)
    value = getattr(response, "headers", {}).get("Retry-After")
    if not value:
        return None
    try:
        until = timedelta(seconds=int(value)) if value.isdecimal() else parsedate_to_datetime(value) - now
        return max(timedelta(minutes=5), until)
    except (ValueError, TypeError, OverflowError):
        return None


def may_schedule(track, job, now, explicit=False, repair=False):
    if track.status == TrackStatus.READY:
        return repair
    if job is not None:
        if job.phase in {"queued", "running"}:
            return job.lease_until <= now
        if job.phase == "failed":
            return explicit and job.failure_code not in PERMANENT and job.lease_until <= now
    if track.status == TrackStatus.FAILED:
        return explicit and classify_error(track.error) not in (PERMANENT | {'rate_limited'})
    return track.created_at is None or track.created_at + QUEUED_LEASE <= now


def new_job(db, track, previous, now):
    job = previous or TrackImportJob(track_id=track.id)
    if previous is None:
        db.add(job)
    job.generation = uuid4().hex
    job.phase = "queued"
    job.lease_until = now + QUEUED_LEASE
    job.failure_code = None
    track.status = TrackStatus.PENDING
    track.error = None
    return job


def fail_job(track, job, code, now, backoff=None):
    job.phase = "failed"
    job.failure_code = code
    job.lease_until = now + (backoff or (timedelta(minutes=5) if code == "rate_limited" else TRANSIENT_BACKOFF))
    track.status = TrackStatus.FAILED
    track.error = MESSAGES.get(code, MESSAGES["temporary"])
