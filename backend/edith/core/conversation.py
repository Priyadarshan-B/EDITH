"""
Conversation helpers shared by chat and voice:
- status cues ("Searching, boss…", "On it!", "Analyzing…") shown/spoken while EDITH works
- "explain more" follow-ups
- short spoken summaries (full speech only when the user asks for detail)
- removing "Sir" from anything EDITH says
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

_EXPLAIN_MORE = re.compile(
    r"^\s*(?:(?:hey|hi|ok)\s+(?:edith|bulbasaur)[,!. ]*)?(?:please\s+|can you\s+)?"
    r"(explain more|explain (?:it|that|this)?\s*(?:more|further|in detail|in depth|properly|fully)|tell me more|more details?|"
    r"elaborate(?: on (?:it|that))?|go deeper|go on|continue|expand on (?:it|that)|in detail|full explanation|"
    r"explain fully|why is that)(?:\s+(?:about|on)\s+(?:it|that|this))?\s*(?:please)?\s*[.!?]*\s*$", re.I)


def is_explain_more(text: str) -> bool:
    return bool(_EXPLAIN_MORE.match(text or ""))


def explain_more_messages(messages: List[Dict[str, str]]) -> Optional[List[Dict[str, str]]]:
    """Rewrites the last turn into a 'detailed explanation of the previous question' request."""
    prev_q = prev_a = None
    for i in range(len(messages) - 2, -1, -1):
        m = messages[i]
        if m["role"] == "assistant" and prev_a is None:
            prev_a = m["content"]
        if m["role"] == "user" and not is_explain_more(m["content"]):
            prev_q = m["content"]
            break
    if not prev_q:
        return None
    rewritten = list(messages[:-1]) + [{
        "role": "user",
        "content": (f"Explain this in detail, step by step, with examples where useful: {prev_q}\n"
                    + (f"(Your short answer before was: {prev_a[:800]})" if prev_a else "")),
    }]
    return rewritten


_SEARCH = re.compile(r"\b(news|latest|search|look up|google|find out|who won|price of|weather|today'?s|current|trending)\b", re.I)
_MONEY = re.compile(r"\b(spent|spend|paid|received|budget|expense|income|salary|transaction)\b", re.I)
_HABIT = re.compile(r"\b(studied|workout|read \d+|meditated|habit|streak|goal|milestone)\b", re.I)
_PC = re.compile(r"\b(open|volume|mute|lock|screenshot|screen|clipboard|status|play|pause|next song|focus|sentry|mode)\b", re.I)
_CODE = re.compile(r"\b(code|function|bug|error|debug|script|python|javascript|sql|regex|api)\b", re.I)


def status_cue(text: str, title: str = "boss") -> Tuple[str, bool]:
    """(message, worth_speaking). Spoken cues are only for things that take a moment."""
    t = text or ""
    if is_explain_more(t):
        return "Digging deeper…", True
    if _MONEY.search(t):
        return "Updating your books…", False
    if _HABIT.search(t):
        return "Logging that…", False
    if _SEARCH.search(t):
        return f"Searching, {title}…", True
    if _PC.search(t):
        return "On it!", False
    if _CODE.search(t):
        return "Analyzing…", True
    if len(t.split()) > 25:
        return "Analyzing…", True
    return "Thinking…", False


_SIR_RE = re.compile(r"\b(S|s)ir\b")


def desir(text: str, title: str = "Boss") -> str:
    """Replaces 'Sir' with the user's preferred title (and cleans 'Sir/Boss' pairs)."""
    if not text or "ir" not in text:
        return text
    t = re.sub(r"\b(?:Sir|sir)\s*(?:/|or)\s*(Boss|boss)\b", r"\1", text)
    return _SIR_RE.sub(lambda m: title if m.group(1) == "S" else title.lower(), t)


def spoken_summary(raw: str, max_words: int = 45, full: bool = False) -> str:
    """Speech-friendly text: no markdown/code/links. Short by default; full when asked."""
    text = raw or ""
    had_code = "```" in text
    text = re.sub(r"```[\s\S]*?```", " ", text)
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"^\s*[-*•]\s+", "", text, flags=re.M)
    text = re.sub(r"^\s*\d+[.)]\s+", "", text, flags=re.M)
    text = re.sub(r"[`*_#|>{}\[\]~]+", " ", text)
    text = text.replace("₹", " rupees ").replace("→", " to ").replace("✓", "").replace("⚠️", "")
    text = re.sub(r"[\U0001F300-\U0001FAFF☀-➿]", "", text)
    text = re.sub(r"\s*\n\s*", ". ", text)
    text = re.sub(r"\.\s*\.", ".", text)
    text = re.sub(r"([!?…])\s*\.", r"\1", text)
    text = re.sub(r"[:;,]\s*\.", ".", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    text = text + ("" if text[-1:] in "!?…" else ".") if text else "."
    text = re.sub(r"rupees (\d[\d,]*(?:\.\d+)?)", r"\1 rupees", text)
    if text == ".":
        return "I've put the code on screen." if had_code else ""
    text = desir(text)
    if full:
        return text[:3000]
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 1]
    out: List[str] = []
    words = 0
    for s in sentences:
        n = len(s.split())
        if out and words + n > max_words:
            break
        out.append(s)
        words += n
        if words >= max_words:
            break
    summary = " ".join(out) or text
    if len(summary.split()) > max_words + 15:
        summary = " ".join(summary.split()[:max_words]).rstrip(",;:") + "…"
    more = len(sentences) > len(out) or had_code
    if more and len(text.split()) > max_words + 10:
        summary += " Say 'explain more' for the full answer." if not had_code else " The details are on screen."
    return summary
