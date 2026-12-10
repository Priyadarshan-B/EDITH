"""
Configurable wake phrases ("Hey EDITH", "Hi EDITH", "Hey Bulbasaur", "Hi Bulbasaur").

There is no trained openWakeWord model for these names, so EDITH spots them in
short Whisper transcripts instead: the voice worker transcribes each short burst
of speech while idle and checks whether it starts with one of the phrases.
The same matcher is used by the backend for phone/web transcripts.

Settings live in data/wake_words.json so the app can change them at runtime.
"""

from __future__ import annotations

import difflib
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

DEFAULT_WAKE_PHRASES: List[str] = ["hey edith", "hi edith", "hey bulbasaur", "hi bulbasaur"]
DEFAULT_SETTINGS: Dict = {
    "enabled": True,
    "phrases": list(DEFAULT_WAKE_PHRASES),
    # 0..1 - higher accepts looser matches (more false wakes)
    "sensitivity": 0.6,
    # say just the name ("EDITH, what's the time?") without hi/hey
    "allow_name_only": True,
}

# Common ways speech recognisers hear the names.
_NAME_VARIANTS = {
    "edith": [
        "edith", "edit", "edits", "edeth", "eddie", "eddy", "edie", "idiot", "idiots", "a death",
        "e death", "eat it", "editha", "edyth", "ediths", "e d i t h", "aditi", "adith", "ed it",
        "edith's",
    ],
    "bulbasaur": [
        "bulbasaur", "bulba saur", "bulbasore", "bulba sore", "bulb a sore", "bulbasoar", "bulbasaurus",
        "bulbasar", "bulbasor", "bulbosaur", "bulbasaurs", "bulba sour", "bulbusaur", "bulba sir",
        "bulbasir", "ball bus or", "bulba", "bolbasaur", "bulbasaw",
    ],
}
_GREETINGS = {"hey", "hi", "hello", "ok", "okay", "yo", "hay", "high", "hai", "a", "ay", "eh"}
_GREETING_CANON = {"hay": "hey", "high": "hi", "hai": "hi", "a": "hey", "ay": "hey", "eh": "hey"}


def _clean(text: str) -> str:
    text = (text or "").lower().replace("'", "")
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def load_settings(path: Path) -> Dict:
    data = dict(DEFAULT_SETTINGS)
    try:
        if path.exists():
            saved = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                data.update({k: v for k, v in saved.items() if k in DEFAULT_SETTINGS})
    except Exception:
        pass
    return sanitize(data)


def sanitize(data: Dict) -> Dict:
    out = dict(DEFAULT_SETTINGS)
    out["enabled"] = bool(data.get("enabled", True))
    phrases = data.get("phrases") or DEFAULT_WAKE_PHRASES
    if isinstance(phrases, str):
        phrases = [p for p in re.split(r"[,\n]", phrases)]
    clean = []
    for p in phrases:
        c = _clean(str(p))
        if 2 <= len(c) <= 40 and c not in clean:
            clean.append(c)
    out["phrases"] = clean[:12] or list(DEFAULT_WAKE_PHRASES)
    try:
        out["sensitivity"] = min(1.0, max(0.0, float(data.get("sensitivity", 0.6))))
    except (TypeError, ValueError):
        out["sensitivity"] = 0.6
    out["allow_name_only"] = bool(data.get("allow_name_only", True))
    return out


def save_settings(path: Path, data: Dict) -> Dict:
    clean = sanitize(data)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean, indent=2), encoding="utf-8")
    return clean


def _name_of(phrase: str) -> Tuple[str, str]:
    """'hey edith' -> ('hey', 'edith'); 'jarvis' -> ('', 'jarvis')."""
    words = phrase.split()
    if len(words) >= 2 and words[0] in _GREETINGS:
        return words[0], " ".join(words[1:])
    return "", phrase


def match_wake(text: str, phrases: Optional[List[str]] = None, sensitivity: float = 0.6,
               allow_name_only: bool = True) -> Optional[Dict]:
    """
    Checks whether a transcript starts with a wake phrase.
    Returns {"phrase", "name", "score", "command"} where command is what was said after it,
    or None.
    """
    phrases = phrases or DEFAULT_WAKE_PHRASES
    words = _clean(text).split()
    if not words:
        return None
    # Ignore leading filler ("um hey edith")
    while words and words[0] in ("um", "uh", "so", "oh", "and", "well"):
        words = words[1:]
    if not words:
        return None

    cutoff = 0.86 - 0.22 * sensitivity  # sensitivity 0.6 -> 0.728
    best: Optional[Dict] = None
    for phrase in phrases:
        greet, name = _name_of(phrase)
        name_words = len(name.split())
        variants = set(_NAME_VARIANTS.get(name, [])) | {name}
        # Try the greeting forms: "<greeting> <name>" and, if allowed, "<name>" alone.
        starts = []
        if words[0] in _GREETINGS:
            starts.append(1)
        if allow_name_only or not greet:
            starts.append(0)
        for start in starts:
            if start == 1 and greet:
                said_greet = _GREETING_CANON.get(words[0], words[0])
                # "hi" and "hey" are interchangeable; any greeting counts.
                if said_greet not in _GREETINGS:
                    continue
            for span in range(max(1, name_words - 1), name_words + 3):
                chunk = words[start:start + span]
                if not chunk:
                    continue
                heard = " ".join(chunk)
                if start == 1:
                    score = max(difflib.SequenceMatcher(None, heard, v).ratio() for v in variants)
                    if heard.replace(" ", "") in {v.replace(" ", "") for v in variants}:
                        score = 1.0
                    need = cutoff
                else:
                    # Name alone ("EDITH, ...") must be close to the real name:
                    # words like "edit" are common in normal speech.
                    score = difflib.SequenceMatcher(None, heard.replace(" ", ""), name.replace(" ", "")).ratio()
                    need = max(cutoff, 0.9)
                if score < need:
                    continue
                better = best is None or score > best["score"] or (
                    score == best["score"] and span + start > best["_len"])
                if better:
                    rest = words[start + span:]
                    said = (words[0] + " ") if start == 1 else ""
                    best = {
                        "phrase": phrase if not start or _GREETING_CANON.get(words[0], words[0]) == greet
                        else f"{_GREETING_CANON.get(words[0], words[0])} {name}",
                        "name": name,
                        "heard": said + heard,
                        "score": round(score, 3),
                        "command": " ".join(rest).strip(),
                        "_len": span + start,
                    }
    if best:
        best.pop("_len", None)
    if best and best["command"]:
        # Return the command with the original casing / punctuation when possible.
        best["command"] = _original_tail(text, best["command"])
    return best


def _original_tail(original: str, cleaned_tail: str) -> str:
    """Maps a cleaned remainder back to the original text so punctuation is kept."""
    tail_words = cleaned_tail.split()
    if not tail_words:
        return ""
    tokens = original.strip().split()
    for i in range(len(tokens)):
        if _clean(" ".join(tokens[i:])) == cleaned_tail:
            return " ".join(tokens[i:]).lstrip(",.!?;: ").strip()
    return cleaned_tail


def strip_wake(text: str, phrases: Optional[List[str]] = None, sensitivity: float = 0.6) -> str:
    """Removes a leading wake phrase from a command ("Hey EDITH, open VS Code" -> "open VS Code")."""
    m = match_wake(text, phrases, sensitivity)
    if m is None:
        return (text or "").strip()
    return m["command"]
