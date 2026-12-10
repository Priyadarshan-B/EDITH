"""
Routines: named, multi-step automations for EDITH.

A routine is a list of plain-English commands ("open vscode", "set volume to 30",
"open github.com", "wait 2 seconds"). Each step goes through the same intent parser and
the same security tiers as a chat message, so a routine can never do more than the user
could do by typing the steps one by one. Destructive steps still require confirmation.

Routines can optionally run on a daily schedule ("09:00", chosen weekdays).
Stored in data/routines.json.
"""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from loguru import logger

from edith.config import find_project_root

ROUTINES_FILE = find_project_root() / "data" / "routines.json"
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MAX_STEPS = 25

DEFAULT_ROUTINES: List[Dict[str, Any]] = [
    {
        "name": "Work mode",
        "description": "Get ready to code: editor, GitHub, comfortable volume and today's tasks.",
        "steps": ["open vscode", "open github.com", "set volume to 30", "show my tasks"],
    },
    {
        "name": "Focus mode",
        "description": "Silence the PC and show what matters.",
        "steps": ["mute", "show my tasks"],
    },
    {
        "name": "Status check",
        "description": "Quick health report of this PC and the current project.",
        "steps": ["pc status", "git status"],
    },
    {
        "name": "Break time",
        "description": "Pause the music and lock the PC.",
        "steps": ["pause music", "lock my pc"],
    },
]

_WAIT_RE = re.compile(r"^(?:wait|pause for|sleep)\s+(\d{1,3})\s*(?:s|sec|secs|second|seconds)?$", re.I)


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


