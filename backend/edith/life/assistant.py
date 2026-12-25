"""
Conversational front door for the life tracker.

handle(text, ctx_key) understands money / habits / tasks & reminders / journal / goals / memory
messages, keeps short-term context per conversation (follow-ups, clarifications, confirmations)
and returns {"reply": markdown, "speech": short spoken line, "kind": ..., "data": ...} or None
when the message is not about personal tracking (so the LLM handles it).
"""

from __future__ import annotations

import re
import time
from datetime import datetime
from typing import Any, Dict, Optional

from loguru import logger

from edith.life import parser as P
from edith.life import services as S
from edith.life.task_polish import polish_task_title

_CTX: Dict[str, Dict[str, Any]] = {}
_CTX_TTL = 15 * 60

_LAST_WORDS = r"(?:last|latest|previous|recent|that|this)"
_ENTITY_WORDS = r"(expense|transaction|payment|income|entry|spend|spending|purchase|log|habit log|journal entry|note|goal|task|reminder|memory)"


def _ctx(key: str) -> Dict[str, Any]:
    c = _CTX.get(key)
    if not c or time.time() - c.get("_t", 0) > _CTX_TTL:
        c = {}
        _CTX[key] = c
    c["_t"] = time.time()
    return c


def reset_context(key: Optional[str] = None) -> None:
    if key is None:
        _CTX.clear()
    else:
        _CTX.pop(key, None)


def _r(reply: str, kind: str, data: Any = None, speech: Optional[str] = None) -> Dict[str, Any]:
    plain = re.sub(r"[*_`#>]", "", reply)
    plain = re.sub(r"^\s*[-•]\s*", "", plain, flags=re.M).replace("\n", " ")
    return {"reply": reply, "speech": speech or plain[:300], "kind": kind, "data": data}


def _norm(text: str) -> str:
    t = (text or "").strip()
    t = re.sub(r"^(hey|hi|ok|okay)\s+(edith|bulbasaur)[,!.\s]+", "", t, flags=re.I)
    t = re.sub(r"^(please|can you|could you|pls)\s+", "", t, flags=re.I)
    return t.strip()


# =========================================================================== entry point

async def handle(text: str, ctx_key: str = "default", source: str = "chat") -> Optional[Dict[str, Any]]:
    from edith.core.features import features

    if not features.enabled("life_tracker"):
        return None
    t = _norm(text)
    if not t or len(t) > 600:
        return None
    low = t.lower().rstrip("?!. ")
    ctx = _ctx(ctx_key)
    try:
        res = await _pending(t, low, ctx, source)
        if res:
            return res
        for fn in (_memory, _journal_add, _summary, _undo_delete_edit, _budget, _money_query, _follow_up,
                   _reminder, _task, _goal, _habit_admin, _habit_query, _journal_query, _habit_log, _transaction,
                   _task_done_by_title):
            res = await fn(t, low, ctx, source)
            if res:
                return res
    except Exception as e:
        logger.exception(f"life assistant failed on '{t}': {e}")
        return _r("Sorry, I couldn't save that just now. Nothing was changed. Could you try once more?", "error")
    return None


# =========================================================================== pending (clarify / confirm)

async def _pending(t: str, low: str, ctx: Dict[str, Any], source: str) -> Optional[Dict[str, Any]]:
    p = ctx.get("pending")
    if not p:
        return None
    if p["type"] == "confirm_task":
        if P.is_yes(low):
            ctx.pop("pending", None)
            when = datetime.fromisoformat(p["when"]) if p.get("when") else None
            task = await S.create_task_with_reminder(
                p["title"],
                when,
                priority=p.get("priority", "medium"),
                recurrence=p.get("recurrence"),
            )
            ctx["last_created"] = {"type": "task", "id": task["id"], "label": f"the task \"{p['title']}\""}
            due = f", due {_when_words(when)}" if when else ""
            return _r(
                f"Added **{p['title']}** ({p.get('priority', 'medium')} priority{due}).",
                "task",
                task,
                speech=f"Added {p['title']}.",
            )
        if P.is_no(low):
            ctx.pop("pending", None)
            return _r("Okay, I didn't add that task.", "cancelled")
        # Treat reply as an edited wording: re-polish and ask to confirm again
        cleaned_edit = polish_task_title(re.sub(r"^(?:change|edit|make|rename)\s+(?:it\s+)?(?:to\s+)?", "", t, flags=re.I))
        if cleaned_edit and len(cleaned_edit.split()) <= 14:
            p["title"] = cleaned_edit
            when = datetime.fromisoformat(p["when"]) if p.get("when") else None
            due = f", due {_when_words(when)}" if when else ""
            return _r(
                f"Updated preview: **{cleaned_edit}** ({p.get('priority', 'medium')} priority{due}). Add it? Say **yes**, **no**, or edit again.",
                "confirm",
                {"action": "confirm_task", "title": cleaned_edit, "priority": p.get("priority", "medium")},
                speech=f"Should I add {cleaned_edit}? Yes or no?",
            )
        ctx.pop("pending", None)
        return None
    if p["type"] == "confirm":
        if P.is_yes(low):
            ctx.pop("pending", None)
            return await _execute_confirmed(p, ctx)
        if P.is_no(low):
            ctx.pop("pending", None)
            return _r("Okay, I left it as it is.", "cancelled")
        ctx.pop("pending", None)  # moved on to something else
        return None
    if p["type"] == "tx_amount":
        amount = P.parse_amount(t)
        if amount is None:
            m = re.fullmatch(r"(?:it was|that was|about|around)?\s*(\d+(?:\.\d+)?)", low)
            amount = float(m.group(1)) if m else None
        if amount is None:
            if P.is_no(low):
                ctx.pop("pending", None)
                return _r("No problem, I didn't log it.", "cancelled")
            ctx.pop("pending", None)
            return None
        ctx.pop("pending", None)
        tx = p["tx"]
        tx["amount"] = amount
        return await _save_tx(tx, ctx, source)
    if p["type"] == "tx_what":
        if P.is_no(low):
            ctx.pop("pending", None)
            return _r("No problem, I didn't log it.", "cancelled")
        if len(low.split()) > 8 or re.search(r"\b(how|what|why|when|where|who)\b", low):
            ctx.pop("pending", None)
            return None
        ctx.pop("pending", None)
        tx = p["tx"]
        what = re.sub(r"^(it was |that was |for |on )", "", low).strip()
        tx["description"] = what[:80]
        tx["category"] = P.guess_category(what, "income" if tx["kind"] == "income" else "expense")
        return await _save_tx(tx, ctx, source)
    if p["type"] == "reminder_time":
        when, _rest = P.parse_when(t, datetime.now())
        ctx.pop("pending", None)
        if not when:
            if P.is_no(low):
                return _r("Okay, no reminder.", "cancelled")
            return None
        task = await S.create_task_with_reminder(p["title"], when, recurrence=p.get("recurrence"))
        ctx["last_created"] = {"type": "task", "id": task["id"], "label": p["title"]}
        return _r(f"Done. I'll remind you to **{p['title']}** {_when_words(when)}.", "reminder", task,
                  speech=f"Done. I'll remind you {_when_words(when)}.")
    ctx.pop("pending", None)
    return None


