"""
One-tap Modes: editable YAML presets (data/modes.yaml) made of structured steps.

Example:
  - id: coding
    name: Coding
    trigger_phrases: [coding mode, start coding]
    steps:
      - {action: open_app, app: vscode, path: "E:/Projects/my-app"}
      - {action: volume, level: 25}
      - {action: focus, minutes: 25, label: Coding}

Supported actions: open_app, open_url, open_folder, volume, mute, unmute, media, focus, focus_stop,
sentry_start, sentry_stop, lock, screenshot, screen_ocr, notify, wait, command, routine.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

import yaml
from loguru import logger

from edith.config import find_project_root

MODES_FILE = find_project_root() / "data" / "modes.yaml"

ACTIONS = {
    "open_app": "Open an app (vscode, notepad, explorer, chrome, spotify, terminal…), optional folder/file path",
    "open_url": "Open a website",
    "open_folder": "Open a folder in File Explorer",
    "volume": "Set volume to a level (0-100)",
    "mute": "Mute audio",
    "unmute": "Unmute audio",
    "media": "Media key: play_pause, next, previous",
    "focus": "Start a focus timer (minutes, label)",
    "focus_stop": "Stop the focus timer",
    "sentry_start": "Start camera motion monitoring",
    "sentry_stop": "Stop camera monitoring",
    "lock": "Lock the PC (put it last)",
    "screenshot": "Take a screenshot",
    "screen_ocr": "Read the screen and send the text to the phone",
    "notify": "Send a notification to phone + desktop (title, body)",
    "wait": "Wait N seconds",
    "command": "Any EDITH command in plain words (e.g. 'show my tasks')",
    "routine": "Run a saved routine by name",
}

DEFAULT_MODES: List[Dict[str, Any]] = [
    {
        "id": "coding", "name": "Coding", "icon": "code",
        "description": "VS Code with the project, volume 25%, 25-minute focus timer.",
        "trigger_phrases": ["coding mode", "start coding", "let's code"],
        "steps": [
            {"action": "open_app", "app": "vscode", "path": str(find_project_root())},
            {"action": "volume", "level": 25},
            {"action": "focus", "minutes": 25, "label": "Coding"},
        ],
    },
    {
        "id": "away", "name": "Away", "icon": "shield",
        "description": "Mute, start camera monitoring, then lock the PC.",
        "trigger_phrases": ["away mode", "i'm leaving", "guard my laptop"],
        "steps": [
            {"action": "mute"},
            {"action": "sentry_start"},
            {"action": "notify", "title": "Away mode on", "body": "Audio muted, sentry watching, PC locked."},
            {"action": "lock"},
        ],
    },
    {
        "id": "back", "name": "I'm back", "icon": "home",
        "description": "Stop camera monitoring and unmute.",
        "trigger_phrases": ["i'm back", "back mode", "stop away mode"],
        "steps": [{"action": "sentry_stop"}, {"action": "unmute"}, {"action": "command", "text": "show my reminders"}],
    },
]

_APP_ALIASES = {
    "vscode": "code", "vs code": "code", "visual studio code": "code", "code": "code", "notepad": "notepad",
    "explorer": "explorer", "file explorer": "explorer", "chrome": "chrome", "edge": "msedge", "firefox": "firefox",
    "terminal": "wt", "cmd": "cmd", "powershell": "powershell", "spotify": "spotify", "calculator": "calc",
}


class ModeError(ValueError):
    pass


def _slug(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s or uuid.uuid4().hex[:8]


def validate_mode(m: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(m, dict):
        raise ModeError("each mode must be a mapping")
    name = str(m.get("name") or "").strip()
    if not name:
        raise ModeError("every mode needs a name")
    steps = m.get("steps") or []
    if not isinstance(steps, list) or not steps:
        raise ModeError(f"mode '{name}' needs at least one step")
    if len(steps) > 30:
        raise ModeError(f"mode '{name}' has too many steps (max 30)")
    clean_steps = []
    for i, st in enumerate(steps, 1):
        if isinstance(st, str):
            st = {"action": "command", "text": st}
        if not isinstance(st, dict) or st.get("action") not in ACTIONS:
            raise ModeError(f"mode '{name}', step {i}: unknown action '{(st or {}).get('action') if isinstance(st, dict) else st}'. "
                            f"Use one of: {', '.join(ACTIONS)}")
        a = st["action"]
        if a == "volume" and not (0 <= int(st.get("level", -1)) <= 100):
            raise ModeError(f"mode '{name}', step {i}: volume level must be 0-100")
        if a == "focus" and not (1 <= int(st.get("minutes", 25)) <= 240):
            raise ModeError(f"mode '{name}', step {i}: focus minutes must be 1-240")
        if a in ("open_url",) and not st.get("url"):
            raise ModeError(f"mode '{name}', step {i}: open_url needs a url")
        if a == "open_app" and not st.get("app"):
            raise ModeError(f"mode '{name}', step {i}: open_app needs an app")
        if a == "command" and not st.get("text"):
            raise ModeError(f"mode '{name}', step {i}: command needs text")
        if a == "wait" and not (0 < float(st.get("seconds", 0)) <= 600):
            raise ModeError(f"mode '{name}', step {i}: wait seconds must be 1-600")
        clean_steps.append(st)
    phrases = [str(p).strip().lower() for p in (m.get("trigger_phrases") or []) if str(p).strip()]
    return {"id": str(m.get("id") or _slug(name)), "name": name[:40], "icon": str(m.get("icon") or "zap"),
            "description": str(m.get("description") or "")[:200], "trigger_phrases": phrases[:8], "steps": clean_steps}


class ModeManager:
    def __init__(self) -> None:
        self._modes: List[Dict[str, Any]] = []
        self.last_run: Dict[str, Dict[str, Any]] = {}
        self.load()

    def load(self) -> None:
        try:
            raw = yaml.safe_load(MODES_FILE.read_text(encoding="utf-8")) or {}
            items = raw.get("modes", raw) if isinstance(raw, dict) else raw
            self._modes = [validate_mode(m) for m in items]
        except FileNotFoundError:
            self._modes = [validate_mode(m) for m in DEFAULT_MODES]
            self.save()
        except Exception as e:
            logger.error(f"modes.yaml is invalid ({e}); using defaults until it's fixed.")
            self._modes = [validate_mode(m) for m in DEFAULT_MODES]

    def save(self) -> None:
        MODES_FILE.parent.mkdir(parents=True, exist_ok=True)
        header = ("# EDITH one-tap modes. Edit freely; the app reloads this file.\n"
                  f"# Actions: {', '.join(ACTIONS)}\n")
        MODES_FILE.write_text(header + yaml.safe_dump({"modes": self._modes}, sort_keys=False, allow_unicode=True),
                              encoding="utf-8")

    def list(self) -> List[Dict[str, Any]]:
        return [dict(m, last_run=self.last_run.get(m["id"])) for m in self._modes]

    def raw(self) -> str:
        return MODES_FILE.read_text(encoding="utf-8") if MODES_FILE.exists() else ""

    def set_raw(self, text: str) -> List[Dict[str, Any]]:
        try:
            data = yaml.safe_load(text) or {}
        except yaml.YAMLError as e:
            raise ModeError(f"YAML error: {e}")
        items = data.get("modes", data) if isinstance(data, dict) else data
        if not isinstance(items, list):
            raise ModeError("the file must contain a list called 'modes'")
        modes = [validate_mode(m) for m in items]
        ids = [m["id"] for m in modes]
        if len(ids) != len(set(ids)):
            raise ModeError("two modes share the same id")
        self._modes = modes
        self.save()
        return self.list()

    def find(self, key: str) -> Optional[Dict[str, Any]]:
        k = (key or "").strip().lower()
        for m in self._modes:
            if m["id"] == k or m["name"].lower() == k or m["name"].lower() + " mode" == k:
                return m
        return None

    def match_phrase(self, text: str) -> Optional[Dict[str, Any]]:
        t = re.sub(r"[^a-z' ]", "", (text or "").lower()).strip()
        t = re.sub(r"^(hey |hi |ok )?(edith|bulbasaur)\s*", "", t)
        t = re.sub(r"^(please |activate |start |turn on |enable |switch to |run |go )", "", t).strip()
        for m in self._modes:
            names = [m["name"].lower() + " mode", m["name"].lower()] + m["trigger_phrases"]
            if t in names or (t.endswith(" mode") and t[:-5] == m["name"].lower()):
                return m
        return None

    def upsert(self, mode: Dict[str, Any]) -> Dict[str, Any]:
        m = validate_mode(mode)
        for i, old in enumerate(self._modes):
            if old["id"] == m["id"]:
                self._modes[i] = m
                break
        else:
            if any(x["name"].lower() == m["name"].lower() for x in self._modes):
                raise ModeError(f"a mode called '{m['name']}' already exists")
            self._modes.append(m)
        self.save()
        return m

    def delete(self, mode_id: str) -> bool:
        before = len(self._modes)
        self._modes = [m for m in self._modes if m["id"] != mode_id]
        if len(self._modes) != before:
            self.save()
            return True
        return False

    async def run(self, key: str, dry_run: bool = False) -> Dict[str, Any]:
        mode = self.find(key) or self.match_phrase(key)
        if not mode:
            return {"status": "error", "message": f"I couldn't find a mode called '{key}'."}
        from edith.core.trace_hub import trace_hub
        await trace_hub.emit(title=f"Mode: {mode['name']}", stage="tool", status="active",
                             detail=f"{len(mode['steps'])} steps" + (" (dry run)" if dry_run else ""))
        results = []
        # lock always runs last so the other steps can finish first
        steps = sorted(mode["steps"], key=lambda s: 1 if s["action"] == "lock" else 0)
        for st in steps:
            if dry_run:
                results.append({"action": st["action"], "status": "skipped", "summary": "dry run: " + describe_step(st)})
                continue
            try:
                summary = await run_step(st)
                results.append({"action": st["action"], "status": "completed", "summary": summary})
            except Exception as e:
                logger.warning(f"Mode '{mode['name']}' step {st['action']} failed: {e}")
                results.append({"action": st["action"], "status": "failed", "summary": str(e)})
        if dry_run:
            await trace_hub.emit(title=f"Mode {mode['name']}: dry run", stage="tool", status="success")
            return {"status": "completed", "mode": mode["name"], "results": results, "dry_run": True,
                    "message": f"Dry run of {mode['name']}: {len(results)} steps would run. Nothing was changed."}
        ok = sum(1 for r in results if r["status"] == "completed")
        status = "completed" if ok == len(results) else ("partial" if ok else "failed")
        self.last_run[mode["id"]] = {"at": datetime.now().isoformat(timespec="seconds"), "status": status}
        await trace_hub.emit(title=f"Mode {mode['name']}: {ok}/{len(results)} steps", stage="tool",
                             status="success" if status == "completed" else "warning")
        return {"status": status, "mode": mode["name"], "results": results,
                "message": f"{mode['name']} mode {'is on' if status == 'completed' else f'ran {ok} of {len(results)} steps'}."}


def describe_step(st: Dict[str, Any]) -> str:
    a = st["action"]
    return {
        "open_app": f"open {st.get('app')}" + (f" in {st.get('path')}" if st.get("path") else ""),
        "open_url": f"open {st.get('url')}", "open_folder": f"open folder {st.get('path')}",
        "volume": f"volume {st.get('level')}%", "media": f"media {st.get('key', 'play_pause')}",
        "focus": f"{st.get('minutes', 25)}-minute focus timer", "notify": f"notify '{st.get('title', '')}'",
        "wait": f"wait {st.get('seconds')} s", "command": f"'{st.get('text')}'", "routine": f"routine {st.get('name')}",
    }.get(a, a.replace("_", " "))


def _launch(cmd: List[str]) -> None:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen(cmd, creationflags=flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     stdin=subprocess.DEVNULL, close_fds=True)


def _resolve_exe(app: str) -> List[str]:
    key = _APP_ALIASES.get(app.lower().strip(), app.strip())
    exe = shutil.which(key) or shutil.which(key + ".cmd") or shutil.which(key + ".exe")
    if key == "code" and not exe:
        for cand in (Path(os.environ.get("LOCALAPPDATA", "")) / "Programs/Microsoft VS Code/bin/code.cmd",
                     Path(r"C:\Program Files\Microsoft VS Code\bin\code.cmd")):
            if cand.exists():
                exe = str(cand)
                break
    if exe:
        return [exe]
    return ["cmd", "/c", "start", "", key]


async def run_step(st: Dict[str, Any]) -> str:
    a = st["action"]
    loop = asyncio.get_running_loop()
    if a == "open_app":
        cmd = _resolve_exe(str(st["app"]))
        if st.get("path"):
            p = Path(os.path.expandvars(str(st["path"])))
            if not p.exists():
                raise FileNotFoundError(f"path not found: {p}")
            cmd = cmd + [str(p)]
        await loop.run_in_executor(None, _launch, cmd)
        return f"opened {st['app']}" + (f" with {Path(st['path']).name}" if st.get("path") else "")
    if a == "open_folder":
        p = Path(os.path.expandvars(str(st.get("path", ""))))
        if not p.exists():
            raise FileNotFoundError(f"folder not found: {p}")
        await loop.run_in_executor(None, os.startfile, str(p))
        return f"opened {p}"
    if a in ("open_url", "volume", "mute", "unmute", "lock", "screenshot"):
        from edith.tools.system_control import SystemControlTool
        tool = SystemControlTool()
        mapping = {"open_url": ("open_url", {"url": st.get("url")}), "volume": ("volume_set", {"level": int(st["level"])}),
                   "mute": ("volume_mute", {}), "unmute": ("volume_unmute", {}), "lock": ("lock", {}),
                   "screenshot": ("screenshot", {})}
        act, kw = mapping[a]
        res = await tool.execute(action=act, **kw)
        if not res.success:
            raise RuntimeError(res.message)
        return res.message
    if a == "media":
        from edith.tools.media import MediaVolumeControlTool
        key = {"play_pause": "play_pause", "pause": "play_pause", "play": "play_pause", "next": "next_track",
               "previous": "prev_track", "prev": "prev_track"}.get(str(st.get("key", "play_pause")), "play_pause")
        res = await MediaVolumeControlTool().execute(action=key)
        return res.message
    if a == "focus":
        from edith.desktop.focus import focus_timer
        f = await focus_timer.start(int(st.get("minutes", 25)), str(st.get("label", "Focus")))
        return f"{f['planned_minutes']}-minute focus timer started"
    if a == "focus_stop":
        from edith.desktop.focus import focus_timer
        f = await focus_timer.stop()
        return "focus timer stopped" if f else "no focus timer was running"
    if a == "sentry_start":
        from edith.desktop.sentry import sentry
        res = sentry.start()
        if res["status"] not in ("running",):
            raise RuntimeError(res["message"])
        return res["message"]
    if a == "sentry_stop":
        from edith.desktop.sentry import sentry
        return sentry.stop()["message"]
    if a == "screen_ocr":
        from edith.desktop.ocr import screen_to_text
        res = await screen_to_text(st.get("target", "screen"), True)
        if res.get("status") != "completed":
            raise RuntimeError(res.get("message", "OCR failed"))
        return f"read {res['line_count']} lines from the screen"
    if a == "notify":
        from edith.life.notify import notify
        await notify("system", str(st.get("title", "EDITH")), st.get("body"))
        return "notification sent"
    if a == "wait":
        await asyncio.sleep(float(st["seconds"]))
        return f"waited {st['seconds']} s"
    if a == "routine":
        from edith.automation.routines import routine_manager
        res = await routine_manager.run(str(st.get("name", "")), trigger="mode")
        if res.get("status") == "error":
            raise RuntimeError(res["message"])
        return res.get("message", "routine done")
    if a == "command":
        return await run_text_command(str(st["text"]))
    raise ModeError(f"unknown action {a}")


async def run_text_command(text: str) -> str:
    """Plain-words step: life tracker first, then the quick tool parser (same safety tiers as chat)."""
    from edith.life import assistant
    res = await assistant.handle(text, "mode")
    if res:
        return res["reply"]
    from edith.core.orchestrator import orchestrator
    intent = orchestrator.detect_tool_intent(text)
    if not intent:
        raise RuntimeError(f"I don't know how to do '{text}' as an automatic step")
    tool_name, args = intent
    out = await orchestrator.execute_or_request_authorization(tool_name, args)
    if out.get("status") not in ("completed", "success"):
        raise RuntimeError(out.get("message") or out.get("status"))
    return out.get("summary") or out.get("message") or "done"


mode_manager = ModeManager()
