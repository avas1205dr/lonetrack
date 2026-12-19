"""
Standalone SoundCloud parser — только парсинг, без скачивания.
Запуск:   python test.py "madk1d" 3
Зависимости: pip install curl_cffi
"""
import json
import random
import re
import sys
import time
import threading

from curl_cffi import requests

API = "https://api-v2.soundcloud.com"
HTML_PAGES = (
    "https://soundcloud.com/",
    "https://soundcloud.com/discover",
    "https://soundcloud.com/charts/top",
)
APP_VERSION = "1795781941"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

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

# приоритет форматов (сначала прямой mp3, потом HLS)
PRESET_PRIORITY = ("mp3_128", "aac_160k", "aac_96k", "abr_sq")


class SourceError(Exception):
    pass


class DrmError(Exception):
    pass


def _tc_protocol(tc: dict) -> str | None:
    """protocol бывает в верхнем уровне или в format.protocol."""
    return (tc.get("format") or {}).get("protocol") or tc.get("protocol")


def _tc_mime(tc: dict) -> str | None:
    return (tc.get("format") or {}).get("mime_type") or tc.get("mime_type")


class SoundCloudParser:
    source = "soundcloud"

    def __init__(self, client_id_ttl: int = 6 * 3600, debug: bool = True):
        self._cid = None
        self._cid_at = 0.0
        self._ttl = client_id_ttl
        self._cid_lock = threading.Lock()
        self._debug = debug
        self._s = requests.Session(impersonate="chrome124")
        self._s.headers.update(
            {"Accept-Language": "en-US,en;q=0.9", "User-Agent": UA}
        )

    def _log(self, *a):
        if self._debug:
            print("[debug]", *a)

    # ---------- client_id ----------

    def _extract_from_html(self, html: str) -> str | None:
        m = HYDRATION_RE.search(html)
        if m:
            self._log("client_id найден в hydration (strict)")
            return m.group(1)
        m = API_CLIENT_NEARBY.search(html)
        if m:
            self._log("client_id найден рядом с apiClient (loose)")
            return m.group(1)
        m = INLINE_CLIENT_ID_RE.search(html)
        if m:
            self._log("client_id найден в inline script")
            return m.group(1)
        return None

    def _extract_from_js(self, html: str) -> str | None:
        for url in JS_URL_RE.findall(html):
            try:
                js = self._s.get(url, timeout=20).text
            except Exception:
                continue
            m = INLINE_CLIENT_ID_RE.search(js)
            if m:
                self._log(f"  client_id из {url}")
                return m.group(1)
        return None

    def _client_id(self, force: bool = False) -> str:
        if not force and self._cid and (time.time() - self._cid_at) < self._ttl:
            return self._cid

        with self._cid_lock:
            if not force and self._cid and (time.time() - self._cid_at) < 2:
                return self._cid

            last_html = None
            for page in HTML_PAGES:
                self._log(f"GET {page}")
                r = self._s.get(page, timeout=20)
                self._log(f"  -> {r.status_code}, {len(r.text)} bytes")
                if r.status_code != 200:
                    continue
                last_html = r.text
                cid = self._extract_from_html(r.text) or self._extract_from_js(r.text)
                if cid:
                    self._cid, self._cid_at = cid, time.time()
                    return cid

            if last_html:
                try:
                    with open("sc_last.html", "w", encoding="utf-8") as f:
                        f.write(last_html)
                except Exception:
                    pass

            raise SourceError("client_id не найден ни в HTML, ни в JS-бандлах")

    # ---------- API ----------

    def _get(self, path: str, **params) -> dict:
        last = None
        for attempt in (1, 2, 3):
            params["client_id"] = self._client_id(force=attempt > 1)
            params["app_version"] = APP_VERSION
            r = self._s.get(f"{API}{path}", params=params, timeout=30)
            self._log(f"{path} -> {r.status_code}")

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
        """ALLOW и MONETIZE оба нормальны. blocked / geo / без track_auth — нет."""
        return (
            t.get("kind") == "track"
            and t.get("streamable") is True
            and t.get("policy") in ("ALLOW", "MONETIZE")
            and t.get("access") != "blocked"
            and bool(t.get("track_authorization"))
            and (t.get("duration") or 0) > 0
        )

    def search(self, query: str, limit: int = 20) -> list[dict]:
        data = self._get("/search/tracks", q=query, limit=min(limit, 50))
        collection = data.get("collection", [])
        self._log(f"треков от API: {len(collection)}")

        if not collection:
            self._log("коллекция пуста; ответ API:")
            print(json.dumps(data, indent=2, ensure_ascii=False)[:1500])
            return []

        out = []
        for t in collection:
            pm = t.get("publisher_metadata") or {}
            artwork = t.get("artwork_url") or (t.get("user") or {}).get("avatar_url") or ""
            out.append(
                {
                    "id": str(t["id"]),
                    "title": t.get("title") or "Untitled",
                    "artist": (t.get("user") or {}).get("username"),
                    "artist_id": str(t.get("user_id") or ""),
                    "duration": round(
                        (t.get("full_duration") or t.get("duration") or 0) / 1000
                    ),
                    "artwork": artwork.replace("-large", "-t500x500") or None,
                    "permalink_url": t.get("permalink_url"),
                    "isrc": pm.get("isrc"),
                    "album_name": pm.get("release_title"),
                    "genre": t.get("genre"),
                }
            )
        return out

    def _track(self, track_id: str) -> dict:
        t = self._get(f"/tracks/{track_id}")
        if not self._playable(t):
            raise DrmError(
                f"трек не стримится (policy={t.get('policy')}, "
                f"access={t.get('access')}, streamable={t.get('streamable')})"
            )
        return t

    def _pick_transcoding(self, track: dict) -> dict:
        transcodings = [
            t for t in ((track.get("media") or {}).get("transcodings") or [])
            if t.get("url") and t.get("preset")
        ]
        if not transcodings:
            raise DrmError("нет транскодингов (DRM-only)")

        # 1) progressive mp3 — прямая ссылка, без ffmpeg
        for t in transcodings:
            if _tc_protocol(t) == "progressive" and t["preset"].startswith("mp3"):
                return t

        # 2) HLS по приоритету
        by_preset = {t["preset"]: t for t in transcodings if _tc_protocol(t) == "hls"}
        for p in PRESET_PRIORITY:
            if p in by_preset:
                return by_preset[p]

        # 3) фолбэк: любой по приоритету, независимо от protocol
        #    (на случай если SoundCloud снова добавит новое значение)
        for p in PRESET_PRIORITY:
            for t in transcodings:
                if t["preset"] == p:
                    return t

        raise DrmError(
            f"нет подходящего формата из {[t['preset'] for t in transcodings]}"
        )

    def _resolve_stream(self, track: dict) -> tuple[str, str, str]:
        """-> (url, ext, mime). Ничего не скачивает."""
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
        is_hls_url = ".m3u8" in url

        # progressive mp3 без .m3u8 -> реальный mp3
        if preset.startswith("mp3") and not is_hls_url:
            return url, "mp3", "audio/mpeg"
        if preset == "abr_sq":
            return url, "webm", "audio/webm"
        # иначе — HLS или прямая m4a
        return url, "m4a", "audio/mp4"

    def parse(self, track_id: str) -> dict:
        track = self._track(track_id)
        tc = self._pick_transcoding(track)
        url, ext, mime = self._resolve_stream(track)
        return {
            "id": str(track["id"]),
            "title": track.get("title"),
            "artist": (track.get("user") or {}).get("username"),
            "duration": round(
                (track.get("full_duration") or track.get("duration") or 0) / 1000
            ),
            "policy": track.get("policy"),
            "stream_url": url,
            "ext": ext,
            "mime": mime,
            "preset": tc.get("preset"),
            "protocol": _tc_protocol(tc),
        }


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def _main() -> int:
    p = SoundCloudParser()

    print("=== client_id ===")
    try:
        cid = p._client_id(force=True)
        print("ok:", cid)
    except Exception as e:
        print(f"FAIL: {type(e).__name__}: {e}")
        return 1

    query = sys.argv[1] if len(sys.argv) > 1 else "daft punk"
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 5

    print(f"\n=== search({query!r}, limit={limit}) ===")
    try:
        results = p.search(query, limit=limit)
    except Exception as e:
        print(f"FAIL: {type(e).__name__}: {e}")
        return 1

    if not results:
        print("пустой результат")
        return 1

    for r in results:
        print(
            f"  {r['id']:>12}  {r['artist']} — {r['title']}  "
            f"({r['duration']}s)  {r['permalink_url']}"
        )

    first = results[0]
    print(f"\n=== parse({first['id']}) ===")
    try:
        info = p.parse(first["id"])
    except Exception as e:
        print(f"FAIL: {type(e).__name__}: {e}")
        return 1

    for k, v in info.items():
        if k == "stream_url" and v and len(v) > 120:
            v = v[:120] + "..."
        print(f"  {k:11} = {v}")

    print("\nOK — парсинг работает.")
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())