"""
Offline natural-language understanding for EDITH's life tracker.

Pure functions only (no database, no network) so they are fast and easy to test.
Every parse_* function returns a dict describing what the user meant, or None.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

# --------------------------------------------------------------------------- amounts

_AMOUNT_RE = re.compile(
    r"(?:₹|rs\.?|inr|rupees?)?\s*(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|l|cr|crore)?\b"
    r"\s*(?:₹|rs\.?|inr|rupees?|bucks)?",
    re.IGNORECASE,
)
_CURRENCY_HINT = re.compile(r"₹|\brs\.?\b|\binr\b|\brupees?\b|\bbucks\b", re.IGNORECASE)

_WORD_NUMBERS = {
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20,
    "thirty": 30, "forty": 40, "forty-five": 45, "fifty": 50, "sixty": 60, "ninety": 90, "half": 0.5,
}


def parse_amount(text: str) -> Optional[float]:
    """First money-looking number in the text (₹5,000 / rs 180 / 1.5k / 2 lakh)."""
    for m in _AMOUNT_RE.finditer(text):
        raw, mult = m.group(1), (m.group(2) or "").lower()
        # skip times like "9 am" / "at 10" / dates like "5th"
        tail = text[m.end():m.end() + 4].lower()
        head = text[max(0, m.start() - 4):m.start()].lower()
        if re.match(r"\s*(am|pm|:\d|st\b|nd\b|rd\b|th\b|hour|hr|min|day|week|month|page|km|glass|time)", tail) and not _CURRENCY_HINT.search(m.group(0)):
            continue
        if re.search(r"\bat\s*$", head) and not _CURRENCY_HINT.search(m.group(0)):
            continue
        value = float(raw.replace(",", ""))
        if mult in ("k", "thousand"):
            value *= 1_000
        elif mult in ("lakh", "lakhs", "l"):
            value *= 100_000
        elif mult in ("cr", "crore"):
            value *= 10_000_000
        return value
    return None


def fmt_money(v: float) -> str:
    """Indian-style grouping: ₹1,23,456 (drops .00)."""
    neg = v < 0
    v = abs(v)
    whole = int(round(v)) if abs(v - round(v)) < 0.005 else None
    if whole is None:
        s = f"{v:,.2f}"
        return ("-" if neg else "") + "₹" + s
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    return ("-" if neg else "") + "₹" + s


# --------------------------------------------------------------------------- dates & periods

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}


def parse_day_reference(text: str, now: datetime) -> Optional[datetime]:
    """'yesterday', '2 days ago', 'last friday', 'on monday' -> a date (time = now's time)."""
    t = text.lower()
    if "day before yesterday" in t:
        return now - timedelta(days=2)
    if re.search(r"\byesterday\b", t):
        return now - timedelta(days=1)
    m = re.search(r"\b(\d+|two|three|four|five|six|seven)\s+days?\s+ago\b", t)
    if m:
        n = int(m.group(1)) if m.group(1).isdigit() else _WORD_NUMBERS[m.group(1)]
        return now - timedelta(days=n)
    m = re.search(r"\b(?:last|on|this past)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", t)
    if m:
        target = WEEKDAYS.index(m.group(1))
        delta = (now.weekday() - target) % 7 or 7
        return now - timedelta(days=delta)
    return None


def period_range(period: str, now: datetime) -> Tuple[datetime, datetime, str]:
    """Returns (start, end, label) for today/yesterday/week/last_week/month/last_month/year/all."""
    day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "yesterday":
        return day0 - timedelta(days=1), day0, "yesterday"
    if period == "week":
        start = day0 - timedelta(days=day0.weekday())
        return start, start + timedelta(days=7), "this week"
    if period == "last_week":
        start = day0 - timedelta(days=day0.weekday() + 7)
        return start, start + timedelta(days=7), "last week"
    if period == "month":
        start = day0.replace(day=1)
        nxt = (start + timedelta(days=32)).replace(day=1)
        return start, nxt, "this month"
    if period == "last_month":
        this = day0.replace(day=1)
        start = (this - timedelta(days=1)).replace(day=1)
        return start, this, "last month"
    if period == "year":
        start = day0.replace(month=1, day=1)
        return start, start.replace(year=start.year + 1), "this year"
    if period == "all":
        return datetime(2000, 1, 1), now + timedelta(days=1), "so far"
    return day0, day0 + timedelta(days=1), "today"


def detect_period(text: str) -> Optional[str]:
    t = text.lower()
    if re.search(r"\blast\s+week\b|\bprevious\s+week\b", t):
        return "last_week"
    if re.search(r"\blast\s+month\b|\bprevious\s+month\b", t):
        return "last_month"
    if re.search(r"\bthis\s+week\b|\bweekly\b|\bthe\s+week\b|\bpast\s+7\s+days\b|\bweek\b", t):
        return "week"
    if re.search(r"\bthis\s+month\b|\bmonthly\b|\bthe\s+month\b|\bmonth\b", t):
        return "month"
    if re.search(r"\bthis\s+year\b|\byear\b", t):
        return "year"
    if re.search(r"\byesterday\b", t):
        return "yesterday"
    if re.search(r"\btoday\b|\btonight\b|\bdaily\b", t):
        return "today"
    if re.search(r"\b(so far|all time|overall|ever|total)\b", t):
        return "all"
    return None


def parse_when(text: str, now: datetime) -> Tuple[Optional[datetime], str]:
    """
    Finds a future date/time in a reminder sentence.
    Returns (datetime or None, text with the time words removed).
    """
    t = text
    low = t.lower()
    when: Optional[datetime] = None
    used: List[Tuple[int, int]] = []

    def _mark(m):
        used.append(m.span())

    # relative: in 2 hours / in 30 minutes / in an hour
    m = re.search(r"\bin\s+(\d+|an?|one|two|three|half an?)\s*(hours?|hrs?|minutes?|mins?|days?)\b", low)
    if m:
        qty_raw = m.group(1)
        qty = 0.5 if qty_raw.startswith("half") else (float(qty_raw) if qty_raw.isdigit() else _WORD_NUMBERS.get(qty_raw, 1))
        unit = m.group(2)
        delta = timedelta(hours=qty) if unit.startswith(("hour", "hr")) else (
            timedelta(days=qty) if unit.startswith("day") else timedelta(minutes=qty))
        when = now + delta
        _mark(m)
    else:
        base: Optional[datetime] = None
        m = re.search(r"\bday after tomorrow\b", low)
        if m:
            base = now + timedelta(days=2); _mark(m)
        if base is None:
            m = re.search(r"\btomorrow\b|\btmrw\b|\btmr\b", low)
            if m:
                base = now + timedelta(days=1); _mark(m)
        if base is None:
            m = re.search(r"\btoday\b|\btonight\b", low)
            if m:
                base = now; _mark(m)
        if base is None:
            m = re.search(r"\b(?:on\s+|next\s+|this\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", low)
            if m:
                target = WEEKDAYS.index(m.group(1))
                delta = (target - now.weekday()) % 7 or 7
                if "next" in m.group(0) and delta < 7:
                    delta += 0
                base = now + timedelta(days=delta); _mark(m)
        if base is None:
            m = re.search(r"\bon\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)?\b", low)
            if m:
                day = int(m.group(1))
                month = _MONTHS[m.group(2)[:3]] if m.group(2) else now.month
                try:
                    cand = now.replace(month=month, day=day)
                    if cand.date() < now.date():
                        cand = cand.replace(year=now.year + 1) if m.group(2) else (cand + timedelta(days=32)).replace(day=day)
                    base = cand; _mark(m)
                except ValueError:
                    pass

        hour = minute = None
        m = re.search(r"\b(?:at\s+)?(\d{1,2})(?::|\.)(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?\b", low)
        if m:
            hour, minute = int(m.group(1)), int(m.group(2))
            ap = (m.group(3) or "").replace(".", "")
            if ap == "pm" and hour < 12:
                hour += 12
            if ap == "am" and hour == 12:
                hour = 0
            _mark(m)
        else:
            m = re.search(r"\b(?:at\s+)?(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)\b", low) or re.search(r"\bat\s+(\d{1,2})\b(?!\s*(?:%|percent|pages|km|minutes|mins|hours))", low)
            if m:
                hour, minute = int(m.group(1)), 0
                ap = (m.group(2) if m.lastindex and m.lastindex >= 2 else "") or ""
                ap = ap.replace(".", "")
                if ap == "pm" and hour < 12:
                    hour += 12
                if ap == "am" and hour == 12:
                    hour = 0
                if not ap and hour < 7:  # "at 5" most likely means 5 pm
                    hour += 12
                _mark(m)
        if hour is None:
            for word, h in (("morning", 9), ("noon", 12), ("afternoon", 15), ("evening", 18), ("tonight", 21), ("night", 21)):
                m = re.search(rf"\b(?:in the |this |tomorrow )?{word}\b", low)
                if m:
                    hour, minute = h, 0
                    _mark(m)
                    break

        if base is not None or hour is not None:
            base = base or now
            if hour is not None and 0 <= hour < 24 and 0 <= (minute or 0) < 60:
                when = base.replace(hour=hour, minute=minute or 0, second=0, microsecond=0)
                if when <= now and base.date() == now.date():
                    when += timedelta(days=1)
            else:
                when = base.replace(hour=9, minute=0, second=0, microsecond=0) if base.date() != now.date() else None

    rest = t
    for start, end in sorted(used, reverse=True):
        rest = rest[:start] + " " + rest[end:]
    rest = re.sub(r"\s+", " ", rest).strip(" ,.")
    return when, rest


# --------------------------------------------------------------------------- money parsing

CATEGORY_KEYWORDS: Dict[str, List[str]] = {
    "food": ["coffee", "tea", "chai", "lunch", "dinner", "breakfast", "snack", "snacks", "food", "restaurant",
             "pizza", "burger", "biryani", "swiggy", "zomato", "cafe", "juice", "ice cream", "meal", "dosa",
             "canteen", "mess", "eat", "ate", "drinks", "beer"],
    "groceries": ["grocery", "groceries", "vegetables", "veggies", "milk", "fruits", "bigbasket", "blinkit",
                  "zepto", "supermarket", "dmart", "rice", "eggs", "bread"],
    "transport": ["petrol", "fuel", "diesel", "uber", "ola", "rapido", "auto", "cab", "taxi", "bus", "train",
                  "metro", "parking", "toll", "bike service", "car service", "flight"],
    "bills": ["electricity", "water bill", "internet", "wifi", "broadband", "recharge", "phone bill",
              "mobile bill", "gas bill", "bill", "emi", "insurance"],
    "housing": ["rent", "maintenance", "society"],
    "shopping": ["shopping", "clothes", "shirt", "shoes", "amazon", "flipkart", "myntra", "gadget", "headphones",
                 "laptop", "phone case", "watch"],
    "entertainment": ["movie", "movies", "netflix", "spotify", "prime", "hotstar", "game", "games", "concert",
                      "subscription", "youtube premium"],
    "health": ["medicine", "medicines", "doctor", "hospital", "pharmacy", "clinic", "checkup", "dentist"],
    "fitness": ["gym", "yoga", "protein", "sports"],
    "education": ["book", "books", "course", "fees", "tuition", "college", "exam", "udemy", "stationery"],
    "travel": ["hotel", "trip", "travel", "booking", "airbnb", "holiday"],
    "gifts": ["gift", "gifts", "donation", "charity"],
    "personal": ["haircut", "salon", "laundry", "grooming"],
    # income
    "salary": ["salary", "paycheck", "stipend", "wages"],
    "freelance": ["freelance", "client", "project payment", "gig"],
    "investment": ["dividend", "interest", "returns", "mutual fund", "stocks", "sip"],
    "refund": ["refund", "cashback", "reimbursement"],
    "gift_received": ["birthday money", "pocket money"],
}
INCOME_CATEGORIES = {"salary", "freelance", "investment", "refund", "gift_received", "income"}

METHODS = [
    ("credit card", "card"), ("debit card", "card"), ("card", "card"), ("gpay", "upi"), ("google pay", "upi"),
    ("phonepe", "upi"), ("paytm", "upi"), ("upi", "upi"), ("cash", "cash"), ("net banking", "bank"),
    ("netbanking", "bank"), ("bank transfer", "bank"), ("neft", "bank"), ("imps", "bank"), ("wallet", "wallet"),
]

_EXPENSE_VERBS = r"spent|spend|paid|pay|bought|buy|purchased|ordered|gave|lost|expense|expenses|wasted"
_INCOME_VERBS = r"received|receive|got|earned|earn|credited|income|salary came|was paid|got paid"
_TRANSFER_VERBS = r"transferred|transfer|moved|sent|deposited|saved|put"

_RECURRING_RE = re.compile(r"\b(every\s+month|monthly|each\s+month|every\s+week|weekly|each\s+week|every\s+day|daily)\b", re.I)


def guess_category(text: str, kind: str = "expense") -> str:
    t = " " + text.lower() + " "
    best = None
    for cat, words in CATEGORY_KEYWORDS.items():
        if kind == "expense" and cat in INCOME_CATEGORIES:
            continue
        if kind == "income" and cat not in INCOME_CATEGORIES:
            continue
        for w in words:
            if re.search(rf"\b{re.escape(w)}\b", t):
                if best is None or len(w) > best[1]:
                    best = (cat, len(w))
    if best:
        return best[0]
    return "income" if kind == "income" else "other"


def guess_method(text: str) -> Optional[str]:
    t = text.lower()
    for word, method in METHODS:
        if re.search(rf"\b{re.escape(word)}\b", t):
            return method
    return None


def _description(text: str) -> Optional[str]:
    """'spent 180 on coffee with friends via upi yesterday' -> 'coffee with friends'."""
    t = text.lower()
    m = re.search(r"\b(?:on|for|at|towards|to buy)\s+(.+)", t)
    desc = m.group(1) if m else ""
    if desc and not re.search(r"[a-z]{3,}", re.sub(r"\b(yesterday|today|rupees|rs|inr|via|using|upi|cash|card|gpay)\b", "", desc)):
        desc = ""  # "for 650 yesterday" carries no description
    if not desc:
        # "received 5000 salary" / "bought groceries for 650"
        stripped = re.sub(rf"\b({_EXPENSE_VERBS}|{_INCOME_VERBS}|{_TRANSFER_VERBS})\b", " ", t)
        stripped = _AMOUNT_RE.sub(" ", stripped)
        desc = stripped
    desc = re.sub(r"\b(via|using|through|by|with)\s+(credit card|debit card|card|upi|gpay|google pay|phonepe|paytm|cash|net ?banking|bank transfer|wallet)\b.*", "", desc)
    desc = re.sub(r"\b(yesterday|today|day before yesterday|\d+ days ago|last \w+day|on \w+day|every month|monthly|every week|weekly|daily|every day)\b", "", desc)
    desc = _AMOUNT_RE.sub(" ", desc)
    desc = re.sub(r"\b(i|my|me|the|a|an|some|just|rupees|rs|inr|from|of)\b", " ", desc)
    desc = re.sub(r"\s+(for|on|at|to|with|via|using)\s*$", "", desc.strip())
    desc = re.sub(r"[^\w\s&'-]", " ", desc)
    desc = re.sub(r"\s+", " ", desc).strip()
    return desc[:80] or None


def parse_transaction(text: str, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """
    "Spent ₹180 on coffee" -> {"kind": "expense", "amount": 180, "category": "food", ...}
    Returns a dict with 'missing' listing fields we still need (amount / what).
    """
    now = now or datetime.now()
    t = text.strip()
    low = t.lower()
    if re.search(r"\b(how much|what did|where did|show|list|delete|remove|edit|change|update|budget|report|summary)\b", low):
        return None

    kind = None
    if re.search(rf"^(?:i\s+)?(?:just\s+)?(?:have\s+)?({_TRANSFER_VERBS})\b", low) and re.search(
            r"\b(to|into)\s+(my\s+)?(savings|account|bank|wallet|fd|rd|mom|dad|\w+)\b", low):
        kind = "transfer"
    elif re.search(rf"\b({_INCOME_VERBS})\b", low) and not re.search(r"\b(spent|paid|bought)\b", low):
        kind = "income"
    elif re.search(rf"\b({_EXPENSE_VERBS})\b", low):
        kind = "expense"
    if kind is None:
        return None

    amount = parse_amount(t)
    if kind == "income" and amount is None and not re.search(r"\b(salary|income|payment|money)\b", low):
        return None
    if kind == "expense" and amount is None and not re.search(r"\b(spent|paid|bought|expense)\b", low):
        return None

    desc = _description(t)
    category = guess_category(t, "income" if kind == "income" else "expense")
    if kind == "transfer":
        category = "transfer"
    counterparty = None
    m = re.search(r"\b(?:to|from)\s+(mom|dad|mother|father|brother|sister|friend|[A-Z][a-z]+)\b", t)
    if m:
        counterparty = m.group(1)

    when = parse_day_reference(t, now) or now
    rec = _RECURRING_RE.search(low)
    frequency = None
    if rec:
        w = rec.group(1).lower()
        frequency = "monthly" if "month" in w else ("weekly" if "week" in w else "daily")

    missing = []
    if amount is None:
        missing.append("amount")
    if kind == "expense" and not desc and category == "other":
        missing.append("what")

    return {
        "kind": kind,
        "amount": amount,
        "category": category,
        "description": desc,
        "method": guess_method(t),
        "counterparty": counterparty,
        "occurred_at": when,
        "frequency": frequency,
        "missing": missing,
    }


# --------------------------------------------------------------------------- habits

# canonical habit name -> (default unit, default daily target, trigger regex)
HABIT_PATTERNS: List[Tuple[str, str, float, str]] = [
    ("Study", "hours", 2, r"\b(studied|study|studying|revised|revision|learned|learnt|learning)\b"),
    ("Coding", "hours", 2, r"\b(coded|coding|programmed|programming|code)\b"),
    ("Workout", "times", 1, r"\b(workout|worked out|exercise|exercised|gym|lifted|training session)\b"),
    ("Reading", "pages", 20, r"\b(read|reading)\b"),
    ("Meditation", "minutes", 10, r"\b(meditated|meditation|meditate)\b"),
    ("Running", "km", 3, r"\b(ran|run|running|jogged|jogging|jog)\b"),
    ("Walking", "km", 3, r"\b(walked|walk|walking)\b"),
    ("Water", "glasses", 8, r"\b(drank|drink|drinking)\b.*\b(water|glasses)\b|\bglasses of water\b"),
    ("Sleep", "hours", 7, r"\b(slept|sleep)\b"),
    ("Yoga", "minutes", 20, r"\b(yoga)\b"),
    ("Practice", "hours", 1, r"\b(practiced|practised|practice|practicing)\b"),
]

_UNIT_WORDS = {
    "hours": r"h|hr|hrs|hour|hours",
    "minutes": r"m|min|mins|minute|minutes",
    "pages": r"pages?|pgs?",
    "km": r"km|kms|kilometers?|kilometres?",
    "glasses": r"glasses|glass|cups?",
    "times": r"times|sets|reps|sessions?",
}


def _qty_unit(text: str) -> Tuple[Optional[float], Optional[str]]:
    t = text.lower()
    m = re.search(r"(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|half an?|half)\s*"
                  r"(h|hr|hrs|hours?|m|min|mins|minutes?|pages?|pgs?|km|kms|kilomet(?:er|re)s?|glasses|glass|cups?|times|sets|reps|sessions?)\b", t)
    if not m:
        m2 = re.search(r"\b(\d+(?:\.\d+)?)\b", t)
        return (float(m2.group(1)), None) if m2 else (None, None)
    raw = m.group(1)
    qty = 0.5 if raw.startswith("half") else (float(raw) if re.match(r"\d", raw) else float(_WORD_NUMBERS.get(raw, 1)))
    unit_raw = m.group(2)
    for unit, rx in _UNIT_WORDS.items():
        if re.fullmatch(rx, unit_raw):
            return qty, unit
    return qty, None


def convert_units(qty: float, from_unit: Optional[str], to_unit: str) -> float:
    if not from_unit or from_unit == to_unit:
        return qty
    if from_unit == "minutes" and to_unit == "hours":
        return round(qty / 60, 2)
    if from_unit == "hours" and to_unit == "minutes":
        return qty * 60
    return qty


# Content-operation context that must never be parsed as a reading log:
# "mark as read", "mark them read", "mark unread", "read receipts", or email /
# inbox / message / clipboard / screen nouns anywhere near "read" (e.g. the
# desktop commands "read my emails", "read my clipboard"). Without this guard,
# the voice command "mark emails from 23, 24 and 25th December as read"
# matched the Reading habit and logged the date number as pages read
# (observed 2026-12-25).
_EMAIL_CONTEXT_RE = re.compile(
    r"\b(emails?|gmails?|inboxes?|mails?|messages?|notifications?|labels?|unread|clipboards?|screenshots?|screens?)\b"
    r"|\bmark\w*\b[^.;?!]{0,40}\bread\b"
    r"|\bread\b[^.;?!]{0,20}\breceipts?\b"
)
_READ_TRIGGER_WORDS = {"read", "reading"}


def parse_habit_log(text: str, known_habits: Optional[List[Dict[str, Any]]] = None) -> Optional[Dict[str, Any]]:
    """
    "Studied for 2 hours" -> {"habit": "Study", "amount": 2, "unit": "hours"}
    "Completed my workout" -> {"habit": "Workout", "amount": 1, "unit": "times"}
    Custom habits match by their name or keywords.
    """
    low = text.lower().strip()
    if re.search(r"\b(how many|how much|how long|did i|show|streak|status|create habit|add habit|new habit|remind|spent|paid|\?)", low):
        return None
    if not re.search(r"\b(i|did|done|completed|finished|today|for|just|went|had|my)\b|^\w+ed\b|\d", low):
        return None

    # custom habits first (exact name / keyword)
    for h in known_habits or []:
        words = [h["name"].lower()] + [k.strip().lower() for k in (h.get("keywords") or "").split(",") if k.strip()]
        if any(w and re.search(rf"\b{re.escape(w)}\b", low) for w in words):
            if _EMAIL_CONTEXT_RE.search(low) and _READ_TRIGGER_WORDS & set(words):
                continue  # "mark as read"-style email command, not a reading log
            qty, unit = _qty_unit(low)
            amount = convert_units(qty, unit, h["unit"]) if qty is not None else (1.0 if h["unit"] == "times" else None)
            return {"habit": h["name"], "amount": amount, "unit": h["unit"], "known": True}

    for name, unit, target, rx in HABIT_PATTERNS:
        if re.search(rx, low):
            if name == "Reading" and _EMAIL_CONTEXT_RE.search(low):
                continue  # email operation ("mark as read"), not a reading log
            qty, qunit = _qty_unit(low)
            if name == "Practice":
                m = re.search(r"\bpractic\w*\s+(?:my\s+|the\s+)?([a-z]+)", low)
                if m and m.group(1) not in ("for", "today"):
                    name = f"{m.group(1).capitalize()} practice"
            if qty is None:
                if unit in ("times",) or re.search(r"\b(completed|finished|done|did)\b", low):
                    qty, qunit = 1.0, "times"
                else:
                    return {"habit": name, "amount": None, "unit": unit, "known": False, "default_target": target}
            if unit == "times" and qunit in ("minutes", "hours"):
                unit = qunit
            amount = convert_units(qty, qunit, unit)
            if qunit == "times" and unit != "times":
                amount = 1.0 if unit == "times" else None
                if amount is None:
                    return {"habit": name, "amount": None, "unit": unit, "known": False, "default_target": target}
            return {"habit": name, "amount": amount, "unit": unit, "known": False, "default_target": target}
    return None


def parse_habit_create(text: str) -> Optional[Dict[str, Any]]:
    """'create habit drink water 8 glasses daily at 9am' / 'add a habit: meditate 10 minutes every day'."""
    low = text.lower().strip()
    m = re.match(r"^(?:create|add|new|start|track)\s+(?:a\s+)?(?:new\s+)?habit[:\s]+(?:to\s+|of\s+)?(.+)$", low)
    if not m:
        return None
    body = m.group(1)
    reminder = None
    rm = re.search(r"\b(?:at|remind me at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", body)
    if rm:
        h, mi, ap = int(rm.group(1)), int(rm.group(2) or 0), rm.group(3)
        if ap == "pm" and h < 12:
            h += 12
        if ap == "am" and h == 12:
            h = 0
        reminder = f"{h:02d}:{mi:02d}"
        body = body[:rm.start()] + body[rm.end():]
    qty, unit = _qty_unit(body)
    name = re.sub(r"(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|pages?|km|kms|glasses|glass|cups?|times|sets|reps)\b", " ", body)
    name = re.sub(r"\b(daily|every\s*day|each\s*day|per\s*day|a\s*day|for)\b", " ", name)
    name = re.sub(r"\s+", " ", name).strip(" :,-.")
    if not name:
        return None
    return {"name": name[:1].upper() + name[1:60], "unit": unit or "times", "daily_target": qty or 1.0,
            "reminder_time": reminder}


# --------------------------------------------------------------------------- journal

JOURNAL_CATEGORIES = {
    "achievement": r"\b(finished|completed|achieved|won|got selected|passed|cleared|shipped|launched|promoted|proud|nailed|went (?:really |very |so )?well|success|successful|milestone)\b",
    "mood": r"\b(feel|feeling|felt|happy|sad|tired|stressed|anxious|excited|angry|bored|lonely|grateful)\b",
    "idea": r"\b(idea|what if|maybe i should|i could build|brainstorm)\b",
    "work": r"\b(meeting|client|project|deploy|office|manager|sprint|deadline|interview|standup)\b",
    "health": r"\b(sick|headache|fever|doctor|pain|cold|cough|injury)\b",
    "learning": r"\b(learned|learnt|studied|course|tutorial|lecture|class)\b",
    "social": r"\b(friend|friends|family|mom|dad|party|dinner with|met)\b",
}
MOODS = {
    "great": r"\b(great|awesome|amazing|fantastic|excited|proud)\b",
    "good": r"\b(happy|good|nice|productive|grateful|relaxed)\b",
    "low": r"\b(sad|tired|lonely|bored|low|down)\b",
    "stressed": r"\b(stressed|anxious|worried|angry|frustrated|overwhelmed)\b",
}
_STOP = set("""a an the and or but so to of in on at for with from by about as is are was were be been being i me my mine
we our you your he she it they them this that these those today yesterday just really very some any all into out up down
over after before then than also too had have has do did done not no yes can could would should will shall may might
got get going went went made make like""".split())


def parse_journal(text: str) -> Optional[Dict[str, Any]]:
    """'note: met the client, demo went well' / 'dear diary ...' / 'journal ...' / 'log that I ...'."""
    m = re.match(r"^\s*(?:note|journal|diary|dear diary|log|jot down|write down|add (?:a )?note|add to (?:my )?journal)"
                 r"(?:\s+that)?\s*[:,-]?\s+(.+)$", text, re.I | re.S)
    if not m:
        m = re.match(r"^\s*(?:today i|i feel|i'm feeling|i am feeling|feeling)\b(.+)$", text, re.I | re.S)
        if not m:
            return None
        body = text.strip()
    else:
        body = m.group(1).strip()
    if len(body) < 3:
        return None
    low = body.lower()
    category = "note"
    for cat, rx in JOURNAL_CATEGORIES.items():
        if re.search(rx, low):
            category = cat
            break
    mood = None
    for name, rx in MOODS.items():
        if re.search(rx, low):
            mood = name
            break
    words = [w for w in re.findall(r"[a-z][a-z0-9+#.-]{2,}", low) if w not in _STOP]
    seen: List[str] = []
    for w in words:
        if w not in seen:
            seen.append(w)
    return {"text": body[:1:].upper() + body[1:], "category": category, "mood": mood, "topics": ",".join(seen[:6])}


# --------------------------------------------------------------------------- goals

def parse_goal(text: str, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """
    'set a goal to save ₹10,000 by march' -> savings goal
    'goal: study 3 hours daily'            -> habit_daily goal
    'new goal learn React'                 -> milestones goal
    """
    now = now or datetime.now()
    m = re.match(r"^\s*(?:set|create|add|new|make)?\s*(?:a\s+|my\s+)?(?:new\s+)?goal\s*(?:to|:|-|of|is)?\s*(.+)$", text, re.I)
    if not m:
        m = re.match(r"^\s*i want to (save .+|study .+ (?:daily|every day|a day).*)$", text, re.I)
        if not m:
            return None
    body = m.group(1).strip().rstrip(".")
    low = body.lower()
    deadline = None
    dm = re.search(r"\b(?:by|before|until|in)\s+(jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|\d+\s+(?:months?|weeks?|days?)|end of (?:the )?(?:month|year))\b", low)
    if dm:
        tok = dm.group(1)
        if tok[:3] in _MONTHS:
            month = _MONTHS[tok[:3]]
            year = now.year + (1 if month < now.month else 0)
            nxt = datetime(year, month, 1) + timedelta(days=32)
            deadline = nxt.replace(day=1) - timedelta(days=1)
        elif tok.startswith("end of"):
            if "year" in tok:
                deadline = datetime(now.year, 12, 31)
            else:
                deadline = (now.replace(day=1) + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        else:
            n, unit = re.match(r"(\d+)\s+(\w+)", tok).groups()
            days = int(n) * (30 if unit.startswith("month") else 7 if unit.startswith("week") else 1)
            deadline = now + timedelta(days=days)
        body = re.sub(re.escape(dm.group(0)), "", body, flags=re.I).strip()
        low = body.lower()
        if deadline:
            deadline = deadline.replace(hour=23, minute=59, second=0, microsecond=0)

    if re.search(r"\bsave\b", low):
        amount = parse_amount(body)
        if amount:
            return {"kind": "savings", "title": f"Save {fmt_money(amount)}", "target": amount, "unit": "₹",
                    "deadline": deadline}
    hm = parse_habit_log(re.sub(r"\b(daily|every day|a day|per day|each day)\b", "", body) + " today")
    if hm and hm.get("amount") and re.search(r"\b(daily|every day|a day|per day|each day)\b", low):
        return {"kind": "habit_daily", "title": f"{hm['habit']} {hm['amount']:g} {hm['unit']} daily",
                "target": hm["amount"], "unit": hm["unit"], "habit": hm["habit"], "deadline": deadline}
    if hm and hm.get("amount") and re.search(r"\b(total|in all|altogether)\b", low):
        return {"kind": "habit_total", "title": f"{hm['habit']} {hm['amount']:g} {hm['unit']} total",
                "target": hm["amount"], "unit": hm["unit"], "habit": hm["habit"], "deadline": deadline}
    title = body[:1].upper() + body[1:120]
    return {"kind": "milestones", "title": title, "target": None, "unit": None, "deadline": deadline}


def parse_milestones(text: str) -> Optional[Tuple[str, List[str]]]:
    """'break learn react into: basics, hooks, router and a project' -> ('learn react', [...])."""
    m = re.match(r"^\s*(?:break|split|divide)\s+(?:my\s+|the\s+)?(.+?)\s+(?:goal\s+)?into\s*:?\s*(.+)$", text, re.I)
    if not m:
        m2 = re.match(r"^\s*add\s+(?:a\s+)?milestones?\s+(.+?)\s+(?:to|for)\s+(?:my\s+|the\s+)?(.+?)(?:\s+goal)?$", text, re.I)
        if not m2:
            return None
        return m2.group(2).strip(), [s.strip() for s in re.split(r",|\band\b|;", m2.group(1)) if s.strip()]
    parts = [s.strip(" .") for s in re.split(r",|\band\b|;|\n", m.group(2)) if s.strip(" .")]
    return m.group(1).strip(), [re.sub(r"^(a|an|the)\s+", "", p, flags=re.I) for p in parts][:20]


# --------------------------------------------------------------------------- confirmations

YES_RE = re.compile(r"^\s*(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|do it|go ahead|please do|y|correct|right)\b[.! ]*$", re.I)
NO_RE = re.compile(r"^\s*(no|nope|nah|cancel|stop|don't|do not|never ?mind|n|wait)\b[.! ]*$", re.I)


def is_yes(text: str) -> bool:
    return bool(YES_RE.match(text or ""))


def is_no(text: str) -> bool:
    return bool(NO_RE.match(text or ""))
