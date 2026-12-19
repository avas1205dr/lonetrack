from enum import Enum
from typing import Optional

from pydantic import BaseModel, ConfigDict


class SourceName(str, Enum):
    jamendo = "jamendo"
    soundcloud = "soundcloud"
    youtube = "youtube"
    deezer = "deezer"


class TrackMetadata(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    source: SourceName
    external_id: str
    name: str
    duration_seconds: int
    artist_external_id: Optional[str] = None
    artist_name: str
    album_external_id: Optional[str] = None
    album_name: Optional[str] = None
    license_url: Optional[str] = None
    album_cover_url: Optional[str] = None
    download_allowed: bool
    isrc: Optional[str] = None