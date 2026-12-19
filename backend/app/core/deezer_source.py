# app/core/deezer_source.py
import asyncio
import logging
import threading

from app.core.deezer_parser import DeezerParser
from app.core.source_common import many
from app.core.track_source import DrmError, TrackSource
from app.schemas.track_metadata import TrackMetadata

log = logging.getLogger(__name__)
_parser: DeezerParser | None = None
_lock = threading.Lock()
_warned = False


def get_parser() -> DeezerParser:
    global _parser
    with _lock:
        if _parser is None:
            _parser = DeezerParser()
        return _parser


def _ready() -> DeezerParser:
    """Без ARL полные треки недоступны: Deezer отключается целиком, иначе в выдаче были бы треки, которые не играют."""
    p = get_parser()
    _ = p.auth  # DrmError, если нет ARL
    return p


class DeezerTrackSource(TrackSource):
    name = "deezer"

    async def search(self, query: str, limit: int = 10) -> list[TrackMetadata]:
        global _warned
        try:
            raw = await asyncio.to_thread(lambda: _ready().search(query, limit))
        except DrmError as e:
            if not _warned:
                log.warning("Deezer отключён: %s", e)
                _warned = True
            return []
        return many(self.name, raw)

    async def artist_profile(self, external_id: str) -> dict:
        return await asyncio.to_thread(lambda: _ready().artist_profile(external_id))

    async def artist_tracks(self, external_id: str, limit: int = 25) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(lambda: _ready().artist_tracks(external_id, limit))
        return many(self.name, raw)

    async def artist_albums(self, external_id: str, limit: int = 25) -> list[dict]:
        return await asyncio.to_thread(lambda: _ready().artist_albums(external_id, limit))

    async def album_tracks(self, external_id: str) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(lambda: _ready().album_tracks(external_id))
        return many(self.name, raw)

    async def fetch_track(self, external_id: str) -> tuple[bytes, str, str]:
        return await asyncio.to_thread(lambda: get_parser().download(external_id))

    async def fetch_track_bytes(self, external_id: str) -> bytes:
        return await asyncio.to_thread(lambda: get_parser().download_bytes(external_id))