async def _execute_confirmed(p: Dict[str, Any], ctx: Dict[str, Any]) -> Dict[str, Any]:
    action, args = p["action"], p["args"]
    if action == "delete_tx":
        ok = await S.delete_transaction(args["id"])
        return _r(f"Deleted {p['label']}." if ok else "I couldn't find that entry any more.", "deleted")
    if action == "update_tx":
        tx = await S.update_transaction(args["id"], **args["changes"])
        return _r(f"Updated: {S.tx_label(tx)} ({tx['category']})." if tx else "I couldn't find that entry any more.", "updated", tx)
    if action == "delete_habit_log":
        ok = await S.delete_habit_log(args["id"])
        return _r(f"Removed {p['label']}." if ok else "That log is already gone.", "deleted")
    if action == "delete_journal":
        ok = await S.delete_journal(args["id"])
        return _r("Deleted that journal entry." if ok else "That entry is already gone.", "deleted")
    if action == "delete_goal":
        ok = await S.delete_goal(args["id"])
        return _r(f"Deleted the goal **{p['label']}**." if ok else "That goal is already gone.", "deleted")
    if action == "delete_task":
        from edith.memory.database import get_async_session
        from edith.memory.models import Task
        async with get_async_session() as s:
            task = await s.get(Task, args["id"])
            if task:
                await s.delete(task)
                await s.commit()
        return _r(f"Deleted the task **{p['label']}**." if task else "That task is already gone.", "deleted")
    if action == "forget":
        ok = await S.forget(args["id"])
        return _r("Forgotten." if ok else "I don't have that saved any more.", "deleted")
    if action == "delete_habit":
        ok = await S.delete_habit(args["id"])
        return _r(f"Deleted the habit **{p['label']}** and its history." if ok else "That habit is already gone.", "deleted")
    return _r("Done.", "ok")


def _ask_confirm(ctx: Dict[str, Any], action: str, args: Dict[str, Any], label: str, question: str) -> Dict[str, Any]:
    ctx["pending"] = {"type": "confirm", "action": action, "args": args, "label": label}
    return _r(question + " Say **yes** to confirm or **no** to keep it.", "confirm",
              {"action": action, "label": label}, speech=re.sub(r"[*_`]", "", question) + " Yes or no?")


# =========================================================================== memory

async def _memory(t, low, ctx, source):
    m = re.match(r"^(?:please\s+)?remember\s+(?:that\s+)?(?!to\b)(.{4,})$", t, re.I)
    if m and not re.match(r"^remember\s+me\b", low):
        mem = await S.remember(m.group(1).strip().rstrip("."))
        ctx["last_created"] = {"type": "memory", "id": mem["id"], "label": mem["text"]}
        return _r(f"Got it, I'll remember that: _{mem['text']}_.", "memory", mem, speech="Got it, I'll remember that.")
    if re.search(r"\bwhat do you (remember|know) about me\b|\bwhat have you remembered\b|\bmy (saved )?memories\b", low):
        mems = await S.list_memories(20)
        if not mems:
            return _r("I haven't been asked to remember anything yet. Say \"remember that …\" any time.", "memory", [])
        return _r("Here's what you asked me to remember:\n" + "\n".join(f"- {x['text']}" for x in mems), "memory", mems,
                  speech=f"I remember {len(mems)} things. They're on screen.")
    m = re.match(r"^forget\s+(?:that\s+|about\s+)?(.+)$", low)
    if m:
        mem = await S.find_memory(m.group(1))
        if not mem:
            return _r("I couldn't find a saved memory like that.", "memory")
        return _ask_confirm(ctx, "forget", {"id": mem["id"]}, mem["text"], f"Forget \"{mem['text']}\"?")
    return None


# =========================================================================== journal

async def _journal_add(t, low, ctx, source):
    parsed = P.parse_journal(t)
    if not parsed:
        return None
    if not re.match(r"^\s*(note|journal|diary|dear diary|log|jot down|write down|add (a )?note|add to (my )?journal)", low):
        # free-form "today I ..." / "I feel ..." only if it doesn't look like a tracked activity
        if P.parse_habit_log(t) or P.parse_transaction(t):
            return None
    e = await S.add_journal(parsed["text"], parsed["category"], parsed["topics"], parsed["mood"], source=source)
    ctx["last_created"] = {"type": "journal", "id": e["id"], "label": "journal entry"}
    mood = f" Mood: {e['mood']}." if e.get("mood") else ""
    return _r(f"Saved to your journal under **{e['category']}**.{mood}", "journal", e, speech="Saved to your journal.")


async def _journal_query(t, low, ctx, source):
    m = (re.search(r"\bwhat did i (?:write|note|say) about (.+)", low)
         or re.search(r"\b(?:search|find|look up)\s+(?:in\s+)?(?:my\s+)?(?:journal|notes|diary)\s+(?:for\s+|about\s+)?(.+)", low)
         or re.search(r"\bwhen did i (?:last )?(?:mention|write about|note) (.+)", low))
    if m:
        hits = await S.search_journal(m.group(1))
        ctx["last_query"] = {"type": "journal_search", "q": m.group(1)}
        if not hits:
            return _r(f"I couldn't find anything in your journal about \"{m.group(1)}\".", "journal_search", [])
        lines = [f"- **{datetime.fromisoformat(h['entry_date']).strftime('%d %b')}** ({h['category']}): {h['text'][:160]}" for h in hits[:6]]
        return _r(f"Found {len(hits)} entr{'y' if len(hits) == 1 else 'ies'}:\n" + "\n".join(lines), "journal_search", hits,
                  speech=f"I found {len(hits)} entries. The latest says: {hits[0]['text'][:120]}")
    if re.search(r"\b(show|list|read|open)\s+(?:me\s+)?(?:my\s+)?(journal|notes|diary)\b", low):
        period = P.detect_period(low) or "week"
        start, end, label = P.period_range(period, datetime.now())
        entries = await S.list_journal(start, end, limit=20)
        if not entries:
            return _r(f"No journal entries {label} yet. Start one with \"note: …\".", "journal_list", [])
        lines = [f"- **{datetime.fromisoformat(e['entry_date']).strftime('%a %d %b, %H:%M')}** · {e['category']}: {e['text'][:160]}" for e in entries]
        return _r(f"Your journal {label}:\n" + "\n".join(lines), "journal_list", entries,
                  speech=f"You have {len(entries)} entries {label}.")
    return None


