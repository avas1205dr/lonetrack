# app/core/source_common.py
import logging

from app.schemas.track_metadata import SourceName, TrackMetadata

log = logging.getLogger(__name__)


def to_metadata(source: str, n: dict) -> TrackMetadata:
    """Нормализованный узел парсера (id/title/artist/...) -> TrackMetadata."""
    return TrackMetadata(
        source=SourceName(source),
        external_id=str(n["id"]),
        name=n["title"],
        duration_seconds=int(n.get("duration") or 0),
        artist_external_id=str(n["artist_id"]) if n.get("artist_id") else None,
        artist_name=n.get("artist") or "Unknown",
        album_external_id=str(n["album_id"]) if n.get("album_id") else None,
        album_name=n.get("album_name") or None,
        license_url=None,
        album_cover_url=n.get("artwork") or None,
        download_allowed=True,
        isrc=n.get("isrc") or None,
    )


def many(source: str, nodes: list[dict]) -> list[TrackMetadata]:
    """Один битый узел не должен ронять весь список."""
    out: list[TrackMetadata] = []
    for n in nodes:
        try:
            out.append(to_metadata(source, n))
        except Exception:
            log.exception("%s: пропускаю узел %r", source, n.get("id"))
    return out
