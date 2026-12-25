"""
System Control automation for EDITH (Windows).

One tool, many quick everyday actions that are safe and reversible:
  - set / change / read the master volume (exact %, via pycaw; key-press fallback)
  - lock the workstation
  - take a screenshot (saved to data/screenshots)
  - open a website, or search the web in the default browser
  - read or set the clipboard
  - live PC status (CPU, RAM, disk, battery, uptime) answered with real numbers
"""

from __future__ import annotations

import asyncio
import ctypes
import re
import subprocess
import sys
import time
import urllib.parse
import webbrowser
from datetime import datetime, timedelta
from typing import Any, Dict, Optional, Type

import psutil
from loguru import logger
from pydantic import BaseModel, Field

from edith.config import find_project_root
from edith.security.permissions import ActionRiskTier
from edith.tools.base import BaseTool, ToolExecutionResult

SCREENSHOT_DIR = find_project_root() / "data" / "screenshots"

ACTIONS = (
    "volume_set", "volume_up", "volume_down", "volume_mute", "volume_unmute", "volume_get",
    "lock", "screenshot", "open_url", "web_search", "clipboard_get", "clipboard_set", "status",
)


class SystemControlParams(BaseModel):
    action: str = Field(description=f"One of: {', '.join(ACTIONS)}")
    level: Optional[int] = Field(None, description="Volume level 0-100 for volume_set, or step for up/down.")
    url: Optional[str] = Field(None, description="Website for open_url (e.g. youtube.com).")
    query: Optional[str] = Field(None, description="Search text for web_search.")
    text: Optional[str] = Field(None, description="Text for clipboard_set.")


def _endpoint_volume():
    from pycaw.pycaw import AudioUtilities  # imported lazily: Windows only

    return AudioUtilities.GetSpeakers().EndpointVolume


def _normalize_url(raw: str) -> str:
    raw = raw.strip().strip("'\"")
    if not re.match(r"^[a-z]+://", raw, re.I):
        raw = "https://" + raw
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"'{raw}' is not a valid web address")
    return raw


def _fmt_uptime() -> str:
    secs = int(time.time() - psutil.boot_time())
    d = timedelta(seconds=secs)
    hours, rem = divmod(d.seconds, 3600)
    return f"{d.days}d {hours}h {rem // 60}m" if d.days else f"{hours}h {rem // 60}m"


