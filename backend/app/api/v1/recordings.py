import asyncio
import time
from collections import OrderedDict
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, Query

router = APIRouter(prefix="/lyrics", tags=["lyrics"])
_lock = asyncio.Lock()
_next = 0.0
_cache: OrderedDict[str, tuple[float, list[dict]]] = OrderedDict()


def phrase(value: str) -> str:
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'


@router.get("/recording")
async def recording_metadata(title: Annotated[str, Query(min_length=1, max_length=160)],
                             artist: Annotated[str, Query(min_length=1, max_length=160)],
                             isrc: Annotated[str, Query(pattern=r"^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$")] | None = None):
    global _next
    query = "isrc:" + isrc if isrc else "recording:" + phrase(title.strip()) + " AND artist:" + phrase(artist.strip())
    now = time.monotonic()
    prior = _cache.get(query)
    if prior and now - prior[0] < 900:
        _cache.move_to_end(query)
        return prior[1]
    if _lock.locked() or now < _next:
        raise HTTPException(429, "Поиск метаданных занят. Попробуйте чуть позже.", headers={"Retry-After": "2"})
    async with _lock:
        _next = time.monotonic() + 1.1
        try:
            async with httpx.AsyncClient(timeout=4.5, follow_redirects=False) as client:
                result = await client.get(
                    "https://musicbrainz.org/ws/2/recording",
                    params={"query": query, "fmt": "json", "limit": 5},
                    headers={"User-Agent": "Lonetrack/0.1 (http://localhost:5173/)"},
                )
                if result.status_code in (429, 503):
                    try:
                        delay = max(1, min(300, int(result.headers.get("Retry-After", "10"))))
                    except ValueError:
                        delay = 10
                    _next = time.monotonic() + delay
                result.raise_for_status()
                raw = result.json()
        except (httpx.HTTPError, ValueError):
            raise HTTPException(502, "Не удалось проверить метаданные записи.") from None
        rows = []
        for record in raw.get("recordings", [])[:5]:
            title = record.get("title")
            credits = record.get("artist-credit", [])
            artist = "".join(str(credit.get("name", "")) + str(credit.get("joinphrase", "")) for credit in credits)
            duration = record.get("length")
            if isinstance(title, str) and artist and type(duration) is int and duration > 0:
                rows.append({"title": title[:160], "artist": artist[:160], "duration": round(duration / 1000)})
        _cache[query] = (time.monotonic(), rows)
        _cache.move_to_end(query)
        if len(_cache) > 128:
            _cache.popitem(last=False)
        return rows