# =========================================================================== summaries

async def _summary(t, low, ctx, source):
    if re.search(r"\b(summari[sz]e|summary|recap|review)\b.*\b(day|today|week|month)\b|\bwhat did i (do|achieve|get done)\b|\b(daily|weekly|monthly) (summary|report|recap|review)\b|\bhow was my (day|week)\b", low) \
            and not re.search(r"\b(expense|spending|money|habit)\b", low):
        period = P.detect_period(low) or "today"
        if period == "yesterday":
            period = "today"
        s = await S.build_summary(period)
        ctx["last_query"] = {"type": "summary", "period": period}
        return _r(s["text"], "summary", s, speech=s["text"].split("\n")[0] + " " + " ".join(
            re.sub(r"^- ", "", x) for x in s["text"].split("\n")[1:3]))
    return None


# =========================================================================== delete / edit / undo

async def _undo_delete_edit(t, low, ctx, source):
    if re.fullmatch(r"undo( that| it| the last one)?", low):
        lc = ctx.get("last_created")
        if not lc:
            return _r("There's nothing recent for me to undo.", "undo")
        action = {"transaction": "delete_tx", "habit_log": "delete_habit_log", "journal": "delete_journal",
                  "goal": "delete_goal", "task": "delete_task", "memory": "forget"}.get(lc["type"])
        if not action:
            return _r("I can't undo that one, sorry.", "undo")
        return _ask_confirm(ctx, action, {"id": lc["id"]}, lc["label"], f"Undo {lc['label']}?")

    m = re.match(rf"^(?:delete|remove|erase|cancel)\s+(?:the\s+|my\s+)?({_LAST_WORDS}\s+)?(.*?)\s*{_ENTITY_WORDS}?$", low)
    if m and (m.group(1) or m.group(3) or m.group(2)):
        what = (m.group(2) or "").strip()
        entity = m.group(3) or ""
        if entity in ("goal",) or (what and entity == "" and await S.find_goal(what) and "goal" in low):
            g = await S.find_goal(what)
            if g:
                return _ask_confirm(ctx, "delete_goal", {"id": g["id"]}, g["title"], f"Delete the goal **{g['title']}** and its milestones?")
        if entity in ("task", "reminder"):
            task = await S.find_task(what) if what else None
            if task:
                return _ask_confirm(ctx, "delete_task", {"id": task["id"]}, task["title"], f"Delete the task **{task['title']}**?")
            return _r("I couldn't find a pending task like that.", "delete")
        if entity in ("journal entry", "note"):
            entries = await S.search_journal(what) if what else await S.list_journal(limit=1)
            if entries:
                e = entries[0]
                return _ask_confirm(ctx, "delete_journal", {"id": e["id"]}, "journal entry",
                                    f"Delete the journal entry \"{e['text'][:80]}\"?")
            return _r("I couldn't find that journal entry.", "delete")
        if entity == "habit log" or (entity == "log" and what):
            h = await S.find_habit(what) if what else None
            if h:
                from edith.memory.database import get_async_session
                from edith.life.models import HabitLog
                from sqlalchemy import select
                async with get_async_session() as s:
                    log = (await s.execute(select(HabitLog).where(HabitLog.habit_id == h["id"])
                                           .order_by(HabitLog.logged_at.desc()).limit(1))).scalar_one_or_none()
                if log:
                    label = f"{h['name']} {log.amount:g} {h['unit']} log"
                    return _ask_confirm(ctx, "delete_habit_log", {"id": log.id}, label, f"Remove the last **{label}**?")
            return _r("I couldn't find that habit log.", "delete")
        if re.search(r"\bhabit\b", low):
            h = await S.find_habit(re.sub(r"\bhabit\b", "", what).strip())
            if h:
                return _ask_confirm(ctx, "delete_habit", {"id": h["id"]}, h["name"], f"Delete the habit **{h['name']}** and all its logs?")
        if entity in ("expense", "transaction", "payment", "income", "entry", "spend", "spending", "purchase", "") :
            kind = "income" if entity == "income" else ("expense" if entity in ("expense", "spend", "spending", "purchase") else None)
            if not entity and not m.group(1):
                return None
            tx = await S.last_transaction(what or None, kind)
            if not tx:
                return _r("I couldn't find a matching entry.", "delete")
            return _ask_confirm(ctx, "delete_tx", {"id": tx["id"]}, S.tx_label(tx), f"Delete **{S.tx_label(tx)}**?")

    m = re.match(rf"^(?:change|edit|update|correct|fix|make)\s+(?:the\s+|my\s+)?({_LAST_WORDS}\s+)?(.*?)\s*"
                 rf"(expense|transaction|payment|income|entry|purchase)?\s*(amount|category|method|description)?\s+(?:to|as|into)\s+(.+)$", low)
    if m and (m.group(1) or m.group(3)) and not re.search(r"\b(task|reminder)\b", low):
        what, kind_word, field, value = (m.group(2) or "").strip(), m.group(3), m.group(4), m.group(5).strip()
        kind = "income" if kind_word == "income" else ("expense" if kind_word in ("expense", "purchase") else None)
        tx = await S.last_transaction(what or None, kind)
        if not tx:
            return _r("I couldn't find a matching entry to change.", "edit")
        changes: Dict[str, Any] = {}
        amount = P.parse_amount(value)
        if field in (None, "amount") and amount is not None and not re.search(r"[a-z]{3,}", re.sub(r"rs|inr|rupees", "", value)):
            changes["amount"] = amount
        elif field == "method":
            changes["method"] = P.guess_method(value) or value[:30]
        elif field == "description":
            changes["description"] = value[:80]
        else:
            cat = value if value in P.CATEGORY_KEYWORDS else P.guess_category(value, tx["kind"])
            changes["category"] = cat if cat != "other" else value[:40]
        desc = ", ".join(f"{k} → {P.fmt_money(v) if k == 'amount' else v}" for k, v in changes.items())
        return _ask_confirm(ctx, "update_tx", {"id": tx["id"], "changes": changes}, S.tx_label(tx),
                            f"Change **{S.tx_label(tx)}**: {desc}?")
    return None


# =========================================================================== budgets