class SystemControlTool(BaseTool):
    name = "system_control"
    description = (
        "Everyday PC control: set/raise/lower/mute volume, lock the PC, take a screenshot, open a website, "
        "search the web in the browser, read or set the clipboard, and report live CPU/RAM/disk/battery status."
    )
    risk_tier = ActionRiskTier.LOW_RISK_REVERSIBLE
    parameters_schema: Type[BaseModel] = SystemControlParams

    async def execute(
        self,
        action: str,
        level: Optional[int] = None,
        url: Optional[str] = None,
        query: Optional[str] = None,
        text: Optional[str] = None,
    ) -> ToolExecutionResult:
        act = (action or "").strip().lower()
        if act not in ACTIONS:
            return ToolExecutionResult(success=False, message=f"I don't know the action '{action}' yet.")
        try:
            data, message = await asyncio.get_running_loop().run_in_executor(
                None, self._run_sync, act, level, url, query, text
            )
            return ToolExecutionResult(success=True, data=data, message=message, verified=True)
        except Exception as e:
            logger.warning(f"system_control {act} failed: {e}")
            return ToolExecutionResult(success=False, data={"action": act}, message=f"I couldn't do that: {e}")

    # Runs in a worker thread (COM / blocking calls).
    def _run_sync(self, act, level, url, query, text):
        if act.startswith("volume"):
            return self._volume(act, level)
        if act == "lock":
            if sys.platform == "win32":
                if not ctypes.windll.user32.LockWorkStation():
                    raise RuntimeError("Windows refused to lock the workstation")
            elif sys.platform == "darwin":
                subprocess.run(["pmset", "displaysleepnow"], check=True)
            else:
                res = subprocess.run(["loginctl", "lock-session"], capture_output=True)
                if res.returncode != 0:
                    subprocess.run(["xdg-screensaver", "lock"], check=True)
            return {"locked": True}, "locking your computer now"
        if act == "screenshot":
            from PIL import ImageGrab

            SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
            path = SCREENSHOT_DIR / f"screenshot-{datetime.now():%Y%m%d-%H%M%S}.png"
            ImageGrab.grab(all_screens=True).save(path)
            return {"path": str(path)}, f"screenshot saved to {path}"
        if act == "open_url":
            if not url:
                raise ValueError("no website given")
            target = _normalize_url(url)
            webbrowser.open(target, new=2)
            return {"url": target}, f"opening {urllib.parse.urlparse(target).netloc}"
        if act == "web_search":
            if not query:
                raise ValueError("nothing to search for")
            target = "https://www.google.com/search?q=" + urllib.parse.quote_plus(query)
            webbrowser.open(target, new=2)
            return {"url": target, "query": query}, f"searching the web for \"{query}\""
        if act == "clipboard_get":
            import pyperclip

            content = pyperclip.paste() or ""
            preview = content if len(content) <= 400 else content[:400] + "…"
            return {"text": content[:4000]}, (f"your clipboard says: {preview}" if content else "your clipboard is empty")
        if act == "clipboard_set":
            import pyperclip

            pyperclip.copy(text or "")
            return {"length": len(text or "")}, "copied that to your clipboard"
        if act == "status":
            return self._status()
        raise ValueError(act)

    def _volume(self, act: str, level: Optional[int]):
        if sys.platform == "darwin":
            return self._volume_macos(act, level)
        if sys.platform != "win32":
            return self._volume_linux(act, level)
        try:
            ep = _endpoint_volume()
        except Exception as e:  # pycaw missing / no audio device: fall back to media keys
            import pyautogui

            key = {"volume_up": "volumeup", "volume_down": "volumedown"}.get(act, "volumemute")
            for _ in range(5 if act in ("volume_up", "volume_down") else 1):
                pyautogui.press(key)
            logger.debug(f"pycaw unavailable ({e}); used media keys")
            return {"approximate": True}, "adjusted the volume"

        current = round(ep.GetMasterVolumeLevelScalar() * 100)
        if act == "volume_get":
            muted = bool(ep.GetMute())
            return {"level": current, "muted": muted}, f"volume is at {current}%" + (" (muted)" if muted else "")
        if act == "volume_mute":
            ep.SetMute(1, None)
            return {"muted": True}, "muted"
        if act == "volume_unmute":
            ep.SetMute(0, None)
            return {"muted": False, "level": current}, f"unmuted, volume at {current}%"
        if act == "volume_set":
            target = max(0, min(100, int(level if level is not None else current)))
        else:
            step = max(1, min(100, int(level or 10)))
            target = max(0, min(100, current + (step if act == "volume_up" else -step)))
        ep.SetMute(0, None)
        ep.SetMasterVolumeLevelScalar(target / 100.0, None)
        return {"level": target, "previous": current}, f"volume set to {target}%"

    def _volume_macos(self, act: str, level: Optional[int]):
        out = subprocess.check_output(["osascript", "-e", "get volume settings"], text=True).strip()
        cur_m = re.search(r"output volume:(\d+)", out)
        mute_m = re.search(r"output muted:(true|false)", out)
        current = int(cur_m.group(1)) if cur_m else 50
        muted = (mute_m.group(1) == "true") if mute_m else False
        if act == "volume_get":
            return {"level": current, "muted": muted}, f"volume is at {current}%" + (" (muted)" if muted else "")
        if act == "volume_mute":
            subprocess.run(["osascript", "-e", "set volume output muted true"], check=True)
            return {"muted": True}, "muted"
        if act == "volume_unmute":
            subprocess.run(["osascript", "-e", "set volume output muted false"], check=True)
            return {"muted": False, "level": current}, f"unmuted, volume at {current}%"
        target = (
            max(0, min(100, int(level if level is not None else current)))
            if act == "volume_set"
            else max(0, min(100, current + (int(level or 10) if act == "volume_up" else -int(level or 10))))
        )
        subprocess.run(["osascript", "-e", f"set volume output muted false output volume {target}"], check=True)
        return {"level": target, "previous": current}, f"volume set to {target}%"

    def _volume_linux(self, act: str, level: Optional[int]):
        if act == "volume_mute":
            subprocess.run(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "1"], check=True)
            return {"muted": True}, "muted"
        if act == "volume_unmute":
            subprocess.run(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "0"], check=True)
            return {"muted": False}, "unmuted"
        if act == "volume_set":
            target = max(0, min(100, int(level if level is not None else 50)))
            subprocess.run(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "0"], check=False)
            subprocess.run(["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{target}%"], check=True)
            return {"level": target}, f"volume set to {target}%"
        if act in ("volume_up", "volume_down"):
            step = max(1, min(100, int(level or 10)))
            sign = "+" if act == "volume_up" else "-"
            subprocess.run(["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{sign}{step}%"], check=True)
            return {"step": step}, "adjusted the volume"
        out = subprocess.check_output(["pactl", "get-sink-volume", "@DEFAULT_SINK@"], text=True)
        m = re.search(r"(\d+)%", out)
        current = int(m.group(1)) if m else 50
        return {"level": current}, f"volume is at {current}%"

    def _status(self):
        cpu = psutil.cpu_percent(interval=0.4)
        mem = psutil.virtual_memory()
        disk = psutil.disk_usage(str(find_project_root().anchor or ("C:\\" if sys.platform == "win32" else "/")))
        data: Dict[str, Any] = {
            "cpu_percent": cpu,
            "ram_percent": mem.percent,
            "ram_used_gb": round(mem.used / 1024**3, 1),
            "ram_total_gb": round(mem.total / 1024**3, 1),
            "disk_free_gb": round(disk.free / 1024**3, 1),
            "uptime": _fmt_uptime(),
        }
        parts = [
            f"CPU {cpu:.0f}%",
            f"RAM {data['ram_used_gb']} of {data['ram_total_gb']} GB ({mem.percent:.0f}%)",
            f"{data['disk_free_gb']} GB disk free",
            f"up {data['uptime']}",
        ]
        batt = psutil.sensors_battery()
        if batt is not None:
            data["battery_percent"] = batt.percent
            data["plugged_in"] = batt.power_plugged
            parts.append(f"battery {batt.percent:.0f}%" + (" charging" if batt.power_plugged else ""))
        top = sorted(
            (p for p in psutil.process_iter(["name", "memory_info"]) if p.info.get("memory_info")),
            key=lambda p: p.info["memory_info"].rss,
            reverse=True,
        )[:3]
        data["top_memory_apps"] = [
            {"name": p.info["name"], "mb": round(p.info["memory_info"].rss / 1024**2)} for p in top
        ]
        msg = "here's your PC right now: " + ", ".join(parts)
        if data["top_memory_apps"]:
            msg += ". Biggest memory users: " + ", ".join(
                f"{a['name']} ({a['mb']} MB)" for a in data["top_memory_apps"]
            )
        return data, msg

    async def verify(self, result: ToolExecutionResult, **kwargs) -> bool:
        return result.success
