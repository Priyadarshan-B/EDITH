"""
Lightweight task-title analyzer & grammar/spelling polisher.
Turns messy voice or typed phrases into short, clean, properly spelled task titles.
"""

from __future__ import annotations

import re

_SPELLING = {
    "asignment": "assignment",
    "assignmnt": "assignment",
    "assigment": "assignment",
    "submitt": "submit",
    "sumbit": "submit",
    "meetng": "meeting",
    "meting": "meeting",
    "proect": "project",
    "projct": "project",
    "repot": "report",
    "reprot": "report",
    "documnt": "document",
    "documet": "document",
    "emial": "email",
    "e-mail": "email",
    "paymnet": "payment",
    "paymnt": "payment",
    "imporant": "important",
    "importnt": "important",
    "finsh": "finish",
    "fnish": "finish",
    "studing": "studying",
    "homewrk": "homework",
    "homwork": "homework",
    "presenation": "presentation",
    "presentaion": "presentation",
    "tommorow": "tomorrow",
    "tomorow": "tomorrow",
    "tmrw": "tomorrow",
    "buget": "budget",
    "grocry": "groceries",
    "grocries": "groceries",
    "grocerys": "groceries",
    "docter": "doctor",
    "appoinment": "appointment",
    "appointmnt": "appointment",
    "bday": "birthday",
    "msg": "message",
    "dont": "don't",
    "cant": "can't",
    "wont": "won't",
    "didnt": "didn't",
    "doesnt": "doesn't",
    "isnt": "isn't",
    "im": "I'm",
    "i": "I",
    "ur": "your",
    "u": "you",
    "abt": "about",
    "w/": "with",
    "recieve": "receive",
    "definately": "definitely",
    "seperate": "separate",
    "occured": "occurred",
    "teh": "the",
    "adn": "and",
    "fom": "from",
    "becuase": "because",
    "calender": "calendar",
    "excersize": "exercise",
    "exercize": "exercise",
    "wrkout": "workout",
    "clg": "college",
    "uni": "university",
    "hw": "homework",
    "ppt": "presentation",
    "invocie": "invoice",
    "billls": "bills",
}

_FILLER_LEAD = re.compile(
    r"^(?:(?:uh|um|er|ah|hmm|well|so|like|actually|basically|just|okay|ok|please|pls|plz|"
    r"hey\s+edith|hi\s+edith|can\s+you|could\s+you|would\s+you|"
    r"i\s+(?:need|have|want|gotta|should|must)\s+to|i\s+wanna|need\s+to|have\s+to|remember\s+to|"
    r"make\s+sure\s+(?:i|to)|don'?t\s+forget\s+to)\s+)+",
    re.I,
)

_FILLER_INLINE = re.compile(r"\b(?:uh+|um+|er+|ah+)\b", re.I)
_DUP_WORDS = re.compile(r"\b(\w+)\s+\1\b", re.I)


def polish_task_title(raw: str, max_words: int = 12) -> str:
    """
    Analyze a messy voice/text task description and return a short,
    clean, grammar- and spelling-corrected title.
    """
    text = (raw or "").strip().strip(".,;:!?\"'")
    if not text:
        return ""

    # Remove inline filler hesitations and leading conversational fluff
    text = _FILLER_INLINE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = _FILLER_LEAD.sub("", text).strip()

    # Remove trailing polite words
    text = re.sub(r"\s+(?:please|pls|plz|thanks|thank\s+you)$", "", text, flags=re.I).strip()

    # Collapse accidental duplicate words ("submit the the report")
    text = _DUP_WORDS.sub(r"\1", text)

    # Spelling & contraction fixes token-by-token preserving punctuation
    fixed_tokens = []
    for tok in text.split():
        m = re.match(r"^([^A-Za-z0-9']*)([A-Za-z0-9'/]+)([^A-Za-z0-9']*)$", tok)
        if not m:
            fixed_tokens.append(tok)
            continue
        pre, core, post = m.groups()
        repl = _SPELLING.get(core.lower())
        if repl:
            if core.isupper() and len(core) > 1:
                repl = repl.upper()
            fixed_tokens.append(f"{pre}{repl}{post}")
        else:
            fixed_tokens.append(tok)

    text = " ".join(fixed_tokens)
    text = re.sub(r"\s+", " ", text).strip(" .,;:")

    # Keep short and concise
    words = text.split()
    if len(words) > max_words:
        text = " ".join(words[:max_words]).rstrip(",;:")

    if not text:
        return ""
    return text[0].upper() + text[1:]