async def _budget(t, low, ctx, source):
    m = re.search(r"\b(?:set|make|create|update)\s+(?:a\s+|my\s+)?(?:monthly\s+)?budget\s+(?:of\s+|to\s+)?(.+)", low) \
        or re.search(r"^(?:monthly\s+)?budget\s+(?:for\s+)?(.+)", low)
    if m and P.parse_amount(m.group(1)):
        body = m.group(1)
        amount = P.parse_amount(body)
        cm = re.search(r"\b(?:for|on)\s+([a-z ]+?)(?:\s+(?:per|a|each)\s+month|\s+monthly)?$", body) or \
            re.match(r"^([a-z ]+?)\s+(?:₹|rs|inr)?\s*\d", body)
        category = "total"
        if cm:
            word = cm.group(1).strip()
            category = word if word in P.CATEGORY_KEYWORDS else P.guess_category(word)
            if category == "other":
                category = word[:40]
        b = await S.set_budget(category, amount)
        name = "overall monthly budget" if category == "total" else f"monthly {category} budget"
        status = [x for x in await S.budget_status() if x["category"] == category]
        extra = f" You've used {P.fmt_money(status[0]['spent'])} so far ({status[0]['percent']:.0f}%)." if status else ""
        return _r(f"Set your {name} to **{P.fmt_money(amount)}**.{extra}", "budget", b)
    if re.search(r"\b(budget status|how'?s my budget|am i over (my )?budget|budget left|remaining budget|my budgets?)\b", low):
        bs = await S.budget_status()
        if not bs:
            return _r("You haven't set a budget yet. Try \"set monthly budget 20000\" or \"budget 3000 for food\".", "budget", [])
        lines = [f"- **{'Overall' if b['category'] == 'total' else b['category'].title()}**: {P.fmt_money(b['spent'])} of "
                 f"{P.fmt_money(b['limit'])} ({b['percent']:.0f}%) · {P.fmt_money(b['remaining'])} left" for b in bs]
        return _r("Budgets this month:\n" + "\n".join(lines), "budget", bs)
    return None


# =========================================================================== money queries

def _category_in(low: str) -> Optional[str]:
    m = re.search(r"\b(?:on|for)\s+([a-z ]{3,30}?)(?:\s+(?:today|yesterday|this|last|so far|in)\b|$)", low)
    if not m:
        return None
    word = m.group(1).strip()
    if word in ("me", "it", "that", "this", "the"):
        return None
    if word in P.CATEGORY_KEYWORDS:
        return word
    cat = P.guess_category(word)
    return cat if cat != "other" else None


async def _money_query(t, low, ctx, source):
    period = P.detect_period(low)
    if re.search(r"\bwhere did i spend (the )?most\b|\b(top|biggest|highest) (spending|expense) (category|categories)\b|\bwhat did i spend (the )?most on\b", low):
        return await _answer_money({"type": "top_category", "period": period or "month"}, ctx)
    if re.search(r"\bhow much (did|have) i (spend|spent)\b|\btotal (spend|spending|expenses?)\b|\bmy (spending|expenses)( today| this| last| so far|$)|\bspent so far\b|\bexpense report\b|\bspending report\b", low):
        return await _answer_money({"type": "spend", "period": period or "today", "category": _category_in(low)}, ctx)
    if re.search(r"\bhow much (did|have) i (earn|earned|receive|received|get|got|make|made)\b|\bmy income\b|\btotal income\b", low):
        return await _answer_money({"type": "income", "period": period or "month"}, ctx)
    if re.search(r"\b(my balance|remaining balance|how much (money )?(do i have|is) left|net savings|what'?s left this month|balance this month)\b", low):
        return await _answer_money({"type": "balance", "period": period or "month"}, ctx)
    m = re.search(r"\b(?:show|list|find|search)\s+(?:me\s+)?(?:all\s+)?(?:my\s+)?(?:transactions|expenses|payments|spending|income|purchases)"
                  r"(?:\s+(?:for|with|on|about|containing)\s+(.+?))?(?:\s+(today|yesterday|this week|last week|this month|last month))?$", low)
    if m:
        return await _answer_money({"type": "list", "period": period or ("all" if m.group(1) else "week"),
                                    "query": (m.group(1) or "").strip() or None,
                                    "kind": "income" if "income" in low else ("expense" if re.search(r"expenses|spending|purchases|payments", low) else None)}, ctx)
    if re.search(r"\b(monthly|weekly|daily) (expense |money |spending )?report\b|\bmoney report\b", low):
        p = "month" if "month" in low else "week" if "week" in low else "today"
        return await _answer_money({"type": "spend", "period": p, "category": None, "report": True}, ctx)
    return None


async def _follow_up(t, low, ctx, source):
    m = re.match(r"^(?:and |ok |so )?(?:what|how) about\s+(.+)$|^and\s+(.+)$", low)
    lq = ctx.get("last_query")
    if not m or not lq:
        return None
    rest = (m.group(1) or m.group(2) or "").strip()
    q = dict(lq)
    period = P.detect_period(rest)
    changed = False
    if period:
        q["period"] = period
        changed = True
    if lq["type"] in ("spend", "top_category", "list"):
        word = re.sub(r"^(on|for|in)\s+", "", re.sub(r"\b(today|yesterday|this|last|week|month|year)\b", "", rest)).strip()
        if word:
            cat = word if word in P.CATEGORY_KEYWORDS else P.guess_category(word)
            if cat != "other":
                q["type"] = "spend"
                q["category"] = cat
                changed = True
    if lq["type"] in ("habit_total",):
        word = re.sub(r"\b(today|yesterday|this|last|week|month|year|on|for)\b", "", rest).strip()
        if word:
            hp = P.parse_habit_log(word + " 1 hours today")
            h = await S.find_habit(hp["habit"] if hp else word)
            if h:
                q["habit"] = h["name"]
                changed = True
    if not changed:
        return None
    if q["type"] in ("spend", "income", "balance", "top_category", "list"):
        return await _answer_money(q, ctx)
    if q["type"] == "habit_total":
        return await _answer_habit_total(q, ctx)
    if q["type"] == "summary":
        s = await S.build_summary(q["period"])
        ctx["last_query"] = q
        return _r(s["text"], "summary", s)
    return None


