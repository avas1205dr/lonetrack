import json
import logging
import random
import shutil
import threading
import time
from pathlib import Path
from typing import Any, cast

import httpx
import yt_dlp
import yt_dlp.utils
from ytmusicapi import YTMusic

from app.core import config
from app.core.track_source import DrmError, SourceError
from app.core.yt_sessions import SessionPool, Slot


JUNK = ("sped up", "nightcore", "8d audio", "1 hour", "slowed", "reverb", "speed up")
SEARCH_CACHE_KEY = "yt:search:{}"
CACHE_TTL = 3600
MAX_PARALLEL = 3
DL_RETRIES = 3
DL_ATTEMPTS = 5  # попыток скачивания (каждая с другим клиентом YouTube)
# Разные «клиенты» YouTube по-разному реагируют на проверку «подтвердите, что вы не бот».
# Запоминаем, какой сработал, и в следующий раз начинаем с него.
CLIENT_CHAINS: list[list[str] | None] = [None, ["android_vr"], ["tv"], ["web_safari"], ["mweb"]]
log = logging.getLogger(__name__)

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


def _thumb(node):
    thumbs = (node or {}).get("thumbnails") or []
    if not thumbs:
        return None
    best = max(thumbs, key=lambda t: (t.get("width") or 0) * (t.get("height") or 0))
    url = best.get("url") or ""
    return url.split("=w")[0] + "=w1000-h1000-l90-rj" if "=w" in url else url or None


