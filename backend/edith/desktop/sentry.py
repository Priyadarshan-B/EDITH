"""
Laptop Sentry Mode: watches the webcam for motion while you're away and sends
real-time alerts to the phone.

Privacy:
- Only runs when you switch it on (or an "Away" mode starts it).
- Frames are analysed in memory; snapshots are saved only if "save_snapshots" is on,
  stay on this PC (data/sentry/) and are deleted after "keep_snapshots_days".
- A snapshot is only attached to phone alerts if "send_snapshot_to_phone" is on.
"""

from __future__ import annotations

import asyncio
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, Optional

import numpy as np
from loguru import logger

from edith.config import find_project_root

SENTRY_DIR = find_project_root() / "data" / "sentry"


class MotionDetector:
    """Frame differencing on a blurred, down-scaled grayscale image with a slow-adapting background."""

    def __init__(self, sensitivity: float = 0.6, warmup_frames: int = 8):
        self.sensitivity = min(max(sensitivity, 0.05), 1.0)
        self.background: Optional[np.ndarray] = None
        self.warmup = warmup_frames
        self.seen = 0

    @property
    def threshold(self) -> float:
        # fraction of changed pixels that counts as motion: 0.6 sensitivity -> ~1.6% of the image
        return 0.04 * (1.0 - self.sensitivity) + 0.0001

    def score(self, frame: np.ndarray) -> float:
        import cv2

        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
        gray = cv2.resize(gray, (320, int(320 * gray.shape[0] / max(1, gray.shape[1]))))
        gray = cv2.GaussianBlur(gray, (21, 21), 0).astype("float32")
        self.seen += 1
        if self.background is None:
            self.background = gray
            return 0.0
        diff = cv2.absdiff(gray, self.background)
        changed = float((diff > 25).mean())
        cv2.accumulateWeighted(gray, self.background, 0.05)
        return 0.0 if self.seen <= self.warmup else changed

    def is_motion(self, score: float) -> bool:
        return score >= self.threshold


class SentryService:
    def __init__(self) -> None:
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self.started_at: Optional[datetime] = None
        self.last_alert: Optional[datetime] = None
        self.alerts = 0
        self.last_error: Optional[str] = None
        self.last_score = 0.0
        self.frames = 0

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def status(self) -> Dict[str, Any]:
        from edith.core.features import features
        cfg = features.get("sentry")
        return {"running": self.running, "started_at": self.started_at.isoformat() if self.started_at else None,
                "alerts": self.alerts, "last_alert": self.last_alert.isoformat() if self.last_alert else None,
                "last_error": self.last_error, "frames": self.frames, "last_score": round(self.last_score, 4),
                "settings": {k: v for k, v in cfg.items() if k != "label"}}

    def start(self, source: Any = None, on_motion: Optional[Callable[[float, Optional[Path]], None]] = None) -> Dict[str, Any]:
        from edith.core.features import features
        if not features.enabled("sentry"):
            return {"status": "disabled", "message": "Sentry mode is turned off in settings."}
        if self.running:
            return {"status": "running", "message": "Sentry is already watching."}
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            self._loop = None
        cfg = features.get("sentry")
        cap = self._open(source if source is not None else int(cfg.get("camera_index", 0)))
        if cap is None:
            self.last_error = "No camera found. Plug in the webcam and try again."
            return {"status": "failed", "message": self.last_error}
        self._stop.clear()
        self.last_error = None
        self.started_at = datetime.now()
        self.alerts = 0
        self.frames = 0
        self._thread = threading.Thread(target=self._run, args=(cap, cfg, on_motion), daemon=True, name="edith-sentry")
        self._thread.start()
        logger.info("Sentry mode started.")
        return {"status": "running", "message": "Sentry mode is on. I'll alert your phone if I see movement."}

    def stop(self) -> Dict[str, Any]:
        if not self.running:
            return {"status": "stopped", "message": "Sentry mode is already off."}
        self._stop.set()
        self._thread.join(timeout=5)
        logger.info("Sentry mode stopped.")
        return {"status": "stopped", "message": f"Sentry mode is off. {self.alerts} alert(s) while it was on."}

    @staticmethod
    def _open(source: Any):
        import cv2
        if isinstance(source, (str, Path)) and not str(source).isdigit():
            cap = cv2.VideoCapture(str(source))
            return cap if cap.isOpened() else None
        idx = int(source)
        for api in (cv2.CAP_DSHOW, cv2.CAP_MSMF, cv2.CAP_ANY):
            cap = cv2.VideoCapture(idx, api)
            if cap.isOpened():
                ok, _ = cap.read()
                if ok:
                    return cap
            cap.release()
        return None

    def _run(self, cap, cfg: Dict[str, Any], on_motion) -> None:
        import cv2
        det = MotionDetector(float(cfg.get("sensitivity", 0.6)))
        cooldown = int(cfg.get("cooldown_seconds", 30))
        misses = 0
        try:
            while not self._stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    misses += 1
                    if misses > 30:
                        self.last_error = "The camera stopped sending frames."
                        break
                    time.sleep(0.2)
                    continue
                misses = 0
                self.frames += 1
                score = det.score(frame)
                self.last_score = score
                if det.is_motion(score) and (not self.last_alert or datetime.now() - self.last_alert > timedelta(seconds=cooldown)):
                    self.last_alert = datetime.now()
                    self.alerts += 1
                    snap = None
                    if cfg.get("save_snapshots", True):
                        SENTRY_DIR.mkdir(parents=True, exist_ok=True)
                        snap = SENTRY_DIR / f"motion-{self.last_alert.strftime('%Y%m%d-%H%M%S')}.jpg"
                        cv2.imwrite(str(snap), frame)
                    if on_motion:
                        on_motion(score, snap)
                    else:
                        self._dispatch_alert(score, snap, cfg)
                time.sleep(0.15)  # ~6 fps is plenty for motion and keeps CPU low
        except Exception as e:
            self.last_error = str(e)
            logger.error(f"Sentry loop crashed: {e}")
        finally:
            cap.release()

    def _dispatch_alert(self, score: float, snap: Optional[Path], cfg: Dict[str, Any]) -> None:
        async def _send():
            from edith.life.models import SentryEvent
            from edith.life.notify import notify
            from edith.memory.database import get_async_session
            async with get_async_session() as s:
                s.add(SentryEvent(score=score, snapshot_path=snap.name if snap else None))
                await s.commit()
            payload = {"score": round(score, 4)}
            if snap and cfg.get("send_snapshot_to_phone"):
                payload["snapshot"] = snap.name
            await notify("sentry", "Motion detected at your laptop",
                         f"Movement in front of the camera at {datetime.now().strftime('%I:%M:%S %p').lstrip('0')}.",
                         payload, level="alert")
        if self._loop and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(_send(), self._loop)


def cleanup_snapshots(days: int) -> int:
    if not SENTRY_DIR.exists():
        return 0
    cutoff = time.time() - days * 86400
    removed = 0
    for f in SENTRY_DIR.glob("motion-*.jpg"):
        if f.stat().st_mtime < cutoff:
            try:
                f.unlink()
                removed += 1
            except Exception:
                pass
    return removed


sentry = SentryService()
