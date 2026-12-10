"""
Smart clipboard, universal search, file intelligence and PC health.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import subprocess
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from loguru import logger
from sqlalchemy import func, or_, select

from edith.life.models import ClipboardItem
from edith.memory.database import get_async_session

# =========================================================================== clipboard

_SECRET_RE = re.compile(
    r"(-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pous]_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|"
    r"\bAIza[0-9A-Za-z_-]{30,}|\bxox[abp]-[A-Za-z0-9-]{10,}|password\s*[:=]|passwd|secret\s*[:=]|api[_-]?key\s*[:=])", re.I)
_URL_RE = re.compile(r"^\s*https?://\S+\s*$", re.I)
_CODE_HINT = re.compile(r"(\bdef |\bclass |function\s*\(|=>|\bimport |#include|;\s*$|\{\s*$|^\s{2,}\S|\bconst |\bpublic )", re.M)


def _luhn_ok(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
        alt = not alt
    return total % 10 == 0


_CARD_RE = re.compile(r"(?<!\d)(?:\d[ -]?){13,19}(?!\d)")


def looks_secret(text: str) -> bool:
    t = text.strip()
    if _SECRET_RE.search(t):
        return True
    # payment card numbers (checked with the Luhn rule so ordinary long numbers pass)
    for m in _CARD_RE.finditer(t):
        digits = re.sub(r"\D", "", m.group())
        if 13 <= len(digits) <= 19 and _luhn_ok(digits):
            return True
    # a single long token mixing letters, digits and symbols is probably a password/token
    if "\n" not in t and " " not in t and 12 <= len(t) <= 80:
        classes = sum(bool(re.search(rx, t)) for rx in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]"))
        if classes >= 3 and not _URL_RE.match(t):
            return True
    return False


def classify_clip(text: str) -> str:
    if _URL_RE.match(text):
        return "link"
    if len(_CODE_HINT.findall(text)) >= 2 or (text.count("\n") >= 2 and _CODE_HINT.search(text)):
        return "code"
    return "text"


def _clip(c: ClipboardItem) -> Dict[str, Any]:
    return {"id": c.id, "content": c.content, "kind": c.kind, "origin": c.origin, "pinned": c.pinned,
            "summary": c.summary, "created_at": c.created_at.isoformat()}


async def save_clip(text: str, origin: str = "pc", force: bool = False) -> Optional[Dict[str, Any]]:
    from edith.core.features import features
    text = (text or "").strip()
    if not text or len(text) > 50_000:
        return None
    cfg = features.get("clipboard")
    if not force and cfg.get("skip_secrets", True) and looks_secret(text):
        logger.debug("Clipboard item skipped (looks like a secret).")
        return None
    async with get_async_session() as s:
        last = (await s.execute(select(ClipboardItem).order_by(ClipboardItem.created_at.desc()).limit(1))).scalar_one_or_none()
        if last and last.content == text:
            return _clip(last)
        c = ClipboardItem(content=text, kind=classify_clip(text), origin=origin)
        s.add(c)
        await s.commit()
        await s.refresh(c)
        data = _clip(c)
        # keep the history bounded (pinned items survive)
        maxn = int(cfg.get("max_items", 200))
        old = (await s.execute(select(ClipboardItem).where(ClipboardItem.pinned == False)  # noqa: E712
                               .order_by(ClipboardItem.created_at.desc()).offset(maxn))).scalars().all()
        for o in old:
            await s.delete(o)
        await s.commit()
    try:
        from edith.api.websocket import manager as ws
        await ws.broadcast("CLIPBOARD_ITEM", data)
    except Exception:
        pass
    return data


async def list_clips(q: Optional[str] = None, kind: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    async with get_async_session() as s:
        stmt = select(ClipboardItem)
        if q:
            stmt = stmt.where(func.lower(ClipboardItem.content).like(f"%{q.lower()}%"))
        if kind:
            stmt = stmt.where(ClipboardItem.kind == kind)
        stmt = stmt.order_by(ClipboardItem.pinned.desc(), ClipboardItem.created_at.desc()).limit(limit)
        return [_clip(c) for c in (await s.execute(stmt)).scalars().all()]


async def update_clip(clip_id: str, pinned: Optional[bool] = None, summary: Optional[str] = None) -> Optional[Dict[str, Any]]:
    async with get_async_session() as s:
        c = await s.get(ClipboardItem, clip_id)
        if not c:
            return None
        if pinned is not None:
            c.pinned = pinned
        if summary is not None:
            c.summary = summary
        await s.commit()
        await s.refresh(c)
        return _clip(c)


async def delete_clip(clip_id: str) -> bool:
    async with get_async_session() as s:
        c = await s.get(ClipboardItem, clip_id)
        if not c:
            return False
        await s.delete(c)
        await s.commit()
        return True


class ClipboardWatcher:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._last = ""

    @property
    def running(self) -> bool:
        return bool(self._task and not self._task.done())

    def start(self) -> None:
        if not self.running:
            self._task = asyncio.create_task(self._loop())
            logger.info("Clipboard watcher started.")

    def stop(self) -> None:
        if self.running:
            self._task.cancel()
            logger.info("Clipboard watcher stopped.")

    async def _loop(self) -> None:
        import pyperclip
        loop = asyncio.get_running_loop()
        try:
            self._last = await loop.run_in_executor(None, pyperclip.paste) or ""
        except Exception:
            self._last = ""
        while True:
            try:
                await asyncio.sleep(1.5)
                cur = await loop.run_in_executor(None, pyperclip.paste) or ""
                if cur and cur != self._last:
                    self._last = cur
                    await save_clip(cur, "pc")
            except asyncio.CancelledError:
                raise
            except Exception as e:
                logger.debug(f"Clipboard poll failed: {e}")
                await asyncio.sleep(5)


clipboard_watcher = ClipboardWatcher()


# =========================================================================== file intelligence

TEXT_EXT = {".txt", ".md", ".py", ".js", ".ts", ".tsx", ".jsx", ".json", ".yaml", ".yml", ".toml", ".ini", ".cfg",
            ".csv", ".log", ".html", ".css", ".java", ".kt", ".c", ".cpp", ".h", ".cs", ".go", ".rs", ".rb", ".php",
            ".sql", ".sh", ".ps1", ".bat", ".xml", ".swift", ".dart"}


def read_document(path: str, max_chars: int = 60_000) -> Dict[str, Any]:
    """Extracts text from PDF, DOCX and text/code files."""
    from edith.security.path_jail import PathJailSecurity
    p = PathJailSecurity.resolve_and_validate(os.path.expandvars(path.strip().strip('"')))
    if not p.exists() or not p.is_file():
        raise FileNotFoundError(f"File not found: {p}")
    ext = p.suffix.lower()
    pages = None
    if ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(str(p))
        pages = len(reader.pages)
        parts = []
        total = 0
        for page in reader.pages:
            t = page.extract_text() or ""
            parts.append(t)
            total += len(t)
            if total > max_chars:
                break
        text = "\n".join(parts)
    elif ext == ".docx":
        with zipfile.ZipFile(p) as z:
            xml = z.read("word/document.xml").decode("utf-8", errors="ignore")
        xml = re.sub(r"</w:p>", "\n", xml)
        xml = re.sub(r"<w:tab/>", "\t", xml)
        text = re.sub(r"<[^>]+>", "", xml)
        import html
        text = html.unescape(text)
    elif ext in TEXT_EXT or p.stat().st_size < 2_000_000:
        text = p.read_text(encoding="utf-8", errors="replace")
    else:
        raise ValueError(f"I can't read {ext} files yet.")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return {"path": str(p), "name": p.name, "type": ext.lstrip(".") or "text", "pages": pages,
            "chars": len(text), "truncated": len(text) > max_chars, "text": text[:max_chars]}


async def ask_document(path: str, question: Optional[str] = None) -> Dict[str, Any]:
    """Summarises a document, or answers a question about it, with the routed LLM."""
    from edith.providers.manager import model_manager
    doc = await asyncio.get_running_loop().run_in_executor(None, read_document, path)
    if not doc["text"]:
        return {**doc, "answer": "The file has no readable text (it may be a scanned image)."}
    task = (f"Answer this question using only the document: {question}" if question
            else "Summarise this document in 5-8 short bullet points, then one line on what it is for.")
    messages = [
        {"role": "system", "content": "You read documents for the user. Be accurate and concise. If the answer isn't in the document, say so."},
        {"role": "user", "content": f"Document: {doc['name']}\n---\n{doc['text'][:24000]}\n---\n{task}"},
    ]
    answer = await model_manager.generate_with_fallback(messages, temperature=0.2, soft_fallback=True)
    return {**{k: v for k, v in doc.items() if k != "text"}, "answer": answer, "preview": doc["text"][:600]}


# =========================================================================== universal search

def _start_menu_apps() -> List[Dict[str, str]]:
    roots = [Path(os.environ.get("ProgramData", r"C:\ProgramData")) / r"Microsoft\Windows\Start Menu\Programs",
             Path(os.environ.get("APPDATA", "")) / r"Microsoft\Windows\Start Menu\Programs"]
    apps = []
    for r in roots:
        if r.exists():
            for f in r.rglob("*.lnk"):
                apps.append({"name": f.stem, "path": str(f)})
    return apps


_APPS_CACHE: Dict[str, Any] = {"at": 0.0, "apps": []}


def _search_files(q: str, roots: List[Path], limit: int = 15, budget_s: float = 2.5) -> List[Dict[str, Any]]:
    import time
    words = [w for w in re.findall(r"[a-z0-9]{2,}", q.lower())]
    if not words:
        return []
    start = time.time()
    out = []
    skip = {"node_modules", ".git", "__pycache__", ".venv", "venv", "build", "dist", ".gradle", "AppData", ".cache"}
    for root in roots:
        if not root.exists():
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in skip and not d.startswith(".")]
            if dirpath.count(os.sep) - str(root).count(os.sep) > 5:
                dirnames[:] = []
            for fn in filenames:
                low = fn.lower()
                if all(w in low for w in words):
                    fp = Path(dirpath) / fn
                    try:
                        st = fp.stat()
                    except OSError:
                        continue
                    out.append({"name": fn, "path": str(fp), "modified": datetime.fromtimestamp(st.st_mtime).isoformat(timespec="minutes"),
                                "size_kb": round(st.st_size / 1024, 1)})
                    if len(out) >= limit:
                        return out
            if time.time() - start > budget_s:
                return out
    return out


async def universal_search(q: str, limit: int = 8) -> Dict[str, Any]:
    """Searches apps, files, chat history, journal, transactions, tasks, clipboard and memories."""
    import time
    from edith.life import services as S
    from edith.life.models import JournalEntry, Memory, Transaction
    from edith.memory.models import Message, Task

    q = q.strip()
    words = [w for w in re.findall(r"[a-z0-9+#]{2,}", q.lower()) if w not in ("find", "search", "for", "my", "the", "show", "me")]
    if not words:
        return {"query": q, "results": {}}
    like = [f"%{w}%" for w in words]
    results: Dict[str, List[Dict[str, Any]]] = {}

    if time.time() - _APPS_CACHE["at"] > 600:
        _APPS_CACHE["apps"] = await asyncio.get_running_loop().run_in_executor(None, _start_menu_apps)
        _APPS_CACHE["at"] = time.time()
    results["apps"] = [a for a in _APPS_CACHE["apps"] if all(w in a["name"].lower() for w in words)][:limit]

    home = Path.home()
    roots = [home / "Desktop", home / "Documents", home / "Downloads", find_root()]
    results["files"] = await asyncio.get_running_loop().run_in_executor(None, _search_files, " ".join(words), roots, limit)

    async with get_async_session() as s:
        def cond(col):
            return [func.lower(col).like(l) for l in like]
        msgs = (await s.execute(select(Message).where(*cond(Message.content)).order_by(Message.created_at.desc()).limit(limit))).scalars().all()
        results["chats"] = [{"id": m.id, "conversation_id": m.conversation_id, "role": m.role,
                             "snippet": _snippet(m.content, words), "at": m.created_at.isoformat()} for m in msgs]
        js = (await s.execute(select(JournalEntry).where(or_(*[func.lower(JournalEntry.text).like(l) for l in like]))
                              .order_by(JournalEntry.entry_date.desc()).limit(limit))).scalars().all()
        results["journal"] = [{"id": j.id, "snippet": _snippet(j.text, words), "at": j.entry_date.isoformat(), "category": j.category} for j in js]
        txs = (await s.execute(select(Transaction).where(Transaction.deleted == False, or_(  # noqa: E712
            *[func.lower(Transaction.description).like(l) for l in like], *[func.lower(Transaction.category).like(l) for l in like]))
            .order_by(Transaction.occurred_at.desc()).limit(limit))).scalars().all()
        results["transactions"] = [S.tx_dict(t) for t in txs]
        ts = (await s.execute(select(Task).where(or_(*[func.lower(Task.title).like(l) for l in like])).limit(limit))).scalars().all()
        results["tasks"] = [S.task_dict(t) for t in ts]
        mem = (await s.execute(select(Memory).where(or_(*[func.lower(Memory.text).like(l) for l in like])).limit(limit))).scalars().all()
        results["memories"] = [{"id": m.id, "text": m.text} for m in mem]
        cl = (await s.execute(select(ClipboardItem).where(or_(*[func.lower(ClipboardItem.content).like(l) for l in like]))
                              .order_by(ClipboardItem.created_at.desc()).limit(limit))).scalars().all()
        results["clipboard"] = [{"id": c.id, "snippet": _snippet(c.content, words), "kind": c.kind} for c in cl]
    total = sum(len(v) for v in results.values())
    return {"query": q, "total": total, "results": {k: v for k, v in results.items() if v}}


def find_root() -> Path:
    from edith.config import find_project_root
    return find_project_root()


def _snippet(text: str, words: List[str], width: int = 140) -> str:
    low = text.lower()
    pos = min([low.find(w) for w in words if low.find(w) >= 0] or [0])
    start = max(0, pos - 40)
    s = text[start:start + width].replace("\n", " ")
    return ("…" if start else "") + s + ("…" if start + width < len(text) else "")


# =========================================================================== PC health

def _gpu() -> Optional[Dict[str, Any]]:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        out = subprocess.run([exe, "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                              "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=4,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip()
        name, util, used, total, temp = [x.strip() for x in out.splitlines()[0].split(",")]
        return {"name": name, "util_percent": float(util), "mem_used_mb": float(used), "mem_total_mb": float(total),
                "temp_c": float(temp)}
    except Exception:
        return None


def pc_health() -> Dict[str, Any]:
    import psutil
    vm = psutil.virtual_memory()
    disks = []
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in part.opts or not part.fstype:
            continue
        try:
            u = psutil.disk_usage(part.mountpoint)
            disks.append({"mount": part.mountpoint, "total_gb": round(u.total / 1e9, 1), "free_gb": round(u.free / 1e9, 1),
                          "percent": u.percent})
        except Exception:
            pass
    bat = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    temps = None
    try:
        t = psutil.sensors_temperatures()  # not available on Windows; kept for other OSes
        temps = {k: v[0].current for k, v in t.items() if v} if t else None
    except Exception:
        temps = None
    gpu = _gpu()
    if not temps and gpu:
        temps = {"gpu": gpu["temp_c"]}
    boot = datetime.fromtimestamp(psutil.boot_time())
    procs = []
    for p in psutil.process_iter(["name", "memory_info"]):
        try:
            procs.append((p.info["name"], p.info["memory_info"].rss))
        except Exception:
            pass
    procs.sort(key=lambda x: -x[1])
    warnings = []
    if vm.percent >= 90:
        warnings.append(f"Memory is {vm.percent:.0f}% full.")
    for d in disks:
        if d["percent"] >= 92:
            warnings.append(f"Drive {d['mount']} is {d['percent']:.0f}% full.")
    if bat and not bat.power_plugged and bat.percent <= 20:
        warnings.append(f"Battery low ({bat.percent}%).")
    if gpu and gpu["temp_c"] >= 85:
        warnings.append(f"GPU is hot ({gpu['temp_c']:.0f}°C).")
    return {
        "cpu_percent": psutil.cpu_percent(interval=0.3), "cpu_count": psutil.cpu_count(),
        "cpu_freq_mhz": round(psutil.cpu_freq().current) if psutil.cpu_freq() else None,
        "ram": {"used_gb": round(vm.used / 1e9, 1), "total_gb": round(vm.total / 1e9, 1), "percent": vm.percent},
        "disks": disks, "gpu": gpu, "temperatures": temps,
        "battery": {"percent": bat.percent, "plugged": bat.power_plugged} if bat else None,
        "uptime_hours": round((datetime.now() - boot).total_seconds() / 3600, 1),
        "top_memory": [{"name": n, "mb": round(m / 1e6)} for n, m in procs[:5]],
        "warnings": warnings,
    }
