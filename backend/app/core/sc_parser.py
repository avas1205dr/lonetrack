import os
import random
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from curl_cffi import requests

from app.core import config
from app.core.track_source import DrmError, SourceError

API = "https://api-v2.soundcloud.com"
HTML_PAGES = (
    "https://soundcloud.com/",
    "https://soundcloud.com/discover",
    "https://soundcloud.com/charts/top",
)
APP_VERSION = "1795781941"
CID_KEY = "sc:client_id"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

# client_id: hydration (strict) -> apiClient рядом (loose) -> inline -> JS-бандлы
HYDRATION_RE = re.compile(
    r'"hydratable"\s*:\s*"apiClient"\s*,\s*"data"\s*:\s*\{[^{}]*?"id"\s*:\s*"([A-Za-z0-9]{20,40})"',
    re.S,
)
API_CLIENT_NEARBY = re.compile(
    r'apiClient.{0,300}?"id"\s*:\s*"([A-Za-z0-9]{20,40})"',
    re.S,
)
INLINE_CLIENT_ID_RE = re.compile(
    r'client_id\s*[:=]\s*["\']([A-Za-z0-9]{20,40})["\']'
)
JS_URL_RE = re.compile(r'https://a-v2\.sndcdn\.com/assets/[^"\'\s]+\.js')

# progressive первым: без ffmpeg и без потерь на ремуксе
TRANSCODING_PRIORITY = ("mp3_128", "aac_160k", "aac_96k", "abr_sq")
OPUS_PRESETS = {"abr_sq"}

try:
    import redis

    _redis_url = getattr(config, "REDIS_URL", None) or getattr(config, "CELERY_BROKER_URL", None)
    _r = (
        redis.Redis.from_url(
            _redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
        )
        if _redis_url
        else None
    )
except Exception:
    _r = None


def _cache_get(key: str):
    if not _r:
        return None
    try:
        return _r.get(key)
    except Exception:
        return None


def _cache_set(key: str, value: str, ex: int) -> None:
    if not _r:
        return
    try:
        _r.set(key, value, ex=ex)
    except Exception:
        pass


def _tc_protocol(tc: dict) -> str | None:
    """protocol теперь живёт в format.protocol, а не на верхнем уровне."""
    return (tc.get("format") or {}).get("protocol") or tc.get("protocol")


