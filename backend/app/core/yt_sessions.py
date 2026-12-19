import random
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import httpx

from app.core import config
from app.core.track_source import SourceError

COOKIE_HOST = ".youtube.com"
TOUCH_URL = "https://music.youtube.com/"
WARM_INTERVAL = 20 * 60


def _load_netscape(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) >= 7:
            out[parts[5]] = parts[6]
    return out


def _save_netscape(path: Path, jar) -> None:
    lines = ["# Netscape HTTP Cookie File", ""]
    for c in jar:
        domain = c.domain or COOKIE_HOST
        secure = "TRUE" if c.secure else "FALSE"
        expires = int(c.expires) if getattr(c, "expires", None) else 0
        lines.append(
            "\t".join([domain, "TRUE", c.path or "/", secure, str(expires), c.name, c.value])
        )
    tmp = path.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    tmp.replace(path)


@dataclass
class Slot:
    cookies: Path | None  # None = анонимная сессия без куки (запасной вариант)
    proxy: str | None = None
    fails: int = 0
    cooldown_until: float = 0.0
    uses: int = 0
    last_used: float = 0.0
    dead: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)

    @property
    def ready(self) -> bool:
        return not self.dead and time.monotonic() >= self.cooldown_until


class SessionPool:
    def __init__(self, session_dir: str, proxy_file: str | None = None):
        self.dir = Path(session_dir)
        self.proxy_file = Path(proxy_file) if proxy_file else None
        self._slots: list[Slot] = []
        self._lock = threading.Lock()
        self._warm_stop = threading.Event()
        self._warm_thread: threading.Thread | None = None
        self._sig: tuple = ()
        self.reload()
        self._start_warmer()

    # ---------- загрузка ----------

    def _proxies(self) -> list[str | None]:
        if not self.proxy_file or not self.proxy_file.exists():
            return [None]
        items: list[str | None] = [
            ln.strip()
            for ln in self.proxy_file.read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.startswith("#")
        ]
        return items or [None]

    def reload(self) -> None:
        if not self.dir.exists():
            self.dir.mkdir(parents=True, exist_ok=True)

        files = sorted(p for p in self.dir.glob("*.txt") if p.stat().st_size > 0)
        proxies = self._proxies()
        slots = [Slot(cookies=f, proxy=proxies[i % len(proxies)]) for i, f in enumerate(files)]
        # Анонимная сессия всегда есть: куки не обязательны, а при протухших она подхватывает работу
        slots.append(Slot(cookies=None, proxy=proxies[0]))
        with self._lock:
            self._slots = slots
            self._sig = self._signature()

    def _signature(self) -> tuple:
        try:
            return tuple(sorted((p.name, p.stat().st_mtime_ns) for p in self.dir.glob("*.txt")))
        except OSError:
            return ()

    def _maybe_reload(self) -> None:
        """Новый или обновлённый куки-файл подхватывается без перезапуска (и оживляет «мёртвые» сессии)."""
        if self._signature() != self._sig:
            self.reload()

    # ---------- выбор слота ----------

    def acquire(self, exclude: set[int] | None = None) -> Slot:
        exclude = exclude or set()
        self._maybe_reload()
        with self._lock:
            now = time.monotonic()
            live = [s for s in self._slots if not s.dead]
            if not live:
                raise SourceError("все YouTube-сессии мертвы — обнови куки")

            candidates = [s for s in live if s.ready and id(s) not in exclude]
            if not candidates:
                # всё в кулдауне — берём того, кто освободится раньше
                candidates = sorted(live, key=lambda s: s.cooldown_until)
                if not candidates:
                    raise SourceError("нет доступных YouTube-сессий")

            slot = min(
                candidates,
                key=lambda s: (s.cookies is None, s.uses / max(config.YT_MAX_USES_PER_SLOT, 1), s.last_used),  # анонимная — в последнюю очередь
            )
            slot.uses += 1
            slot.last_used = now
            return slot

    # ---------- здоровье ----------

    def report_ok(self, slot: Slot) -> None:
        with slot.lock:
            slot.fails = 0
            slot.cooldown_until = 0.0
        if slot.uses >= config.YT_MAX_USES_PER_SLOT:
            slot.uses = 0

    def report_fail(self, slot: Slot, reason: str = "") -> None:
        with slot.lock:
            slot.fails += 1
            cap = 300 if slot.cookies is None else 3600  # анонимная сессия единственная, ей не нужен долгий простой
            backoff = min(config.YT_SLOT_COOLDOWN_BASE * (2 ** (slot.fails - 1)), cap)
            slot.cooldown_until = time.monotonic() + backoff
            slot.uses = 0
            if slot.fails >= config.YT_SLOT_MAX_FAILS and slot.cookies is not None:
                slot.dead = True

    def stats(self) -> list[dict]:
        now = time.monotonic()
        return [
            {
                "file": s.cookies.name if s.cookies else "anonymous",
                "proxy": bool(s.proxy),
                "fails": s.fails,
                "dead": s.dead,
                "cooldown": round(max(s.cooldown_until - now, 0), 1),
            }
            for s in self._slots
        ]

    # ---------- прогрев ----------

    def _touch(self, slot: Slot) -> None:
        if slot.cookies is None:
            return
        try:
            jar = _load_netscape(slot.cookies)
            with httpx.Client(
                cookies=jar,
                follow_redirects=True,
                timeout=20,
                proxy=slot.proxy,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    "Accept-Language": "en-US,en;q=0.9",
                },
            ) as c:
                c.get(TOUCH_URL)
                _save_netscape(slot.cookies, c.cookies.jar)
            self._sig = self._signature()  # свою запись не считаем «внешним обновлением»
        except Exception:
            pass

    def _warm_loop(self) -> None:
        while not self._warm_stop.wait(WARM_INTERVAL + random.uniform(0, 120)):
            for slot in list(self._slots):
                if slot.dead:
                    continue
                self._touch(slot)
                time.sleep(random.uniform(2, 6))

    def _start_warmer(self) -> None:
        if self._warm_thread and self._warm_thread.is_alive():
            return
        self._warm_thread = threading.Thread(target=self._warm_loop, daemon=True)
        self._warm_thread.start()

    def stop(self) -> None:
        self._warm_stop.set()