async def _answer_money(q: Dict[str, Any], ctx: Dict[str, Any]) -> Dict[str, Any]:
    ctx["last_query"] = q
    period = q.get("period") or "today"
    tot = await S.totals(period)
    label = tot["label"]
    if q["type"] == "top_category":
        if not tot["by_category"]:
            return _r(f"No spending recorded {label}.", "money_top", tot)
        top = tot["by_category"][:3]
        share = 100 * top[0]["amount"] / tot["expense"] if tot["expense"] else 0
        lines = [f"- **{c['category'].title()}**: {P.fmt_money(c['amount'])}" for c in top]
        return _r(f"You spent the most on **{top[0]['category']}** {label}: {P.fmt_money(top[0]['amount'])} "
                  f"({share:.0f}% of {P.fmt_money(tot['expense'])}).\n" + "\n".join(lines), "money_top", tot,
                  speech=f"Mostly on {top[0]['category']}: {P.fmt_money(top[0]['amount'])} {label}.")
    if q["type"] == "income":
        return _r(f"You received **{P.fmt_money(tot['income'])}** {label}.", "money_income", tot)
    if q["type"] == "balance":
        bs = [b for b in await S.budget_status() if b["category"] == "total"]
        extra = f" Your monthly budget has **{P.fmt_money(bs[0]['remaining'])}** left." if bs else ""
        return _r(f"{label.capitalize()}: received {P.fmt_money(tot['income'])}, spent {P.fmt_money(tot['expense'])}, "
                  f"so you're **{'up' if tot['net'] >= 0 else 'down'} {P.fmt_money(abs(tot['net']))}**.{extra}", "money_balance", tot)
    if q["type"] == "list":
        start, end, label = P.period_range(period, datetime.now())
        rows = await S.list_transactions(start, end, kind=q.get("kind"), query=q.get("query"), limit=30)
        if not rows:
            return _r(f"No matching transactions {label}.", "money_list", [])
        lines = [f"- {datetime.fromisoformat(r['occurred_at']).strftime('%d %b %H:%M')} · "
                 f"{'−' if r['kind'] == 'expense' else '+' if r['kind'] == 'income' else '→'}{P.fmt_money(r['amount'])} · "
                 f"{r['description'] or r['category']} ({r['category']}{', ' + r['method'] if r['method'] else ''})" for r in rows[:15]]
        more = f"\n…and {len(rows) - 15} more." if len(rows) > 15 else ""
        return _r(f"{len(rows)} transaction{'s' if len(rows) != 1 else ''} {label}:\n" + "\n".join(lines) + more,
                  "money_list", rows, speech=f"I found {len(rows)} transactions {label}.")
    # spend
    cat = q.get("category")
    if cat:
        amount = next((c["amount"] for c in tot["by_category"] if c["category"] == cat), 0.0)
        return _r(f"You spent **{P.fmt_money(amount)}** on {cat} {label}.", "money_spend", {"category": cat, "amount": amount, **tot},
                  speech=f"{P.fmt_money(amount)} on {cat} {label}.")
    if not tot["expense"]:
        return _r(f"You haven't spent anything {label}. 🎉", "money_spend", tot, speech=f"Nothing spent {label}.")
    lines = [f"- {c['category'].title()}: {P.fmt_money(c['amount'])}" for c in tot["by_category"][:6]]
    budget = ""
    if period in ("month",):
        bs = [b for b in await S.budget_status() if b["category"] == "total"]
        if bs:
            budget = f"\nBudget: {P.fmt_money(bs[0]['remaining'])} left of {P.fmt_money(bs[0]['limit'])}."
    income = f" Income: {P.fmt_money(tot['income'])}." if tot["income"] else ""
    return _r(f"You spent **{P.fmt_money(tot['expense'])}** {label}.{income}\n" + "\n".join(lines) + budget,
              "money_spend", tot, speech=f"You spent {P.fmt_money(tot['expense'])} {label}."
              + (f" Mostly on {tot['by_category'][0]['category']}." if tot["by_category"] else ""))


# =========================================================================== reminders & tasks

_RECUR_PATTERNS = [
    (r"\bevery\s*day\b|\bdaily\b|\beach\s+day\b", "daily"),
    (r"\bevery\s+weekday\b|\bon\s+weekdays\b|\bweekdays\b", "weekdays"),
    (r"\bevery\s+week\b|\bweekly\b|\bevery\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", "weekly"),
    (r"\bevery\s+month\b|\bmonthly\b", "monthly"),
]


def _when_words(when: datetime) -> str:
    now = datetime.now()
    day = "today" if when.date() == now.date() else "tomorrow" if (when.date() - now.date()).days == 1 else when.strftime("on %a %d %b")
    return f"{day} at {when.strftime('%I:%M %p').lstrip('0')}"


async def _reminder(t, low, ctx, source):
    m = re.match(r"^(?:set (?:a )?reminder|remind me|reminder)\b[:\s]*(.*)$", t, re.I)
    if not m:
        if re.search(r"\b(my|upcoming|pending|all) reminders\b|\bwhat are my reminders\b", low):
            rems = await S.upcoming_reminders(10)
            if not rems:
                return _r("You have no upcoming reminders.", "reminders", [])
            lines = [f"- {_when_words(datetime.fromisoformat(r['trigger_at']))}: {r['message']}"
                     + (f" (repeats {r['recurrence']})" if r["recurrence"] else "") for r in rems]
            return _r("Upcoming reminders:\n" + "\n".join(lines), "reminders", rems,
                      speech=f"You have {len(rems)} reminders. Next: {rems[0]['message']}.")
        return None
    body = m.group(1)
    recurrence = None
    for rx, rule in _RECUR_PATTERNS:
        rm = re.search(rx, body, re.I)
        if rm:
            recurrence = rule
            body = (body[:rm.start()] + " " + (rm.group(1) if rm.lastindex else "") + " " + body[rm.end():]).strip()
            break
    when, rest = P.parse_when(body, datetime.now())
    title = re.sub(r"^(?:me\s+)?(?:to|about|that)\s+", "", rest.strip(), flags=re.I).strip(" .,")
    title = re.sub(r"\s+(?:at|on|by)$", "", title)
    if not title:
        return _r("What should I remind you about?", "clarify")
    title = title[0].upper() + title[1:]
    if recurrence and not when:
        when = datetime.now().replace(hour=9, minute=0, second=0, microsecond=0)
        if when <= datetime.now():
            from datetime import timedelta
            when += timedelta(days=1)
    if not when:
        ctx["pending"] = {"type": "reminder_time", "title": title, "recurrence": recurrence}
        return _r(f"When should I remind you to **{title}**? (e.g. \"tomorrow at 9 am\" or \"in 30 minutes\")", "clarify",
                  speech="Sure. When should I remind you?")
    task = await S.create_task_with_reminder(title, when, recurrence=recurrence)
    ctx["last_created"] = {"type": "task", "id": task["id"], "label": f"the reminder \"{title}\""}
    rep = f" and then {recurrence}" if recurrence else ""
    return _r(f"Done. I'll remind you to **{title}** {_when_words(when)}{rep}. It's on your task list too.", "reminder", task,
              speech=f"Done. I'll remind you {_when_words(when)}{rep}.")


