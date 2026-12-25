"""
Smart Triggers: condition-based automations for EDITH ("when X, automatically do Y").

Routines run on demand or on a clock; Modes are one-tap. Triggers are the reactive
layer: each pairs a *condition* about the machine with an *action*, and a lightweight
polling loop fires the action the moment the condition becomes true.

Conditions (evaluated against live metrics):
- ``battery_below``    {percent, only_unplugged?}
- ``battery_above``    {percent}
- ``disk_free_below``  {percent}
- ``ram_usage_above``  {percent}

Actions (all go through the exact same safety tiers as chat / routines / modes):
- ``notify``       {title, body?}
- ``run_routine``  {name}
- ``run_mode``     {id}
- ``command``      {text}   plain-English command

Each trigger has a cooldown so a lingering condition cannot spam-fire. Stored in
``data/triggers.json``. The polling loop is started from the server lifespan.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger

from edith.config import find_project_root
from edith.core.timeutils import utc_now_naive

TRIGGERS_FILE = find_project_root() / "data" / "triggers.json"

# Default gap between two fires of the same trigger (seconds).
DEFAULT_COOLDOWN_SECONDS = 900
# How often the polling loop re-reads metrics (seconds). Clamped to >= 5.
DEFAULT_POLL_INTERVAL = 30

CONDITION_TYPES = ("battery_below", "battery_above", "disk_free_below", "ram_usage_above")
ACTION_TYPES = ("notify", "run_routine", "run_mode", "command")

_CONDITION_LABELS = {
    "battery_below": "Battery below {percent}%{unplugged}",
    "battery_above": "Battery above {percent}%",
    "disk_free_below": "Disk free below {percent}%",
    "ram_usage_above": "RAM usage above {percent}%",
}


def _now_iso() -> str:
    return utc_now_naive().isoformat(timespec="seconds")


class TriggerManager:
    """CRUD + condition evaluation + debounced firing for Smart Triggers."""

    def __init__(self) -> None:
        self._triggers: List[Dict[str, Any]] = []
        self._task: Optional[asyncio.Task] = None
        self._interval = DEFAULT_POLL_INTERVAL
        self._load()

    # ---- persistence -------------------------------------------------------

    def _load(self) -> None:
        try:
            data = json.loads(TRIGGERS_FILE.read_text(encoding="utf-8"))
            self._triggers = data if isinstance(data, list) else []
        except FileNotFoundError:
            self._triggers = []
        except Exception as e:
            logger.error(f"Could not read triggers ({e}); starting empty")
            self._triggers = []

    def _save(self) -> None:
        try:
            TRIGGERS_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = TRIGGERS_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._triggers, indent=2), encoding="utf-8")
            tmp.replace(TRIGGERS_FILE)
        except Exception as e:
            logger.error(f"Could not save triggers: {e}")

    # ---- validation --------------------------------------------------------

    @staticmethod
    def _clean_condition(cond: Any) -> Dict[str, Any]:
        if not isinstance(cond, dict):
            raise ValueError("condition must be an object with a 'type'")
        ctype = str(cond.get("type", "")).strip()
        if ctype not in CONDITION_TYPES:
            raise ValueError(
                f"unknown condition type '{ctype}'. Choose from: {', '.join(CONDITION_TYPES)}"
            )
        out: Dict[str, Any] = {"type": ctype}
        try:
            pct = int(cond.get("percent"))
        except (TypeError, ValueError):
            raise ValueError("'percent' must be a whole number")
        if not 0 <= pct <= 100:
            raise ValueError("'percent' must be between 0 and 100")
        out["percent"] = pct
        if ctype == "battery_below":
            out["only_unplugged"] = bool(cond.get("only_unplugged", False))
        return out

    @staticmethod
    def _clean_action(action: Any) -> Dict[str, Any]:
        if not isinstance(action, dict):
            raise ValueError("action must be an object with a 'type'")
        atype = str(action.get("type", "")).strip()
        if atype not in ACTION_TYPES:
            raise ValueError(
                f"unknown action type '{atype}'. Choose from: {', '.join(ACTION_TYPES)}"
            )
        out: Dict[str, Any] = {"type": atype}
        if atype == "notify":
            title = str(action.get("title", "")).strip()
            if not title:
                raise ValueError("a 'notify' action needs a title")
            out["title"] = title[:160]
            out["body"] = str(action.get("body", "")).strip()[:500]
        elif atype == "run_routine":
            name = str(action.get("name", "")).strip()
            if not name:
                raise ValueError("a 'run_routine' action needs a routine name")
            out["name"] = name
        elif atype == "run_mode":
            mid = str(action.get("id", "")).strip()
            if not mid:
                raise ValueError("a 'run_mode' action needs a mode id")
            out["id"] = mid
        elif atype == "command":
            text = str(action.get("text", "")).strip()
            if not text:
                raise ValueError("a 'command' action needs text")
            out["text"] = text[:300]
        return out

    @staticmethod
    def _clean_cooldown(value: Any) -> int:
        try:
            secs = int(value)
        except (TypeError, ValueError):
            return DEFAULT_COOLDOWN_SECONDS
        return max(0, min(secs, 86_400))

    def _new(
        self,
        name: str,
        condition: Dict[str, Any],
        action: Dict[str, Any],
        description: str = "",
        cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
        enabled: bool = True,
    ) -> Dict[str, Any]:
        return {
            "id": uuid.uuid4().hex[:10],
            "name": name.strip()[:60] or "Untitled trigger",
            "description": (description or "").strip()[:200],
            "condition": condition,
            "action": action,
            "cooldown_seconds": self._clean_cooldown(cooldown_seconds),
            "enabled": bool(enabled),
            "created_at": _now_iso(),
            "last_fired": None,
            "last_result": None,
            "fire_count": 0,
        }

    # ---- CRUD --------------------------------------------------------------

    def list(self) -> List[Dict[str, Any]]:
        return [dict(t) for t in self._triggers]

    def find(self, key: str) -> Optional[Dict[str, Any]]:
        k = (key or "").strip().lower()
        if not k:
            return None
        for t in self._triggers:
            if t["id"] == key or t["name"].lower() == k:
                return t
        for t in self._triggers:
            if k in t["name"].lower():
                return t
        return None

    def create(
        self,
        name: str,
        condition: Dict[str, Any],
        action: Dict[str, Any],
        description: str = "",
        cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
        enabled: bool = True,
    ) -> Dict[str, Any]:
        existing = self.find(name)
        if existing and existing["name"].lower() == name.strip().lower():
            raise ValueError(f"a trigger called '{name}' already exists")
        t = self._new(
            name,
            self._clean_condition(condition),
            self._clean_action(action),
            description,
            cooldown_seconds,
            enabled,
        )
        self._triggers.append(t)
        self._save()
        return dict(t)

    def update(self, trigger_id: str, **changes: Any) -> Dict[str, Any]:
        t = self.find(trigger_id)
        if not t:
            raise KeyError(trigger_id)
        if changes.get("name"):
            t["name"] = str(changes["name"]).strip()[:60]
        if changes.get("description") is not None:
            t["description"] = str(changes["description"]).strip()[:200]
        if changes.get("condition") is not None:
            t["condition"] = self._clean_condition(changes["condition"])
        if changes.get("action") is not None:
            t["action"] = self._clean_action(changes["action"])
        if changes.get("cooldown_seconds") is not None:
            t["cooldown_seconds"] = self._clean_cooldown(changes["cooldown_seconds"])
        if changes.get("enabled") is not None:
            t["enabled"] = bool(changes["enabled"])
        self._save()
        return dict(t)

    def delete(self, trigger_id: str) -> bool:
        t = self.find(trigger_id)
        if not t:
            return False
        self._triggers = [x for x in self._triggers if x["id"] != t["id"]]
        self._save()
        return True

    # ---- condition evaluation (pure, unit-testable) ------------------------

    @staticmethod
    def read_metrics() -> Dict[str, Any]:
        """Snapshots the machine metrics triggers can react to. Never raises."""
        metrics: Dict[str, Any] = {
            "battery_percent": None,
            "battery_plugged": None,
            "disk_free_percent": None,
            "ram_used_percent": None,
        }
        try:
            import psutil

            bat = psutil.sensors_battery()
            if bat is not None:
                metrics["battery_percent"] = round(float(bat.percent), 1)
                metrics["battery_plugged"] = bool(bat.power_plugged)
            usage = psutil.disk_usage(str(find_project_root().anchor or "/"))
            if usage.total:
                metrics["disk_free_percent"] = round(usage.free / usage.total * 100, 1)
            vm = psutil.virtual_memory()
            if vm.total:
                metrics["ram_used_percent"] = round(vm.used / vm.total * 100, 1)
        except Exception as e:  # pragma: no cover - defensive
            logger.debug(f"Trigger metrics read failed: {e}")
        return metrics

    @staticmethod
    def evaluate(condition: Dict[str, Any], metrics: Dict[str, Any]) -> Tuple[bool, str]:
        """Returns ``(should_fire, reason)`` for a condition against a metrics snapshot."""
        ctype = condition.get("type")
        pct = condition.get("percent", 0)
        if ctype == "battery_below":
            bp = metrics.get("battery_percent")
            if bp is None:
                return False, "no battery detected"
            if condition.get("only_unplugged") and metrics.get("battery_plugged"):
                return False, f"battery {bp:g}% (plugged in)"
            if bp <= pct:
                return True, f"battery {bp:g}% ≤ {pct}%"
            return False, f"battery {bp:g}%"
        if ctype == "battery_above":
            bp = metrics.get("battery_percent")
            if bp is None:
                return False, "no battery detected"
            if bp >= pct:
                return True, f"battery {bp:g}% ≥ {pct}%"
            return False, f"battery {bp:g}%"
        if ctype == "disk_free_below":
            dp = metrics.get("disk_free_percent")
            if dp is None:
                return False, "no disk metric"
            if dp <= pct:
                return True, f"disk free {dp:g}% ≤ {pct}%"
            return False, f"disk free {dp:g}%"
        if ctype == "ram_usage_above":
            rp = metrics.get("ram_used_percent")
            if rp is None:
                return False, "no RAM metric"
            if rp >= pct:
                return True, f"RAM {rp:g}% ≥ {pct}%"
            return False, f"RAM {rp:g}%"
        return False, f"unknown condition '{ctype}'"

    # ---- firing ------------------------------------------------------------

    async def _fire_action(self, trigger: Dict[str, Any], action: Dict[str, Any]) -> Dict[str, Any]:
        atype = action.get("type")
        try:
            if atype == "notify":
                from edith.life.notify import notify

                await notify(
                    "system",
                    action["title"],
                    action.get("body") or None,
                    {"trigger_id": trigger["id"]},
                    level="warn",
                )
                return {"status": "completed", "summary": "notification sent"}
            if atype == "run_routine":
                from edith.automation.routines import routine_manager

                res = await routine_manager.run(action["name"], trigger="trigger")
                return {"status": res.get("status", "error"), "summary": res.get("message", "")}
            if atype == "run_mode":
                from edith.automation.modes import mode_manager

                res = await mode_manager.run(action["id"])
                return {"status": res.get("status", "error"), "summary": res.get("message", "")}
            if atype == "command":
                from edith.automation.modes import run_text_command

                reply = await run_text_command(action["text"])
                return {"status": "completed", "summary": reply}
        except Exception as e:
            return {"status": "error", "summary": str(e)}
        return {"status": "error", "summary": f"unknown action '{atype}'"}

    def _in_cooldown(self, trigger: Dict[str, Any], now: datetime) -> bool:
        last = trigger.get("last_fired")
        if not last:
            return False
        try:
            last_dt = datetime.fromisoformat(last)
        except Exception:
            return False
        return (now - last_dt).total_seconds() < trigger.get("cooldown_seconds", DEFAULT_COOLDOWN_SECONDS)

    async def _tick(self, metrics: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        """Evaluates every enabled trigger and fires the ones whose condition is met."""
        if metrics is None:
            metrics = self.read_metrics()
        now = utc_now_naive()
        fired: List[Dict[str, Any]] = []
        for t in self._triggers:
            if not t.get("enabled") or self._in_cooldown(t, now):
                continue
            met, reason = self.evaluate(t["condition"], metrics)
            if not met:
                continue
            result = await self._fire_action(t, t["action"])
            t["last_fired"] = _now_iso()
            t["last_result"] = result.get("status")
            t["fire_count"] = int(t.get("fire_count", 0)) + 1
            fired.append({"id": t["id"], "name": t["name"], "reason": reason, "result": result})
            try:
                from edith.core.trace_hub import trace_hub

                await trace_hub.emit(
                    title=f"Trigger fired: {t['name']}",
                    stage="tool",
                    status="completed" if result.get("status") != "error" else "error",
                    detail=f"{reason} → {result.get('summary', '')}"[:200],
                )
            except Exception:
                pass
        if fired:
            self._save()
        return fired

    async def test_fire(self, key: str) -> Dict[str, Any]:
        """Fires a trigger's action immediately (ignores cooldown) for the 'Test' button."""
        t = self.find(key)
        if not t:
            return {"status": "error", "message": "I couldn't find that trigger."}
        met, reason = self.evaluate(t["condition"], self.read_metrics())
        result = await self._fire_action(t, t["action"])
        return {
            "status": result.get("status"),
            "message": result.get("summary", ""),
            "trigger": t["name"],
            "condition_now": reason,
            "condition_met": met,
        }

    # ---- polling loop ------------------------------------------------------

    def start(self, interval: int = DEFAULT_POLL_INTERVAL) -> None:
        if self._task is not None and not self._task.done():
            return
        self._interval = max(5, int(interval))
        self._task = asyncio.create_task(self._loop())
        logger.info(f"Smart Triggers engine started (polling every {self._interval}s).")

    async def _loop(self) -> None:  # pragma: no cover - timing dependent
        while True:
            try:
                await asyncio.sleep(self._interval)
                await self._tick()
            except asyncio.CancelledError:
                raise
            except Exception as e:
                logger.warning(f"Trigger tick failed: {e}")

    def stop(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
        self._task = None


# Global singleton
trigger_manager = TriggerManager()