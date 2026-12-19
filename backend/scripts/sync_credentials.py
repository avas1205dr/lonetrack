"""Забирает куки YouTube и ARL Deezer из браузера и кладёт в папку data/, откуда их читает приложение.

Запускать на компьютере (не в контейнере), из папки backend:
  uv run python scripts/sync_credentials.py                      # один раз
  uv run python scripts/sync_credentials.py --watch 30           # каждые 30 минут, пока окно открыто
  uv run python scripts/sync_credentials.py --browser chrome     # другой браузер (по умолчанию firefox)

В этом браузере нужно один раз войти в YouTube и Deezer. Приложение подхватывает новые файлы само.
"""
import argparse
import hashlib
import json
import time
from pathlib import Path

from yt_dlp.cookies import extract_cookies_from_browser

DATA = Path(__file__).resolve().parents[2] / "data"  # рядом с docker-compose.yml
YT_FILE = DATA / "yt-sessions" / "browser.txt"
DZ_FILE = DATA / "deezer-arls.txt"
STATE = DATA / ".sync-state.json"
YT_DOMAINS = ("youtube.com", "google.com")
LOGIN_COOKIES = {"SID", "__Secure-3PSID", "SAPISID", "__Secure-3PAPISID"}


def netscape(jar) -> tuple[str, set[str]]:
    lines, names = ["# Netscape HTTP Cookie File", ""], set()
    for c in jar:
        d = (c.domain or "").lstrip(".")
        if not any(d == x or d.endswith("." + x) for x in YT_DOMAINS):
            continue
        names.add(c.name)
        lines.append("\t".join([
            c.domain, "TRUE" if c.domain.startswith(".") else "FALSE", c.path or "/",
            "TRUE" if c.secure else "FALSE", str(int(c.expires or 0)), c.name, c.value,
        ]))
    return "\n".join(lines) + "\n", names


def write_if_changed(path: Path, text: str, state: dict, key: str) -> bool:
    """Не трогаем файл, если в браузере ничего нового: иначе затёрлись бы куки, которые приложение уже освежило."""
    digest = hashlib.sha256(text.encode()).hexdigest()
    if state.get(key) == digest and path.exists():
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)
    state[key] = digest
    return True


def sync(browser: str, profile: str | None) -> None:
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    try:
        jar = extract_cookies_from_browser(browser, profile)
    except Exception as e:
        print(f"[FAIL] не удалось прочитать куки из {browser}: {e}")
        if browser in ("chrome", "edge", "brave", "chromium"):
            print("       Chrome на Windows шифрует куки так, что их часто не прочитать. Используй Firefox (--browser firefox).")
        return

    text, names = netscape(jar)
    if names & LOGIN_COOKIES:
        changed = write_if_changed(YT_FILE, text, state, "yt")
        print(f"[ OK ] YouTube: {'куки обновлены' if changed else 'без изменений'} -> {YT_FILE}")
    else:
        print("[WARN] YouTube: в браузере нет входа в аккаунт. Без куки приложение работает анонимно.")

    arl = next((c.value for c in jar if c.name == "arl" and "deezer.com" in (c.domain or "")), None)
    if arl:
        changed = write_if_changed(DZ_FILE, arl + "\n", state, "dz")
        print(f"[ OK ] Deezer: ARL …{arl[-4:]} {'обновлён' if changed else 'без изменений'} -> {DZ_FILE}")
    else:
        print("[WARN] Deezer: ARL не найден, войди в deezer.com в этом браузере.")

    DATA.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--browser", default="firefox")
    p.add_argument("--profile", default=None)
    p.add_argument("--watch", type=int, default=0, metavar="МИНУТ")
    a = p.parse_args()
    while True:
        print(time.strftime("%H:%M:%S"), "синхронизация…")
        sync(a.browser, a.profile)
        if not a.watch:
            break
        time.sleep(a.watch * 60)