async def _task(t, low, ctx, source):
    # Update / rename an existing task (supports "last task" / "that task" or fuzzy title)
    um = re.match(
        r"^(?:update|rename|edit|change)\s+(?:the\s+|my\s+)?(?:(last|latest|that|this)\s+task|task\s+(.+?))\s+(?:to|as)\s+(.+)$",
        t,
        re.I,
    )
    if um:
        ref = (um.group(2) or "").strip()
        new_raw = um.group(3).strip()
        task = None
        if um.group(1) and (ctx.get("last_created") or {}).get("type") == "task":
            last_id = ctx["last_created"]["id"]
            all_tasks = await S.list_tasks("all", 200)
            task = next((x for x in all_tasks if x["id"] == last_id), None)
        elif ref:
            task = await S.find_task(ref)
        if not task:
            return _r(f"I couldn't find a task matching \"{ref or 'last task'}\".", "task_update")
        # Check if user is updating priority, due date, or title
        new_low = new_raw.lower().strip(" .!")
        if new_low in ("low", "medium", "high", "critical", "urgent") or new_low.endswith(" priority"):
            prio = re.sub(r"\s*priority$", "", new_low).strip()
            prio = "high" if prio == "urgent" else prio
            if prio in ("low", "medium", "high", "critical"):
                upd = await S.update_task(task["id"], priority=prio)
                return _r(f"Updated **{upd['title']}** priority to **{prio}**.", "task_update", upd,
                          speech=f"Updated {upd['title']} to {prio} priority.")
        new_when, _ = P.parse_when(new_raw, datetime.now())
        if new_when and len(new_raw.split()) <= 5 and re.search(r"\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|am|pm|in\s+\d+)\b", new_low):
            upd = await S.update_task(task["id"], due_date=new_when)
            return _r(f"Rescheduled **{upd['title']}** to {_when_words(new_when)}.", "task_update", upd,
                      speech=f"Rescheduled {upd['title']} to {_when_words(new_when)}.")
        new_title = polish_task_title(new_raw)
        upd = await S.update_task(task["id"], title=new_title)
        ctx["last_created"] = {"type": "task", "id": upd["id"], "label": f"the task \"{upd['title']}\""}
        return _r(f"Updated task to **{upd['title']}**.", "task_update", upd,
                  speech=f"Updated task to {upd['title']}.")

    pm_upd = re.match(
        r"^(?:set|change)\s+(?:the\s+)?priority\s+(?:of|for)\s+(.+?)\s+to\s+(low|medium|high|critical|urgent)$",
        low,
        re.I,
    )
    if pm_upd:
        target_name = pm_upd.group(1).strip()
        prio = "high" if pm_upd.group(2).lower() == "urgent" else pm_upd.group(2).lower()
        task = await S.find_task(target_name)
        if not task:
            return _r(f"I couldn't find a pending task matching \"{target_name}\".", "task_update")
        upd = await S.update_task(task["id"], priority=prio)
        return _r(f"Updated **{upd['title']}** priority to **{prio}**.", "task_update", upd,
                  speech=f"Updated {upd['title']} to {prio} priority.")

    m = re.match(r"^(?:add|create|new)\s+(?:a\s+)?(?:new\s+)?(?:task|todo|to-do)\s*(?:to\s+|:)?\s*(.+)$|^(?:todo|to-do|task)\s*:\s*(.+)$", t, re.I)
    if m:
        body = (m.group(1) or m.group(2)).strip()
        priority = "medium"
        pm = re.search(r"\b(high|urgent|critical|low)\s*(?:priority)?\b|\bpriority\s+(high|low|urgent|critical)\b", body, re.I)
        if pm:
            word = (pm.group(1) or pm.group(2)).lower()
            priority = {"urgent": "high", "critical": "critical"}.get(word, word)
            body = (body[:pm.start()] + body[pm.end():]).strip(" ,")
        dm = re.search(r"\b(?:by|before|due)\b\s*(.+)$", body, re.I)
        when = None
        if dm:
            when, _ = P.parse_when(dm.group(1), datetime.now())
            if when:
                body = body[:dm.start()].strip(" ,")
        if not when:
            when, body = P.parse_when(body, datetime.now())
        title = polish_task_title(body)
        if not title:
            return None
        due = f", due {_when_words(when)}" if when else ""
        if source == "voice":
            ctx["pending"] = {
                "type": "confirm_task",
                "title": title,
                "priority": priority,
                "when": when.isoformat() if when else None,
            }
            return _r(
                f"I understood this task: **{title}** ({priority} priority{due}). Should I add it? Say **yes**, **no**, or say the edited wording.",
                "confirm",
                {"action": "confirm_task", "title": title, "priority": priority},
                speech=f"I heard: {title}, {priority} priority{due}. Should I add it? Yes or no?",
            )
        task = await S.create_task_with_reminder(title, when, priority=priority)
        ctx["last_created"] = {"type": "task", "id": task["id"], "label": f"the task \"{title}\""}
        return _r(f"Added **{title}** ({priority} priority{due}).", "task", task, speech=f"Added {title}.")
    if re.search(r"\b(pending|open|my|today'?s)\s+(tasks|todos|to-dos)\b|\bwhat'?s on my (plate|list)\b|\bwhat do i (have|need) to do\b", low):
        tasks = await S.list_tasks("pending", 20)
        overdue = {x["id"] for x in await S.list_tasks("overdue", 50)}
        if not tasks:
            return _r("No pending tasks. Nice!", "tasks", [])
        lines = [f"- {'⚠️ ' if x['id'] in overdue else ''}**{x['title']}** · {x['priority']}"
                 + (f" · due {_when_words(datetime.fromisoformat(x['due_date']))}" if x["due_date"] else "") for x in tasks]
        return _r(f"{len(tasks)} pending task{'s' if len(tasks) != 1 else ''}"
                  + (f" ({len(overdue)} overdue)" if overdue else "") + ":\n" + "\n".join(lines), "tasks", tasks,
                  speech=f"You have {len(tasks)} pending tasks" + (f", {len(overdue)} overdue." if overdue else "."))
    if re.search(r"\boverdue (tasks|todos)\b|\bwhat'?s overdue\b", low):
        tasks = await S.list_tasks("overdue", 20)
        if not tasks:
            return _r("Nothing is overdue. 👍", "tasks", [])
        return _r("Overdue:\n" + "\n".join(f"- **{x['title']}** (was due {_when_words(datetime.fromisoformat(x['due_date']))})" for x in tasks), "tasks", tasks)
    if re.search(r"\b(completed|finished|done) (tasks|todos)\b", low):
        tasks = await S.list_tasks("completed", 15)
        if not tasks:
            return _r("No completed tasks yet.", "tasks", [])
        return _r("Recently completed:\n" + "\n".join(f"- ✓ {x['title']}" for x in tasks), "tasks", tasks)
    m = re.match(r"^(?:mark|set)\s+(.+?)\s+(?:as\s+)?(?:done|complete|completed|finished)$|^(?:complete|finish|close|tick off|check off)\s+(?:the\s+)?(?:task\s+)?(.+)$", low)
    if m:
        name = re.sub(r"^(?:the\s+)?task\s+", "", (m.group(1) or m.group(2)).strip())
        if re.search(r"\bmilestone\b", low):
            return None
        task = await S.find_task(name)
        if task:
            done = await S.complete_task(task["id"])
            return _r(f"Marked **{done['title']}** as done. ✓", "task_done", done, speech=f"Marked {done['title']} as done.")
        if (await S.find_milestone(name)) is None:
            return _r(f"I couldn't find a pending task called \"{name}\".", "task_done")
    return None


