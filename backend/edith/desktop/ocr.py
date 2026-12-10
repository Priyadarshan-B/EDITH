"""
Screen OCR using the OCR engine built into Windows 10/11 (Windows.Media.Ocr).
Offline, no extra installs. Captures the screen (or a region / active window),
extracts text, spots errors and code, and can push the result to the phone.
"""

from __future__ import annotations

import asyncio
import re
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from loguru import logger

from edith.config import find_project_root

OCR_DIR = find_project_root() / "data" / "ocr"
_PS_SCRIPT = OCR_DIR / "winocr.ps1"

_PS_BODY = r"""
param([string]$Path)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime] | Out-Null
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { Write-Error 'No OCR language installed' }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
foreach ($line in $result.Lines) {
  $first = $line.Words | Select-Object -First 1
  $x = 0; $y = 0
  if ($null -ne $first) { $r = $first.BoundingRect; $x = [int]$r.X; $y = [int]$r.Y }
  Write-Output ("{0}`t{1}`t{2}" -f $x, $y, $line.Text)
}
"""

_ERROR_RE = re.compile(
    r"(traceback|exception|error\b|errno|failed|fatal|cannot|can't|could not|not found|undefined|"
    r"unexpected|denied|refused|segmentation|stack trace|warning:|\bat\s+[\w.$]+\(|line \d+)", re.I)
_CODE_RE = re.compile(
    r"(\bdef \w+\(|\bclass \w+|\bfunction\b|=>|\bconst \w+\s*=|\blet \w+\s*=|\bimport \w+|\bfrom \w+ import|"
    r"#include|\bpublic\s+\w+|\breturn\b.*;|[{};]\s*$|^\s*(if|for|while)\s*\(.*\)\s*\{?|\$\s?\w+|</?\w+>)")
_MAX_SIDE = 3200  # Windows OCR rejects images larger than ~10000 px; keep it fast too


def _ensure_script() -> Path:
    OCR_DIR.mkdir(parents=True, exist_ok=True)
    if not _PS_SCRIPT.exists() or _PS_SCRIPT.read_text(encoding="utf-8") != _PS_BODY:
        _PS_SCRIPT.write_text(_PS_BODY, encoding="utf-8")
    return _PS_SCRIPT


def _active_window_rect() -> Optional[Tuple[int, int, int, int]]:
    try:
        import win32gui
        hwnd = win32gui.GetForegroundWindow()
        if not hwnd:
            return None
        l, t, r, b = win32gui.GetWindowRect(hwnd)
        if r - l < 50 or b - t < 50:
            return None
        return max(0, l), max(0, t), r, b
    except Exception:
        return None


def capture(target: str = "screen", region: Optional[Tuple[int, int, int, int]] = None) -> Path:
    """Takes a screenshot (screen | window | region) and saves it as PNG."""
    from PIL import ImageGrab

    OCR_DIR.mkdir(parents=True, exist_ok=True)
    bbox = region
    if target == "window":
        bbox = _active_window_rect()
    img = ImageGrab.grab(bbox=bbox, all_screens=(target == "screen" and bbox is None))
    w, h = img.size
    scale = min(1.0, _MAX_SIDE / max(w, h))
    if scale < 1.0:
        img = img.resize((int(w * scale), int(h * scale)))
    path = OCR_DIR / f"capture-{datetime.now().strftime('%Y%m%d-%H%M%S')}.png"
    img.save(path)
    _prune()
    return path


def _prune(keep: int = 20) -> None:
    files = sorted(OCR_DIR.glob("capture-*.png"))
    for f in files[:-keep]:
        try:
            f.unlink()
        except Exception:
            pass


def recognize(image_path: Path, timeout: float = 30.0) -> List[Dict[str, Any]]:
    """Runs Windows OCR on an image. Returns [{x, y, text}] lines in reading order."""
    script = _ensure_script()
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(script),
         "-Path", str(Path(image_path).resolve())],
        capture_output=True, timeout=timeout, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    out = proc.stdout.decode("utf-8", errors="replace")
    if proc.returncode != 0 and not out.strip():
        err = proc.stderr.decode("utf-8", errors="replace").strip().splitlines()
        raise RuntimeError(err[-1] if err else "Windows OCR failed")
    lines = []
    for raw in out.splitlines():
        parts = raw.split("\t", 2)
        if len(parts) == 3 and parts[2].strip():
            lines.append({"x": int(parts[0]), "y": int(parts[1]), "text": parts[2].rstrip()})
    lines.sort(key=lambda l: (l["y"] // 12, l["x"]))
    return lines


def analyse(lines: List[Dict[str, Any]]) -> Dict[str, Any]:
    texts = [l["text"] for l in lines]
    errors = [t for t in texts if _ERROR_RE.search(t)]
    code = [t for t in texts if _CODE_RE.search(t)]
    full = "\n".join(texts)
    kind = "error" if errors else ("code" if len(code) >= max(2, len(texts) // 4) else "text")
    return {"text": full, "line_count": len(texts), "kind": kind, "errors": errors[:20], "code_lines": code[:60],
            "chars": len(full)}


async def screen_to_text(target: str = "screen", send_to_phone: Optional[bool] = None,
                         region: Optional[Tuple[int, int, int, int]] = None) -> Dict[str, Any]:
    from edith.core.features import features

    if not features.enabled("screen_ocr"):
        return {"status": "disabled", "message": "Screen OCR is turned off in settings."}
    loop = asyncio.get_running_loop()
    path = await loop.run_in_executor(None, capture, target, region)
    try:
        lines = await loop.run_in_executor(None, recognize, path)
    except Exception as e:
        logger.warning(f"OCR failed: {e}")
        return {"status": "failed", "message": f"I couldn't read the screen: {e}"}
    info = analyse(lines)
    info.update({"status": "completed", "image": path.name, "captured_at": datetime.now().isoformat(timespec="seconds"),
                 "target": target})
    if send_to_phone is None:
        send_to_phone = bool(features.get("screen_ocr").get("send_to_phone", True))
    if send_to_phone and info["chars"]:
        from edith.life.notify import notify
        title = {"error": "Error spotted on your PC screen", "code": "Code from your PC screen"}.get(info["kind"], "Text from your PC screen")
        preview = "\n".join(info["errors"][:3]) if info["errors"] else info["text"][:300]
        await notify("ocr", title, preview, {"text": info["text"][:20000], "kind": info["kind"], "errors": info["errors"],
                                              "image": path.name}, toast=False)
        info["sent_to_phone"] = True
    return info