class RoutineManager:
    def __init__(self) -> None:
        self._routines: List[Dict[str, Any]] = []
        self._running: set[str] = set()
        self._load()

    # ---- persistence -------------------------------------------------------

    def _load(self) -> None:
        try:
            self._routines = json.loads(ROUTINES_FILE.read_text(encoding="utf-8"))
            if not isinstance(self._routines, list):
                raise ValueError("routines file is not a list")
        except FileNotFoundError:
            self._routines = [self._new(**r) for r in DEFAULT_ROUTINES]
            self._save()
        except Exception as e:
            logger.error(f"Could not read routines ({e}); starting with defaults")
            self._routines = [self._new(**r) for r in DEFAULT_ROUTINES]

    def _save(self) -> None:
        try:
            ROUTINES_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = ROUTINES_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._routines, indent=2), encoding="utf-8")
            tmp.replace(ROUTINES_FILE)
        except Exception as e:
            logger.error(f"Could not save routines: {e}")

    @staticmethod
    def _clean_steps(steps: List[str]) -> List[str]:
        cleaned = [str(s).strip() for s in steps if str(s).strip()]
        if not cleaned:
            raise ValueError("a routine needs at least one step")
        if len(cleaned) > MAX_STEPS:
            raise ValueError(f"a routine can have at most {MAX_STEPS} steps")
        for s in cleaned:
            if re.match(r"^(run|start)\s+routine\b", s, re.I):
                raise ValueError("a routine cannot start another routine")
        return cleaned

    @staticmethod
    def _clean_schedule(time_str: Optional[str], days: Optional[List[str]]) -> tuple[Optional[str], List[str]]:
        if not time_str:
            return None, []
        m = re.match(r"^([01]?\d|2[0-3]):([0-5]\d)$", time_str.strip())
        if not m:
            raise ValueError("schedule time must look like 09:30 (24-hour)")
        norm_days = [d.lower()[:3] for d in (days or WEEKDAYS)]
        bad = [d for d in norm_days if d not in WEEKDAYS]
        if bad:
            raise ValueError(f"unknown weekday(s): {', '.join(bad)}")
        return f"{int(m.group(1)):02d}:{m.group(2)}", norm_days

    def _new(self, name: str, steps: List[str], description: str = "",
             schedule_time: Optional[str] = None, schedule_days: Optional[List[str]] = None) -> Dict[str, Any]:
        t, d = self._clean_schedule(schedule_time, schedule_days)
        return {
            "id": uuid.uuid4().hex[:10],
            "name": name.strip()[:60] or "Untitled routine",
            "description": (description or "").strip()[:200],
            "steps": self._clean_steps(steps),
            "schedule_time": t,
            "schedule_days": d,
            "enabled": True,
            "created_at": _now_iso(),
            "last_run": None,
            "last_status": None,
        }

    # ---- CRUD --------------------------------------------------------------

    def list(self) -> List[Dict[str, Any]]:
        return [dict(r, running=r["id"] in self._running) for r in self._routines]

    def find(self, key: str) -> Optional[Dict[str, Any]]:
        k = (key or "").strip().lower()
        if not k:
            return None
        for r in self._routines:
            if r["id"] == key or r["name"].lower() == k:
                return r
        # forgiving match: "work" -> "Work mode"
        for r in self._routines:
            if k in r["name"].lower() or r["name"].lower().replace(" mode", "") == k:
                return r
        return None

    def create(self, name: str, steps: List[str], description: str = "",
               schedule_time: Optional[str] = None, schedule_days: Optional[List[str]] = None) -> Dict[str, Any]:
        if self.find(name) and self.find(name)["name"].lower() == name.strip().lower():
            raise ValueError(f"a routine called '{name}' already exists")
        r = self._new(name, steps, description, schedule_time, schedule_days)
        self._routines.append(r)
        self._save()
        self.sync_schedules()
        return r

    def update(self, routine_id: str, **changes: Any) -> Dict[str, Any]:
        r = self.find(routine_id)
        if not r:
            raise KeyError(routine_id)
        if "steps" in changes and changes["steps"] is not None:
            r["steps"] = self._clean_steps(changes["steps"])
        if "name" in changes and changes["name"]:
            r["name"] = str(changes["name"]).strip()[:60]
        if "description" in changes and changes["description"] is not None:
            r["description"] = str(changes["description"]).strip()[:200]
        if "enabled" in changes and changes["enabled"] is not None:
            r["enabled"] = bool(changes["enabled"])
        if "schedule_time" in changes:
            t, d = self._clean_schedule(changes.get("schedule_time"), changes.get("schedule_days") or r.get("schedule_days"))
            r["schedule_time"], r["schedule_days"] = t, d
        self._save()
        self.sync_schedules()
        return r

    def delete(self, routine_id: str) -> bool:
        r = self.find(routine_id)
        if not r:
            return False
        self._routines = [x for x in self._routines if x["id"] != r["id"]]
        self._save()
        self.sync_schedules()
        return True

    # ---- execution ---------------------------------------------------------

    async def run(self, key: str, trigger: str = "manual") -> Dict[str, Any]:
        from edith.core.orchestrator import orchestrator
        from edith.core.trace_hub import trace_hub

        r = self.find(key)
        if not r:
            return {"status": "error", "message": f"I couldn't find a routine called '{key}'."}
        if r["id"] in self._running:
            return {"status": "error", "message": f"'{r['name']}' is already running."}

        self._running.add(r["id"])
        results: List[Dict[str, Any]] = []
        await trace_hub.emit(title=f"Routine started: {r['name']}", stage="tool", status="active",
                             detail=f"{len(r['steps'])} steps · {trigger}")
        try:
            for i, step in enumerate(r["steps"], 1):
                wait = _WAIT_RE.match(step)
                if wait:
                    secs = min(120, int(wait.group(1)))
                    await asyncio.sleep(secs)
                    results.append({"step": step, "status": "completed", "summary": f"waited {secs}s"})
                    continue

                intent = orchestrator.detect_tool_intent(step)
                if not intent:
                    results.append({"step": step, "status": "skipped", "summary": "I didn't understand this step"})
                    continue
                tool_name, params = intent
                if tool_name == "run_routine":
                    results.append({"step": step, "status": "skipped", "summary": "routines can't start routines"})
                    continue
                try:
                    res = await orchestrator.execute_or_request_authorization(tool_name, params)
                except Exception as e:
                    res = {"status": "error", "message": str(e)}
                status = res.get("status", "error")
                summary = res.get("summary") or res.get("message") or res.get("prompt") or status
                results.append({"step": step, "tool": tool_name, "status": status, "summary": str(summary)[:300]})
                await trace_hub.emit(title=f"{r['name']} · step {i}: {step}", stage="tool",
                                     status="completed" if status == "completed" else "error",
                                     detail=str(summary)[:120])
                await asyncio.sleep(0.4)  # let apps open before the next step
        finally:
            self._running.discard(r["id"])

        ok = sum(1 for x in results if x["status"] == "completed")
        overall = "completed" if ok == len(results) else ("partial" if ok else "failed")
        r["last_run"] = _now_iso()
        r["last_status"] = overall
        self._save()
        await trace_hub.emit(title=f"Routine finished: {r['name']}", stage="tool",
                             status="completed" if overall != "failed" else "error",
                             detail=f"{ok}/{len(results)} steps done")
        return {"status": overall, "routine": r["name"], "results": results,
                "message": f"{r['name']}: {ok} of {len(results)} steps done."}

    # ---- schedules ---------------------------------------------------------

    def sync_schedules(self) -> None:
        """(Re)registers daily cron jobs with the shared APScheduler."""
        try:
            from apscheduler.triggers.cron import CronTrigger
            from edith.productivity.scheduler import edith_scheduler

            sched = edith_scheduler.scheduler
            for job in list(sched.get_jobs()):
                if job.id.startswith("routine:"):
                    job.remove()
            for r in self._routines:
                if not (r.get("enabled") and r.get("schedule_time")):
                    continue
                hh, mm = r["schedule_time"].split(":")
                sched.add_job(
                    self.run,
                    CronTrigger(day_of_week=",".join(r.get("schedule_days") or WEEKDAYS), hour=int(hh), minute=int(mm)),
                    args=[r["id"], "schedule"],
                    id=f"routine:{r['id']}",
                    replace_existing=True,
                    misfire_grace_time=300,
                )
                logger.info(f"Routine '{r['name']}' scheduled at {r['schedule_time']} on {','.join(r['schedule_days'])}")
        except Exception as e:
            logger.warning(f"Could not sync routine schedules: {e}")


routine_manager = RoutineManager()
