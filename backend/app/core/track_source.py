from abc import ABC, abstractmethod

import httpx

from app.core import config
from app.schemas.track_metadata import SourceName, TrackMetadata

JAMENDO_BASE_URL = "https://api.jamendo.com/v3.0"


class SourceError(ValueError):
    """Ошибка источника. Наследуется от ValueError — старые обработчики живут."""


class DrmError(SourceError):
    """Трек доступен только под DRM, байты не достать."""


class TrackSource(ABC):
    name: str

    @abstractmethod
    async def search(self, query: str, limit: int = 10) -> list[TrackMetadata]:
        """Вернет метаданные, без скачивания."""
        ...

    @abstractmethod
    async def fetch_track_bytes(self, external_id: str) -> bytes:
        """Скачать байты аудиофайла из внешнего источника."""
        ...

    async def fetch_track(self, external_id: str) -> tuple[bytes, str, str]:
        """-> (data, ext, mime). Дефолт для источников с фиксированным mp3."""
        return await self.fetch_track_bytes(external_id), "mp3", "audio/mpeg"
    
    async def artist_profile(self, external_id: str) -> dict:
        raise NotImplementedError

    async def artist_tracks(self, external_id: str, limit: int = 25) -> list[TrackMetadata]:
        raise NotImplementedError

    async def artist_albums(self, external_id: str, limit: int = 25) -> list[dict]:
        raise NotImplementedError

    async def album_tracks(self, external_id: str) -> list[TrackMetadata]:
        raise NotImplementedError


class JamendoTrackSource(TrackSource):
    name = "jamendo"

    async def search(self, query: str, limit: int = 10) -> list[TrackMetadata]:
        async with httpx.AsyncClient() as client:
            response = await client.get(
                url=f"{JAMENDO_BASE_URL}/tracks/",
                params={"client_id": config.JAMENDO_CLIENT_ID, "name": query, "limit": limit},
            )
            response.raise_for_status()
            data = response.json()

            if data["headers"]["status"] != "success":
                raise SourceError(f"Jamendo API error: {data['headers']['error_message']}")

            tracks_res = []
            for track in data["results"]:
                tracks_res.append(
                    TrackMetadata(
                        source=SourceName(self.name),
                        external_id=track["id"],
                        name=track["name"],
                        duration_seconds=track["duration"],
                        artist_external_id=track["artist_id"],
                        artist_name=track["artist_name"],
                        download_allowed=track["audiodownload_allowed"],
                        album_name=track.get("album_name") or None,
                        album_external_id=track.get("album_id") or None,
                        license_url=track.get("license_ccurl") or None,
                        album_cover_url=track.get("album_image") or None,
                    )
                )
            return tracks_res

    async def fetch_track_bytes(self, external_id: str) -> bytes:
        async with httpx.AsyncClient(follow_redirects=True) as client:
            response = await client.get(
                url=f"{JAMENDO_BASE_URL}/tracks/file/",
                params={"client_id": config.JAMENDO_CLIENT_ID, "id": external_id, "action": "download"},
            )
            response.raise_for_status()
            return response.content