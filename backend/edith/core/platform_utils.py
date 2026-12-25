"""
Cross-platform OS helpers for Windows, macOS, and Linux.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import List


def open_native(target: str) -> None:
    """Open a file, folder, or URI using the host OS default handler."""
    if sys.platform == "win32":
        os.startfile(target)  # type: ignore[attr-defined]
        return
    if sys.platform == "darwin":
        subprocess.Popen(["open", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    subprocess.Popen(["xdg-open", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def open_app_command(app_key: str) -> List[str]:
    """Return a cross-platform command list to launch an application by name or executable."""
    exe = shutil.which(app_key)
    if sys.platform == "win32":
        exe = exe or shutil.which(app_key + ".cmd") or shutil.which(app_key + ".exe")
        if exe:
            return [exe]
        return ["cmd", "/c", "start", "", app_key]
    if exe:
        return [exe]
    if sys.platform == "darwin":
        return ["open", "-a", app_key]
    return ["xdg-open", app_key]
