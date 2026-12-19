import json
import tempfile
import threading
import time
from collections import deque
from pathlib import Path

import httpx

from app.core import config
from app.core.deezer_auth import ArlPool
from app.core.track_source import DrmError, SourceError

API = "https://api.deezer.com"
CACHE_TTL = 3600
RATE_LIMIT = 40
RATE_WINDOW = 5.0

_redis = None
try:
    import redis

    _url = getattr(config, "REDIS_URL", None) or getattr(config, "CELERY_BROKER_URL", None)
    if _url:
        _redis = redis.Redis.from_url(
            _url, decode_responses=True, socket_connect_timeout=2, socket_timeout=2
        )
except Exception:
    pass


def _cache_get(key):
    try:
        return _redis.get(key) if _redis else None
    except Exception:
        return None


def _cache_set(key, value, ex):
    try:
        if _redis:
            _redis.set(key, value, ex=ex)
    except Exception:
        pass


class DeezerParser:
    source = "deezer"

    def __init__(self):
        self._auth: ArlPool | None = None  # создаётся лениво: поиск и страницы артистов не требуют ARL
        self._lock = threading.Lock()
        self._hits: deque[float] = deque()
        self._http = httpx.Client(
            timeout=30,
            headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "en-US,en;q=0.9"},
        )

    @property
    def auth(self) -> ArlPool:
        if self._auth is None:
            self._auth = ArlPool()
        return self._auth

    def _slot(self) -> None:
        while True:
            with self._lock:
                now = time.monotonic()
                while self._hits and now - self._hits[0] > RATE_WINDOW:
                    self._hits.popleft()
                if len(self._hits) < RATE_LIMIT:
                    self._hits.append(now)
                    return
                wait = RATE_WINDOW - (now - self._hits[0])
            time.sleep(max(wait, 0.05))

    def _get(self, path: str, **params) -> dict:
        for attempt in (1, 2, 3):
            self._slot()
            r = self._http.get(f"{API}{path}", params=params)
            if r.status_code == 429:
                time.sleep(2 * attempt)
                continue
            if r.status_code == 404:
                raise DrmError(f"{path}: 404")
            if r.status_code != 200:
                raise SourceError(f"{path} -> {r.status_code}")
            data = r.json()
            if isinstance(data, dict) and data.get("error"):
                if data["error"].get("code") == 4:
                    time.sleep(2 * attempt)
                    continue
                raise SourceError(f"{path}: {data['error'].get('message')}")
            return data
        raise SourceError(f"{path}: 3 попытки исчерпаны")

    @staticmethod
    def _node(t: dict) -> dict | None:
        if not t.get("readable") or not t.get("id"):
            return None
        a = t.get("artist") or {}
        al = t.get("album") or {}
        return {
            "id": str(t["id"]),
            "title": t.get("title") or "Untitled",
            "artist": a.get("name") or "Unknown",
            "artist_id": str(a["id"]) if a.get("id") else None,
            "duration": int(t.get("duration") or 0),
            "artwork": al.get("cover_xl") or al.get("cover_big"),
            "album_name": al.get("title"),
            "album_id": str(al["id"]) if al.get("id") else None,
            "isrc": t.get("isrc"),
            "permalink_url": t.get("link"),
        }

    def search(self, query: str, limit: int = 20) -> list[dict]:
        key = f"dz:search:{query.lower().strip()}:{limit}"
        cached = _cache_get(key)
        if cached:
            return json.loads(cached)
        data = self._get("/search", q=query, limit=min(limit * 2, 50))
        out = [n for n in (self._node(t) for t in data.get("data", [])) if n][:limit]
        if out:
            _cache_set(key, json.dumps(out, ensure_ascii=False), CACHE_TTL)
        return out

    def artist_profile(self, artist_id: str) -> dict:
        a = self._get(f"/artist/{artist_id}")
        return {
            "id": str(a["id"]),
            "name": a.get("name"),
            "description": None,
            "subscribers": a.get("nb_fan"),
            "artwork": a.get("picture_xl") or a.get("picture_big"),
            "albums_count": a.get("nb_album"),
        }

    def artist_tracks(self, artist_id: str, limit: int = 25) -> list[dict]:
        data = self._get(f"/artist/{artist_id}/top", limit=min(limit, 50))
        return [n for n in (self._node(t) for t in data.get("data", [])) if n][:limit]

    def artist_albums(self, artist_id: str, limit: int = 25) -> list[dict]:
        data = self._get(f"/artist/{artist_id}/albums", limit=min(limit, 50))
        return [
            {
                "id": str(a["id"]),
                "title": a.get("title"),
                "year": (a.get("release_date") or "")[:4] or None,
                "type": a.get("record_type"),
                "artwork": a.get("cover_xl") or a.get("cover_big"),
            }
            for a in data.get("data", [])
            if a.get("id")
        ]

    def album_tracks(self, album_id: str) -> list[dict]:
        album = self._get(f"/album/{album_id}")
        artist = album.get("artist") or {}
        out = []
        for t in (album.get("tracks") or {}).get("data", []):
            t.setdefault("artist", artist)
            t.setdefault("album", album)
            n = self._node(t)
            if n:
                out.append(n)
        return out

    # ---------- скачивание ----------

    def _qualities(self) -> list[str]:
        raw = getattr(config, "DEEZER_QUALITIES", "MP3_320,MP3_128")
        return [q.strip() for q in raw.split(",") if q.strip()]

    def _download_one(self, track_id: str) -> tuple[bytes, str, str]:
        tried: set[str] = set()
        last: Exception | None = None

        for _ in range(3):
            slot = self.auth._pick()
            if slot["arl"] in tried and len(tried) >= len(self.auth._arls):
                break
            tried.add(slot["arl"])
            try:
                client = self.auth.client(slot)
                track = client.get_track(int(track_id))
            except DrmError as e:
                last = e
                continue
            except Exception as e:
                self.auth.fail(slot)
                last = e
                continue

            for quality in self._qualities():
                with tempfile.TemporaryDirectory() as d:
                    path = Path(d) / "t.mp3"
                    try:
                        track.download(str(path), quality=quality)
                    except Exception as e:
                        last = e
                        continue
                    if path.exists() and path.stat().st_size >= 8192:
                        self.auth.ok(slot)
                        return path.read_bytes(), "mp3", "audio/mpeg"

            self.auth.fail(slot)

        raise SourceError(f"deezer: не удалось скачать {track_id} ({last})")

    def download(self, track_id: str) -> tuple[bytes, str, str]:
        return self._download_one(track_id)

    def download_bytes(self, track_id: str) -> bytes:
        return self._download_one(track_id)[0]

    def stats(self) -> list[dict]:
        return self.auth.stats()