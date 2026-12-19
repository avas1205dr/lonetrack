# app/core/sources.py
from app.core import config
from app.core.deezer_source import DeezerTrackSource
from app.core.yt_source import YouTubeTrackSource
from app.core.sc_source import SoundCloudTrackSource
from app.core.track_source import JamendoTrackSource, TrackSource


_ALL: dict[str, TrackSource] = {
    "jamendo": JamendoTrackSource(),
    "soundcloud": SoundCloudTrackSource(),
    "youtube": YouTubeTrackSource(),
    "deezer": DeezerTrackSource(),
}

SOURCES: dict[str, TrackSource] = {k: v for k, v in _ALL.items() if k in config.ENABLED_SOURCES}


def get_source(name: str) -> TrackSource:
    try:
        return SOURCES[name]
    except KeyError:
        raise ValueError(f"неизвестный источник: {name}") from None