async def _task_done_by_title(t, low, ctx, source):
    m = re.match(r"^(?:i\s+)?(?:have\s+)?(?:just\s+)?(?:finished|completed|done with|submitted)\s+(?:the\s+|my\s+)?(.+)$", low)
    if not m:
        return None
    task = await S.find_task(m.group(1))
    if task:
        words = set(re.findall(r"[a-z0-9]{3,}", m.group(1))) - P._STOP
        title_words = set(re.findall(r"[a-z0-9]{3,}", task["title"].lower()))
        if words and len(words & title_words) / len(words) >= 0.5:
            done = await S.complete_task(task["id"])
            return _r(f"Nice work! Marked **{done['title']}** as done. ✓", "task_done", done)
    return None


# =========================================================================== goals

async def _goal(t, low, ctx, source):
    ms = P.parse_milestones(t)
    if ms:
        goal_name, items = ms
        g = await S.find_goal(goal_name)
        if not g:
            g = await S.create_goal(goal_name[:1].upper() + goal_name[1:], "milestones")
        g = await S.add_milestones(g["id"], items)
        return _r(f"Added {len(items)} milestone{'s' if len(items) != 1 else ''} to **{g['title']}**:\n"
                  + "\n".join(f"- {m['title']}" for m in g["milestones"]), "goal", g)
    m = re.match(r"^(?:complete|finish|tick off|check off|mark)\s+(?:the\s+)?(?:milestone\s+)?(.+?)(?:\s+milestone)?(?:\s+(?:as\s+)?(?:done|complete|completed))?$", low)
    if m and ("milestone" in low or await S.find_milestone(m.group(1))):
        found = await S.find_milestone(m.group(1).replace("milestone", "").strip())
        if found:
            g, ms_ = found
            g = await S.set_milestone(ms_["id"], True)
            extra = " Goal complete! 🏆" if g and g["status"] == "done" else ""
            return _r(f"Milestone **{ms_['title']}** done. **{g['title']}** is now {g['percent']:.0f}% complete.{extra}", "goal", g,
                      speech=f"Milestone done. {g['title']} is {g['percent']:.0f} percent complete.")
    if re.search(r"\b(my goals|goal progress|show (me )?(my )?goals|how am i doing on my goals|list goals)\b", low):
        goals = await S.list_goals()
        if not goals:
            return _r("No goals yet. Try \"set a goal to save ₹10,000 by March\" or \"goal: study 3 hours daily\".", "goals", [])
        lines = []
        for g in goals:
            bar = "█" * int(g["percent"] // 10) + "░" * (10 - int(g["percent"] // 10))
            cur = ""
            if g["current"] is not None and g["target"]:
                if g["kind"] == "savings":
                    cur = f" · {P.fmt_money(g['current'])} / {P.fmt_money(g['target'])}"
                else:
                    cur = f" · {g['current']:g} / {g['target']:g} {g['unit'] or ''}".rstrip()
            ms_done = sum(1 for x in g["milestones"] if x["done"])
            ms_txt = f" · milestones {ms_done}/{len(g['milestones'])}" if g["milestones"] else ""
            lines.append(f"- **{g['title']}** `{bar}` {g['percent']:.0f}%{cur}{ms_txt}")
        return _r("Your goals:\n" + "\n".join(lines), "goals", goals,
                  speech=f"You have {len(goals)} goals. " + "; ".join(f"{g['title']} at {g['percent']:.0f} percent" for g in goals[:3]) + ".")
    parsed = P.parse_goal(t)
    if parsed and re.search(r"\bgoal\b|^i want to (save|study)", low):
        g = await S.create_goal(parsed["title"], parsed["kind"], parsed.get("target"), parsed.get("unit"),
                                parsed.get("habit"), parsed.get("deadline"))
        ctx["last_created"] = {"type": "goal", "id": g["id"], "label": f"the goal \"{g['title']}\""}
        dl = f" by {datetime.fromisoformat(g['deadline']).strftime('%d %b %Y')}" if g["deadline"] else ""
        how = {"savings": "I'll track it from your income minus expenses (and transfers to savings).",
               "habit_daily": f"I'll track it from your {parsed.get('habit')} logs each day.",
               "habit_total": f"I'll add up your {parsed.get('habit')} logs.",
               "milestones": f"Want to break it down? Say \"break {g['title'].lower()} into: step one, step two…\"."}[g["kind"]]
        return _r(f"New goal: **{g['title']}**{dl}. {how}", "goal", g, speech=f"New goal set: {g['title']}{dl}.")
    return None


# =========================================================================== habits

async def _habit_admin(t, low, ctx, source):
    hc = P.parse_habit_create(t)
    if hc:
        h = await S.create_habit(hc["name"], hc["unit"], hc["daily_target"], hc["reminder_time"])
        rem = f", reminder at {h['reminder_time']}" if h["reminder_time"] else ""
        return _r(f"Tracking a new habit: **{h['name']}**, target {h['daily_target']:g} {h['unit']} a day{rem}.", "habit", h)
    return None


async def _habit_query(t, low, ctx, source):
    if re.search(r"\b(my habits|habit status|habits today|which habits|pending habits|habit check)\b", low):
        ht = await S.habits_today()
        if not ht:
            return _r("You're not tracking any habits yet. Just tell me things like \"studied 2 hours\" or \"completed my workout\".", "habits", [])
        lines = [f"- {'✅' if h['status'] == 'completed' else '🟡' if h['status'] == 'in_progress' else '⬜'} **{h['name']}**: "
                 f"{h['today']:g}/{h['daily_target']:g} {h['unit']}" + (f" · 🔥 {h['streak']}-day streak" if h["streak"] else "")
                 for h in ht]
        done = sum(1 for h in ht if h["status"] == "completed")
        return _r(f"Habits today: {done}/{len(ht)} done.\n" + "\n".join(lines), "habits", ht,
                  speech=f"{done} of {len(ht)} habits done today." + (
                      " Still to do: " + ", ".join(h["name"] for h in ht if h["status"] != "completed") + "." if done < len(ht) else ""))
    if re.search(r"\b(habit|consistency) (report|consistency|stats)\b|\bhow consistent\b|\bconsistency\b", low):
        period = P.detect_period(low) or "week"
        c = await S.habit_consistency(period)
        if not c["habits"]:
            return _r("No habits tracked yet.", "habit_report", c)
        lines = [f"- **{h['name']}**: {h['days_met']}/{h['days']} days ({h['consistency']}%) · total {h['total']:g} {h['unit']}" for h in c["habits"]]
        return _r(f"Habit consistency {c['label']}: **{c['overall']}%**\n" + "\n".join(lines), "habit_report", c)
    m = re.search(r"\b(?:my\s+)?(\w+)\s+streak\b|\bstreak (?:for|on)\s+(\w+)", low)
    if m:
        name = m.group(1) or m.group(2)
        hp = P.parse_habit_log(f"{name} 1 hours today")
        h = await S.find_habit(hp["habit"] if hp else name)
        if h:
            st = await S.habit_streak(h["id"])
            return _r(f"🔥 Your **{h['name']}** streak is **{st} day{'s' if st != 1 else ''}**." if st else
                      f"No active **{h['name']}** streak yet. Hit {h['daily_target']:g} {h['unit']} today to start one!", "streak",
                      {"habit": h, "streak": st})
    m = re.search(r"\bhow (?:many|much|long)\s+(?:hours?\s+|minutes?\s+|pages?\s+|km\s+|times?\s+)?(?:did|have)\s+i\s+(\w+)", low)
    if m:
        hp = P.parse_habit_log(f"{m.group(1)} 1 hours today")
        if hp:
            return await _answer_habit_total({"type": "habit_total", "habit": hp["habit"],
                                              "period": P.detect_period(low) or "today"}, ctx)
    if re.search(r"\b(productive|study|productivity) hours\b|\bhow productive\b", low):
        period = P.detect_period(low) or "today"
        ph = await S.productive_hours(period)
        parts = ", ".join(f"{k} {v:g} h" for k, v in ph["by_habit"].items())
        return _r(f"Productive time {ph['label']}: **{ph['total']:.1f} h**" + (f" ({parts}" if parts else " (")
                  + (f"{'; ' if parts else ''}focus sessions {ph['focus_hours']:.1f} h)" if ph["focus_hours"] else (")" if parts else "no logs yet)")),
                  "productive", ph)
    return None


async def _answer_habit_total(q: Dict[str, Any], ctx: Dict[str, Any]) -> Dict[str, Any]:
    ctx["last_query"] = q
    res = await S.habit_total(q["habit"], q.get("period") or "today")
    if not res:
        return _r(f"I haven't logged any {q['habit'].lower()} yet.", "habit_total")
    h = res["habit"]
    return _r(f"{h['name']} {res['label']}: **{res['total']:g} {h['unit']}**" +
              (f" across {res['days_logged']} day{'s' if res['days_logged'] != 1 else ''}." if res["days_logged"] > 1 else "."),
              "habit_total", res, speech=f"{res['total']:g} {h['unit']} of {h['name'].lower()} {res['label']}.")


async def _habit_log(t, low, ctx, source):
    if P.parse_transaction(t):
        return None
    hp = P.parse_habit_log(t, await S.list_habits())
    if not hp:
        return None
    if hp.get("amount") is None:
        return _r(f"How much {hp['habit'].lower()} was that? (e.g. \"{hp['habit'].lower()} 2 {hp['unit']}\")", "clarify")
    res = await S.log_habit(hp["habit"], hp["amount"], hp["unit"], hp.get("default_target", 1.0), source=source)
    h = res["habit"]
    ctx["last_created"] = {"type": "habit_log", "id": res["log_id"], "label": f"{h['name']} {hp['amount']:g} {h['unit']} log"}
    goal_note = ""
    if res["target_met"]:
        goal_note = f" Daily target hit! 🔥 {res['streak']}-day streak." if res["streak"] > 1 else " Daily target hit! ✅"
    else:
        left = h["daily_target"] - res["today_total"]
        goal_note = f" {left:g} {h['unit']} to go for today's target."
    return _r(f"Logged **{h['name']}: {hp['amount']:g} {h['unit']}** (today: {res['today_total']:g}/{h['daily_target']:g}).{goal_note}",
              "habit_log", res, speech=f"Logged {hp['amount']:g} {h['unit']} of {h['name'].lower()}.{goal_note.replace('🔥', '').replace('✅', '')}")


# =========================================================================== transactions

async def _transaction(t, low, ctx, source):
    tx = P.parse_transaction(t)
    if not tx:
        return None
    if "amount" in tx["missing"]:
        ctx["pending"] = {"type": "tx_amount", "tx": tx}
        what = tx["description"] or tx["category"]
        return _r(f"How much was the {what}?" if tx["kind"] == "expense" else "How much was it?", "clarify",
                  speech=f"How much was the {what}?")
    if "what" in tx["missing"]:
        ctx["pending"] = {"type": "tx_what", "tx": tx}
        return _r(f"What was the {P.fmt_money(tx['amount'])} for?", "clarify")
    return await _save_tx(tx, ctx, source)


async def _save_tx(tx: Dict[str, Any], ctx: Dict[str, Any], source: str) -> Dict[str, Any]:
    if tx.get("frequency"):
        rec = await S.add_recurring(tx["kind"], tx["amount"], tx["category"], tx["description"], tx["method"],
                                    tx["frequency"], tx["occurred_at"], log_now=True)
        saved = rec["first_transaction"]
        extra = f" Repeats {tx['frequency']}; next on {datetime.fromisoformat(rec['next_run']).strftime('%d %b')}."
    else:
        saved = await S.add_transaction(tx["kind"], tx["amount"], tx["category"], tx["description"], tx["method"],
                                        tx.get("counterparty"), tx["occurred_at"], source=source)
        extra = ""
    ctx["last_created"] = {"type": "transaction", "id": saved["id"], "label": S.tx_label(saved)}
    ctx["last_query"] = {"type": "spend", "period": "today", "category": None}
    verb = {"expense": "Logged", "income": "Added income", "transfer": "Logged transfer"}[saved["kind"]]
    method = f" via {saved['method']}" if saved["method"] else ""
    today = await S.totals("today")
    day_note = f" Today's spending: {P.fmt_money(today['expense'])}." if saved["kind"] == "expense" else ""
    warnings = await S.spending_warnings(saved)
    if warnings:
        try:
            from edith.life.notify import notify
            await notify("budget", "Spending alert", " ".join(warnings), {"transaction_id": saved["id"]}, level="warn", toast=False)
        except Exception:
            pass
    warn = ("\n⚠️ " + " ".join(warnings)) if warnings else ""
    cat = f" · {saved['category']}" if saved["category"] not in ("other", "transfer") else ""
    return _r(f"{verb}: **{S.tx_label(saved).rsplit(' (', 1)[0]}**{cat}{method}.{extra}{day_note}{warn}", "transaction", saved,
              speech=f"{verb} {P.fmt_money(saved['amount'])}." + (" " + warnings[0] if warnings else ""))
