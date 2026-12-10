"""
Feature switches: every optional EDITH feature can be turned on/off and configured
from the app. Stored in data/features.json (merged over the defaults below).
"""

from __future__ import annotations

import copy
import json
from typing import Any, Dict

from loguru import logger

from edith.config import find_project_root

FEATURES_FILE = find_project_root() / "data" / "features.json"

DEFAULTS: Dict[str, Dict[str, Any]] = {
    "life_tracker": {"enabled": True, "label": "Money, habits, journal & goals from chat",
                     "currency": "₹"},
    "notifications": {"enabled": True, "label": "Desktop toasts + phone alerts"},
    "screen_ocr": {"enabled": True, "label": "Read text from the PC screen", "send_to_phone": True},
    "sentry": {"enabled": True, "label": "Laptop sentry (camera motion alerts)", "camera_index": 0,
               "sensitivity": 0.6, "cooldown_seconds": 30, "save_snapshots": True,
               "keep_snapshots_days": 3, "send_snapshot_to_phone": False},
    "clipboard": {"enabled": False, "label": "Smart clipboard history (watches what you copy)",
                  "skip_secrets": True, "max_items": 200},
    "focus_tracking": {"enabled": False, "label": "App usage & focus analytics (active window titles stay local)",
                       "productive_apps": ["code", "pycharm", "idea", "studio", "terminal", "powershell", "cmd",
                                           "notion", "obsidian", "word", "excel", "acrobat"],
                       "distracting_apps": ["youtube", "instagram", "netflix", "twitter", "x.com", "reddit",
                                            "facebook", "whatsapp", "discord", "steam", "game"]},
    "voice_summary": {"enabled": True, "label": "Speak short summaries (say 'explain more' for detail)",
                      "max_spoken_words": 45},
    "status_cues": {"enabled": True, "label": "Show 'On it!', 'Searching…' while working"},
    "lan_token": {"enabled": False, "label": "Require a pairing token for devices on Wi-Fi", "token": ""},
    "backups": {"enabled": True, "label": "Daily database backup (keeps 7)", "keep": 7},
}


class FeatureStore:
    def __init__(self) -> None:
        self._data: Dict[str, Dict[str, Any]] = copy.deepcopy(DEFAULTS)
        self._load()

    def _load(self) -> None:
        try:
            saved = json.loads(FEATURES_FILE.read_text(encoding="utf-8"))
            for key, cfg in saved.items():
                if key in self._data and isinstance(cfg, dict):
                    self._data[key].update(cfg)
        except FileNotFoundError:
            pass
        except Exception as e:
            logger.warning(f"features.json unreadable, using defaults: {e}")

    def _save(self) -> None:
        try:
            FEATURES_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = FEATURES_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._data, indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(FEATURES_FILE)
        except Exception as e:
            logger.error(f"Could not save features: {e}")

    def enabled(self, key: str) -> bool:
        return bool(self._data.get(key, {}).get("enabled", False))

    def get(self, key: str) -> Dict[str, Any]:
        return dict(self._data.get(key, {}))

    def all(self) -> Dict[str, Dict[str, Any]]:
        out = copy.deepcopy(self._data)
        tok = out.get("lan_token", {})
        if tok.get("token"):
            tok["token_set"] = True
        return out

    def update(self, key: str, changes: Dict[str, Any]) -> Dict[str, Any]:
        if key not in self._data:
            raise KeyError(key)
        allowed = set(DEFAULTS[key].keys()) - {"label"}
        for k, v in changes.items():
            if k not in allowed:
                continue
            default = DEFAULTS[key][k]
            if isinstance(default, bool):
                if isinstance(v, str):
                    v = v.strip().lower() not in ("false", "0", "no", "off", "")
                else:
                    v = bool(v)
            elif isinstance(default, (int, float)) and not isinstance(default, bool):
                v = type(default)(v)
            elif isinstance(default, list):
                v = [str(x).strip().lower() for x in v if str(x).strip()]
            self._data[key][k] = v
        self._save()
        return self.get(key)


features = FeatureStore()
