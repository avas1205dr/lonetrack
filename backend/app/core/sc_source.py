import asyncio

from app.core.sc_parser import SoundCloudParser
from app.core.track_source import SourceError, TrackSource
from app.schemas.track_metadata import SourceName, TrackMetadata

_parser: SoundCloudParser | None = None


def get_parser() -> SoundCloudParser:
    global _parser
    if _parser is None:
        _parser = SoundCloudParser(out_dir="/data/tmp")
    return _parser


class SoundCloudTrackSource(TrackSource):
    name = "soundcloud"

    async def search(self, query: str, limit: int = 10) -> list[TrackMetadata]:
        raw = await asyncio.to_thread(get_parser().search, query, limit)

        return [
            TrackMetadata(
                source=SourceName(self.name),
                external_id=t["id"],
                name=t["title"],
                duration_seconds=t["duration"],
                artist_external_id=t["artist_id"] or None,
                artist_name=t["artist"] or "Unknown",
                download_allowed=True,
                album_name=t["album_name"],
                album_external_id=None,
                license_url=None,
                album_cover_url=t["artwork"],
                isrc=t["isrc"],
            )
            for t in raw
        ]

    async def fetch_track(self, external_id: str) -> tuple[bytes, str, str]:
        return await asyncio.to_thread(get_parser().download, external_id)

    async def fetch_track_bytes(self, external_id: str) -> bytes:
        return await asyncio.to_thread(get_parser().download_bytes, external_id)