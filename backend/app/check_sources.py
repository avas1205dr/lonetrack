"""Пошаговая проверка источника: поиск -> артист -> (по желанию) скачивание.

Запуск из корня проекта (код подключён томом, пересборка не нужна):
  docker compose --env-file backend/.env exec worker uv run python -m app.check_sources deezer "madk1d"
  docker compose --env-file backend/.env exec worker uv run python -m app.check_sources youtube "madk1d" --download
"""
import argparse
import asyncio
import time
from pathlib import Path

from app.core.sources import get_source


async def step(title: str, coro):
    t = time.perf_counter()
    try:
        res = await coro
    except Exception as e:
        print(f"[FAIL] {title}: {type(e).__name__}: {e}")
        return None
    print(f"[ OK ] {title} ({time.perf_counter() - t:.1f} с)")
    return res


async def main(a: argparse.Namespace) -> None:
    src = get_source(a.source)
    found = await step("поиск", src.search(a.query, a.limit))
    if not found:
        return
    for t in found:
        print(f"       {t.external_id:>14}  {t.artist_name} — {t.name} [{t.duration_seconds} с]")
    first = found[0]

    if first.artist_external_id:
        prof = await step("профиль артиста", src.artist_profile(first.artist_external_id))
        if prof:
            print(f"       {prof.get('name')}, подписчиков: {prof.get('subscribers')}")
        tracks = await step("треки артиста", src.artist_tracks(first.artist_external_id, 5))
        if tracks:
            print(f"       получено: {len(tracks)}")
        albums = await step("альбомы артиста", src.artist_albums(first.artist_external_id, 5))
        if albums:
            print(f"       получено: {len(albums)}")
    if first.album_external_id:
        album = await step("треки альбома", src.album_tracks(first.album_external_id))
        if album:
            print(f"       получено: {len(album)}")

    if a.download:
        res = await step(f"скачивание {first.external_id}", src.fetch_track(first.external_id))
        if res:
            data, ext, mime = res
            path = Path(f"/tmp/check_{a.source}.{ext}")
            path.write_bytes(data)
            print(f"       {len(data) / 1024:.0f} КБ, .{ext}, {mime} -> {path}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("source")
    p.add_argument("query")
    p.add_argument("--limit", type=int, default=5)
    p.add_argument("--download", action="store_true")
    asyncio.run(main(p.parse_args()))
