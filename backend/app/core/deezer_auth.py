import threading
import time
from pathlib import Path
from typing import Any, cast

from app.core import config
from app.core.track_source import DrmError

COOLDOWN = 300


from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from deezer import Deezer


class ArlPool:
    def __init__(self):
        self._lock = threading.Lock()
        self._arls: list[dict] = []
        self._idx = 0
        self._clients: dict[str, "Deezer"] = {}
        self._mtime = 0.0
        self.reload()

    def _read(self) -> list[str]:
        items: list[str] = []
        if config.DEEZER_ARLS:
            items += [a.strip() for a in config.DEEZER_ARLS.split(",") if a.strip()]
        path = getattr(config, "DEEZER_ARL_FILE", None)
        if path and Path(path).exists():
            items += [
                ln.strip()
                for ln in Path(path).read_text(encoding="utf-8").splitlines()
                if ln.strip() and not ln.startswith("#")
            ]
        seen, out = set(), []
        for a in items:
            if a not in seen:
                seen.add(a)
                out.append(a)
        return out

    def reload(self) -> None:
        arls = self._read()
        if not arls:
            raise DrmError("нет ARL — полные треки Deezer недоступны")
        with self._lock:
            self._arls = [
                {"arl": a, "fails": 0, "cooldown_until": 0.0, "dead": False} for a in arls
            ]
            self._idx = 0
            self._mtime = self._file_mtime()
            self._clients = {k: v for k, v in self._clients.items() if k in arls}

    def _file_mtime(self) -> float:
        path = getattr(config, "DEEZER_ARL_FILE", None)
        try:
            return Path(path).stat().st_mtime if path else 0.0
        except OSError:
            return 0.0

    def _pick(self) -> dict:
        if self._file_mtime() != self._mtime:  # файл с ARL обновили: подхватываем без перезапуска
            try:
                self.reload()
            except DrmError:
                pass  # файл опустел: остаёмся на прежних
        with self._lock:
            now = time.monotonic()
            live = [s for s in self._arls if not s["dead"]]
            if not live:
                raise DrmError("все ARL мертвы — обнови файл")
            for _ in range(len(live)):
                slot = live[self._idx % len(live)]
                self._idx += 1
                if now >= slot["cooldown_until"]:
                    return slot
            return min(live, key=lambda s: s["cooldown_until"])

    def client(self, slot: dict) -> "Deezer":
        key = slot["arl"]
        if key in self._clients:
            return self._clients[key]
        from deezer import Deezer

        try:
            c = Deezer(**cast(Any, {"arl": key}))
        except Exception as e:
            self.fail(slot)
            raise DrmError(f"ARL не принят: {e}") from e
        self._clients[key] = c
        return c

    def ok(self, slot: dict) -> None:
        with self._lock:
            slot["fails"] = 0
            slot["cooldown_until"] = 0.0

    def fail(self, slot: dict) -> None:
        with self._lock:
            slot["fails"] += 1
            slot["cooldown_until"] = time.monotonic() + min(COOLDOWN * slot["fails"], 3600)
            self._clients.pop(slot["arl"], None)
            if slot["fails"] >= 3:
                slot["dead"] = True

    def stats(self) -> list[dict]:
        now = time.monotonic()
        return [
            {
                "n": i,
                "fails": s["fails"],
                "dead": s["dead"],
                "cooldown": round(max(s["cooldown_until"] - now, 0), 1),
            }
            for i, s in enumerate(self._arls)
        ]