# app/core/yt_source.py
import asyncio
import threading

from app.core.source_common import many
from app.core.track_source import TrackSource
from app.core.yt_parser import YouTubeParser
from app.schemas.track_metadata import TrackMetadata

_parser: YouTubeParser | None = None
_lock = threading.Lock()


def get_parser() -> YouTubeParser:
    """Ленивое создание: без куки-файлов приложение всё равно стартует, а ошибка видна в поиске."""
    global _parser
    with _lock:
        if _parser is None:
            _parser = YouTubeParser(out_dir="/data/tmp")
        return _parser


class YouTubeTrackSource(TrackSource):
    name = "youtube"

    async def search(self, query: str, limit: int = 10) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(lambda: get_parser().search(query, limit))
        return many(self.name, raw)

    async def artist_profile(self, external_id: str) -> dict:
        return await asyncio.to_thread(lambda: get_parser().artist_profile(external_id))

    async def artist_tracks(self, external_id: str, limit: int = 25) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(lambda: get_parser().artist_tracks(external_id, limit))
        return many(self.name, raw)

    async def artist_albums(self, external_id: str, limit: int = 25) -> list[dict]:
        return await asyncio.to_thread(lambda: get_parser().artist_albums(external_id, limit))

    async def album_tracks(self, external_id: str) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(lambda: get_parser().album_tracks(external_id))
        return many(self.name, raw)

    async def fetch_track(self, external_id: str) -> tuple[bytes, str, str]:
        return await asyncio.to_thread(lambda: get_parser().download(external_id))

    async def fetch_track_bytes(self, external_id: str) -> bytes:
        return await asyncio.to_thread(lambda: get_parser().download_bytes(external_id))