class SoundCloudParser:
    source = "soundcloud"

    def __init__(self, out_dir: str = "/data/tmp", client_id_ttl: int = 6 * 3600):
        self.out_dir = Path(out_dir)
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self._cid: str | None = None
        self._cid_at = 0.0
        self._ttl = client_id_ttl
        self._cid_lock = threading.Lock()
        self._s = requests.Session(impersonate="chrome124")
        self._s.headers.update({"Accept-Language": "en-US,en;q=0.9", "User-Agent": UA})

    # ---------- client_id ----------

    def _extract_cid_from_html(self, html: str) -> str | None:
        m = HYDRATION_RE.search(html)
        if m:
            return m.group(1)
        m = API_CLIENT_NEARBY.search(html)
        if m:
            return m.group(1)
        m = INLINE_CLIENT_ID_RE.search(html)
        if m:
            return m.group(1)
        return None

    def _extract_cid_from_js(self, html: str) -> str | None:
        for url in JS_URL_RE.findall(html):
            try:
                js = self._s.get(url, timeout=20).text
            except Exception:
                continue
            m = INLINE_CLIENT_ID_RE.search(js)
            if m:
                return m.group(1)
        return None

    def _client_id(self, force: bool = False) -> str:
        if not force:
            cached = _cache_get(CID_KEY)
            if cached:
                return cached if isinstance(cached, str) else cached.decode()
            if self._cid and (time.time() - self._cid_at) < self._ttl:
                return self._cid

        with self._cid_lock:
            if not force and self._cid and (time.time() - self._cid_at) < 2:
                return self._cid

            for page in HTML_PAGES:
                try:
                    r = self._s.get(page, timeout=20)
                except Exception:
                    continue
                if r.status_code != 200:
                    continue
                cid = self._extract_cid_from_html(r.text) or self._extract_cid_from_js(r.text)
                if cid:
                    self._cid, self._cid_at = cid, time.time()
                    _cache_set(CID_KEY, cid, self._ttl)
                    return cid

            raise SourceError("client_id не найден ни в hydration, ни в JS-бандлах")

    # ---------- API ----------

    def _get(self, path: str, **params) -> dict:
        last = None
        for attempt in (1, 2, 3):
            params["client_id"] = self._client_id(force=attempt > 1)
            params["app_version"] = APP_VERSION
            r = self._s.get(f"{API}{path}", params=params, timeout=30)

            if r.status_code in (401, 403):
                last = f"{path} -> {r.status_code}"
                continue
            if r.status_code == 404:
                raise DrmError("404: трек удалён или DRM-only")
            if r.status_code == 429:
                last = "429"
                time.sleep(2 + random.random() * 2)
                continue
            if r.status_code != 200:
                raise SourceError(f"{path} -> {r.status_code}")
            return r.json()

        raise SourceError(f"{path}: не удалось после рефреша client_id ({last})")

    @staticmethod
    def _playable(t: dict) -> bool:
        # MONETIZE — это нормально (с рекламой), не блокировка.
        # Блокировка — policy=BLOCK или access="blocked" или streamable=False.
        # Строгая проверка: используется перед скачиванием (_track).
        return (
            t.get("kind") == "track"
            and t.get("streamable") is True
            and t.get("policy") in ("ALLOW", "MONETIZE")
            and t.get("access") != "blocked"
            and bool(t.get("track_authorization"))
            and (t.get("duration") or 0) > 0
        )

    @staticmethod
    def _listable(t: dict) -> bool:
        # Мягкая проверка для выдачи поиска: прячем только то, что точно
        # не сыграет. Окончательная проверка (_playable) идёт в _track()
        # перед скачиванием, со свежим track_authorization.
        return (
            t.get("kind") == "track"
            and t.get("policy") != "BLOCK"
            and t.get("access") != "blocked"
            and (t.get("duration") or 0) > 0
        )

    def search(self, query: str, limit: int = 20) -> list[dict]:
        data = self._get("/search/tracks", q=query, limit=min(limit, 50))
        out = []
        for t in data.get("collection", []):
            if not self._listable(t):
                continue
            pm = t.get("publisher_metadata") or {}
            artwork = t.get("artwork_url") or (t.get("user") or {}).get("avatar_url") or ""
            out.append({
                "id": str(t["id"]),
                "title": t.get("title") or "Untitled",
                "artist": (t.get("user") or {}).get("username"),
                "artist_id": str(t.get("user_id") or ""),
                "duration": round((t.get("full_duration") or t.get("duration") or 0) / 1000),
                "artwork": artwork.replace("-large", "-t500x500") or None,
                "permalink_url": t.get("permalink_url"),
                "isrc": pm.get("isrc"),
                "album_name": pm.get("release_title"),
                "genre": t.get("genre"),
            })
        return out

    def _track(self, track_id: str) -> dict:
        t = self._get(f"/tracks/{track_id}")
        if not self._playable(t):
            raise DrmError(
                f"трек не стримится "
                f"(policy={t.get('policy')}, access={t.get('access')}, "
                f"streamable={t.get('streamable')})"
            )
        return t

    def _pick_transcoding(self, track: dict) -> dict:
        transcodings = [
            t for t in ((track.get("media") or {}).get("transcodings") or [])
            if t.get("url") and t.get("preset")
        ]
        if not transcodings:
            raise DrmError("нет транскодингов (DRM-only)")

        # 1) progressive MP3 — прямая ссылка, ffmpeg не нужен
        for t in transcodings:
            if _tc_protocol(t) == "progressive" and t["preset"].startswith("mp3"):
                return t

        # 2) HLS по приоритету
        by_preset = {t["preset"]: t for t in transcodings if _tc_protocol(t) == "hls"}
        for p in TRANSCODING_PRIORITY:
            if p in by_preset:
                return by_preset[p]

        # 3) фолбэк: если protocol не пришёл или новое значение — берём по пресету
        for p in TRANSCODING_PRIORITY:
            for t in transcodings:
                if t["preset"] == p:
                    return t

        raise DrmError(
            f"нет подходящего формата: "
            f"{sorted({t['preset'] for t in transcodings})}"
        )

    def _resolve_stream(self, track: dict) -> tuple[str, str, str]:
        """-> (url, ext, mime)"""
        tc = self._pick_transcoding(track)
        data = self._get(
            tc["url"].replace(API, ""),
            track_authorization=track["track_authorization"],
        )
        url = data.get("url")
        if not url:
            raise DrmError("пустой ответ на /stream")

        proto = _tc_protocol(tc)
        preset = tc["preset"]
        is_hls = ".m3u8" in url

        # настоящий progressive mp3 — прямая ссылка, качаем без ffmpeg
        if proto == "progressive" and not is_hls:
            return url, "mp3", "audio/mpeg"
        # opus в webm (в т.ч. HLS)
        if preset in OPUS_PRESETS:
            return url, "webm", "audio/webm"
        # всё остальное — AAC в m4a (обычно HLS)
        return url, "m4a", "audio/mp4"

    # ---------- скачивание ----------

    def download(self, track_id: str) -> tuple[bytes, str, str]:
        """-> (data, ext, mime)"""
        track = self._track(track_id)
        url, ext, mime = self._resolve_stream(track)

        if ext == "mp3":
            r = self._s.get(url, timeout=120)
            if r.status_code != 200:
                raise SourceError(f"progressive -> {r.status_code}")
            if len(r.content) < 8192:
                raise SourceError("пустой progressive-ответ")
            return r.content, ext, mime

        if not shutil.which("ffmpeg"):
            raise SourceError("ffmpeg не найден в PATH")

        fd, tmp = tempfile.mkstemp(suffix=f".{ext}", dir=self.out_dir)
        os.close(fd)
        try:
            # у ffmpeg нет муксера "m4a" — для .m4a нужен "ipod"
            fmt = {"mp3": "mp3", "m4a": "ipod", "webm": "webm"}.get(ext, ext)
            codec = ["-c:a", "copy"] if ext == "webm" else ["-c:a", "copy", "-movflags", "+faststart"]
            cmd = [
                "ffmpeg", "-y", "-loglevel", "error",
                "-user_agent", UA,
                "-headers", "Referer: https://soundcloud.com/\r\nOrigin: https://soundcloud.com\r\n",
                "-protocol_whitelist", "file,http,https,tcp,tls,crypto",
                "-i", url, "-vn", *codec, "-f", fmt, tmp,
            ]
            proc = subprocess.run(cmd, capture_output=True, timeout=600)
            if proc.returncode != 0:
                raise SourceError(f"ffmpeg: {proc.stderr.decode()[:300]}")
            data = Path(tmp).read_bytes()
            if len(data) < 8192:
                raise SourceError("ffmpeg вернул пустой файл")
            return data, ext, mime
        finally:
            Path(tmp).unlink(missing_ok=True)

    def download_bytes(self, track_id: str) -> bytes:
        return self.download(track_id)[0]