class YouTubeParser:
    source = "youtube"

    def __init__(self, out_dir: str = "/data/tmp"):
        self.out_dir = Path(out_dir)
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self.pool = SessionPool(config.YT_SESSION_DIR, config.YT_PROXY_LIST_FILE)
        self._clients: dict[str, YTMusic] = {}
        self._client_lock = threading.Lock()
        self._sem = threading.Semaphore(MAX_PARALLEL)
        self._first = 0  # индекс клиента, с которого начинать

    # ---------- клиент под сессию ----------

    def _client(self, slot: Slot) -> YTMusic:
        # Поиск, артисты и альбомы не требуют входа: клиент без авторизации (ytmusicapi не читает cookies.txt)
        key = slot.proxy or ""
        with self._client_lock:
            if key not in self._clients:
                proxies = {"http": slot.proxy, "https": slot.proxy} if slot.proxy else None
                self._clients[key] = YTMusic(proxies=proxies)
            return self._clients[key]

    def _pot(self, video_id: str, slot: Slot) -> str | None:
        url = getattr(config, "YT_POT_PROVIDER_URL", None)
        if not url:
            return None
        try:
            r = httpx.post(
                url,
                json={"content_binding": video_id},
                timeout=15,
                proxy=slot.proxy,
            )
            r.raise_for_status()
            return r.json().get("po_token")
        except Exception:
            return None

    # ---------- нормализация ----------

    @staticmethod
    def _node(t: dict, strict: bool = True) -> dict | None:
        if (strict and t.get("resultType") != "song") or not t.get("videoId"):
            return None
        title = t.get("title") or ""
        if any(j in title.lower() for j in JUNK):
            return None
        dur = t.get("duration_seconds") or 0
        if dur <= 0:
            return None
        artists = t.get("artists") or []
        if not artists:
            return None
        album = t.get("album") or {}
        return {
            "id": t["videoId"],
            "title": title,
            "artist": artists[0].get("name") or "Unknown",
            "artist_id": artists[0].get("id"),
            "duration": int(dur),
            "artwork": _thumb(t),
            "album_name": album.get("name"),
            "album_id": album.get("id"),
            "isrc": None,
            "permalink_url": f"https://music.youtube.com/watch?v={t['videoId']}",
        }

    def _call(self, fn, *args, **kwargs):
        """Вызов ytmusicapi со сменой сессии при бот-чеке."""
        tried: set[int] = set()
        last: Exception | None = None
        for _ in range(DL_RETRIES):
            slot = self.pool.acquire(exclude=tried)
            tried.add(id(slot))
            try:
                res = fn(self._client(slot), *args, **kwargs)
                self.pool.report_ok(slot)
                return res
            except (TypeError, AttributeError, KeyError, IndexError) as e:
                # ошибка в нашем коде или в формате ответа: сессия ни при чём, штрафовать её нельзя
                raise SourceError(f"ytmusicapi: {type(e).__name__}: {e}") from e
            except Exception as e:
                msg = str(e).lower()
                if "429" in msg or "quota" in msg:
                    self.pool.report_fail(slot, "429")
                    time.sleep(random.uniform(1, 3))
                    last = e
                    continue
                self.pool.report_fail(slot, msg[:80])
                last = e
        raise SourceError(f"ytmusicapi: {last}")

    # ---------- поиск ----------

    def search(self, query: str, limit: int = 20) -> list[dict]:
        key = SEARCH_CACHE_KEY.format(f"{query.lower().strip()}:{limit}")
        cached = _cache_get(key)
        if cached:
            return json.loads(cached)

        raw = self._call(lambda c: c.search(query, filter="songs", limit=min(limit * 3, 60)))
        out = []
        for t in raw:
            n = self._node(t)
            if n:
                out.append(n)
            if len(out) >= limit:
                break
        if out:
            _cache_set(key, json.dumps(out, ensure_ascii=False), CACHE_TTL)
        return out

    # ---------- артист / альбом ----------

    def _artist_raw(self, channel_id: str) -> dict:
        """get_artist одним запросом на профиль, песни и альбомы; ответ кэшируется."""
        key = f"yt:artist:{channel_id}"
        cached = _cache_get(key)
        if cached:
            return json.loads(cached)
        raw = self._call(lambda c: c.get_artist(channel_id)) or {}
        if raw.get("name"):
            _cache_set(key, json.dumps(raw, ensure_ascii=False), CACHE_TTL)
        return raw

    def artist_profile(self, channel_id: str) -> dict:
        raw = self._artist_raw(channel_id)
        if not raw.get("name"):
            raise SourceError(f"артист {channel_id} не найден")
        return {
            "id": channel_id,
            "name": raw["name"],
            "description": raw.get("description"),
            "subscribers": raw.get("subscribers"),
            "artwork": _thumb(raw),
            "albums_count": len((raw.get("albums") or {}).get("results") or []),
        }

    def artist_tracks(self, channel_id: str, limit: int = 25) -> list[dict]:
        sec = self._artist_raw(channel_id).get("songs") or {}
        songs = sec.get("results") or []
        if sec.get("browseId"):  # в самом ответе у песен нет длительности: берём их из плейлиста артиста
            try:
                pl = self._call(lambda c: c.get_playlist(sec["browseId"], limit=limit))
                songs = (pl or {}).get("tracks") or songs
            except SourceError:
                pass
        out = []
        for t in songs:
            n = self._node(t, strict=False)  # у песен из артиста нет resultType
            if n:
                n["artist_id"] = n["artist_id"] or channel_id
                out.append(n)
            if len(out) >= limit:
                break
        return out

    def artist_albums(self, channel_id: str, limit: int = 25) -> list[dict]:
        raw = self._artist_raw(channel_id)

        def section(sec: dict, kind: str) -> list[dict]:
            items = sec.get("results") or []
            # get_artist_albums требует params из ответа get_artist (без них падает)
            if sec.get("browseId") and sec.get("params") and limit > len(items):
                try:
                    items = self._call(lambda c: c.get_artist_albums(sec["browseId"], sec["params"], limit=limit)) or items
                except SourceError:
                    pass
            return [{**a, "_kind": kind} for a in items]

        items = section(raw.get("albums") or {}, "Альбом") + section(raw.get("singles") or {}, "Сингл")
        return [
            {
                "id": a["browseId"],
                "title": a.get("title"),
                "year": a.get("year"),
                "type": a.get("type") or a["_kind"],
                "artwork": _thumb(a),
            }
            for a in items
            if a.get("browseId")
        ][:limit]

    def album_tracks(self, album_id: str) -> list[dict]:
        raw = self._call(lambda c: c.get_album(album_id))
        if not raw:
            raise SourceError(f"альбом {album_id} не найден")
        artist = (raw.get("artists") or [{}])[0]
        out = []
        for t in raw.get("tracks") or []:
            if not t.get("videoId"):
                continue
            out.append({
                "id": t["videoId"],
                "title": t.get("title"),
                "artist": artist.get("name") or "Unknown",
                "artist_id": artist.get("id"),
                "duration": int(t.get("duration_seconds") or 0),
                "artwork": _thumb(raw) or _thumb(t),
                "album_name": raw.get("title"),
                "album_id": album_id,
                "isrc": None,
                "permalink_url": f"https://music.youtube.com/watch?v={t['videoId']}",
            })
        return out

    # ---------- скачивание ----------

    def _opts(self, video_id: str, slot: Slot, clients: list[str] | None = None) -> dict[str, Any]:
        # Клиентов не навязываем: yt-dlp сам выбирает рабочие под текущее состояние YouTube.
        # PO-токены (замена куки) автоматически выдаёт плагин bgutil, если запущен контейнер pot.
        ex: dict = {}
        if clients:
            ex["youtube"] = {"player_client": clients}
        pot = getattr(config, "YT_POT_PROVIDER_URL", None)
        if pot:
            ex["youtubepot-bgutilhttp"] = {"base_url": [pot]}

        opts = {
            "format": "bestaudio[acodec=opus]/bestaudio[acodec=mp4a]/bestaudio",
            "outtmpl": str(self.out_dir / "%(id)s.%(ext)s"),
            "quiet": True,
            "noprogress": True,
            "noplaylist": True,
            "nocheckcertificate": True,
            "js_runtimes": {"deno": {}},
            "extractor_args": ex,
            "remote_components": ["ejs:github"],  # скрипт-решатель проверок YouTube для deno
            "retries": 2,
            "fragment_retries": 2,
            "postprocessors": [
                {"key": "FFmpegExtractAudio", "preferredcodec": "opus", "preferredquality": "0"}
            ],
        }
        if slot.cookies:
            opts["cookiefile"] = str(slot.cookies)
        if slot.proxy:
            opts["proxy"] = slot.proxy
        return opts

    def _try_download(self, video_id: str) -> tuple[bytes, str, str]:
        if not shutil.which("deno"):
            raise SourceError("deno не найден — nsig не решается")
        if not shutil.which("ffmpeg"):
            raise SourceError("ffmpeg не найден")

        tried: set[int] = set()
        last: Exception | None = None

        for attempt in range(DL_ATTEMPTS):
            idx = (self._first + attempt) % len(CLIENT_CHAINS)
            slot = self.pool.acquire(exclude=tried)
            tried.add(id(slot))
            with self._sem:
                time.sleep(random.uniform(0.3, 1.2))
                try:
                    with yt_dlp.YoutubeDL(cast(Any, self._opts(video_id, slot, CLIENT_CHAINS[idx]))) as ydl:
                        info = ydl.extract_info(
                            f"https://music.youtube.com/watch?v={video_id}"
                        )
                    if info is None:
                        raise SourceError("пустой info")
                except yt_dlp.utils.DownloadError as e:
                    msg = str(e)
                    low = msg.lower()
                    self.pool.report_fail(slot, low[:80])
                    last = e
                    if "not a bot" in low or "sign in" in low:
                        continue
                    if "429" in low or "too many" in low:
                        time.sleep(random.uniform(2, 5))
                        continue
                    if "private" in low or "unavailable" in low:
                        raise DrmError(f"недоступен: {msg[:200]}") from e
                    continue
                finally:
                    files = [
                        p for p in self.out_dir.glob(f"{video_id}.*")
                        if p.suffix in (".opus", ".webm", ".m4a", ".mp3")
                    ]
                    if files:
                        path = max(files, key=lambda p: p.stat().st_size)
                        data = path.read_bytes()
                        ext = path.suffix.lstrip(".")
                        for p in self.out_dir.glob(f"{video_id}.*"):
                            p.unlink(missing_ok=True)
                        if len(data) >= 8192:
                            self._first = idx
                            log.info("youtube %s: скачано клиентом %s с попытки %d", video_id, CLIENT_CHAINS[idx] or "по умолчанию", attempt + 1)
                            self.pool.report_ok(slot)
                            mime = {
                                "opus": "audio/ogg", "webm": "audio/webm",
                                "m4a": "audio/mp4", "mp3": "audio/mpeg",
                            }.get(ext, "application/octet-stream")
                            return data, ext, mime
                        last = SourceError("пустой поток")
                    else:
                        last = SourceError("файл не создан")

        raise SourceError(f"youtube: не удалось после {DL_ATTEMPTS} попыток ({last})")

    def download(self, video_id: str) -> tuple[bytes, str, str]:
        return self._try_download(video_id)

    def download_bytes(self, video_id: str) -> bytes:
        return self._try_download(video_id)[0]

    def stats(self) -> list[dict]:
        return self.pool.stats()