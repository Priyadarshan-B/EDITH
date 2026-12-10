# Life Tracker: Money, Habits, Tasks, Journal and Goals

## 1. When
December 11, 2026. Part of the "EDITH – Complete Upgrade & Optimization" and "Personal Productivity & Life Management System" requests.

## 2. Why
EDITH could chat and run PC tools, but it could not help with daily life. There was no way to say "spent 180 on coffee" or "I studied 2 hours" and have it remembered, counted and shown on a dashboard. The request also asked for real data only (no dummy numbers), safe storage with backups, and the option to switch each feature on or off.

## 3. How it happened
This is new feature work. Messages are understood **offline**, without an LLM: a rule-based parser reads amounts, dates, categories, habits and goals. That makes it instant and lets it work when every model is offline. Anything that is not about personal tracking still goes to the LLM as before.

## 4. Solution

### Understanding what you say
- **`backend/edith/life/parser.py`** holds pure functions that read amounts (₹, rs, "5k"), dates ("yesterday", "last Friday"), payment methods (UPI, card, cash) and categories, plus habit, journal, goal and reminder phrases.
- **`backend/edith/life/assistant.py`** is the conversational front door. It handles:
  - Follow-ups: "how much on food?" after "how much this week?".
  - Clarifying questions: "Spent 200" → "What was it for?".
  - Confirmations before deleting.
  - Short replies, each with a matching spoken line.

### Each tracker
- **Money:** income, expenses and transfers; reports for today, week, month and last month; per-category budgets with warnings at 80% and 100%; recurring payments such as rent.
- **Habits:** daily targets, logging ("drank 3 glasses of water"), streaks, a weekly consistency view and an optional reminder time.
- **Tasks and reminders:** "remind me to submit my assignment tomorrow at 5 pm", including repeating reminders. Overdue tasks are collected into a 9 am digest.
- **Journal:** entries are tagged automatically (achievement, learning, mood…) and can be searched.
- **Goals:** savings, habit, count and custom goals, with progress worked out from real data and milestones you can tick off.
- **Memory:** "remember that my car insurance renews in March".

### Storage
- **Code:** `backend/edith/life/models.py` and `backend/edith/life/services.py`.
- **Tables:** new SQLite tables named `life_*` (transactions, budgets, recurring, habits, habit_logs, journal, goals, milestones, memories, notifications, focus_sessions, app_usage, clipboard, sentry_events), with indexes on the date and category columns.
- **Migrations:** `backend/edith/life/maintenance.py` adds numbered migrations, recorded in the `schema_migrations` table so each runs only once.
- **Backups:** daily backups use SQLite's safe online backup. Copies go to `data/backups/` and only the newest ones are kept. A second run on the same day is now skipped, because it had backed up twice by mistake.

### API and app
- **API:** `backend/edith/api/v1/life.py`, under `/api/v1/life/...`. `POST /life/command` takes any sentence, and there is a normal endpoint for every list and form.
- **Chat:** these messages are answered directly in chat (`backend/edith/api/v1/chat.py`), and the Life screen refreshes itself.
- **New Life screen** (`frontend/src/screens/LifeScreen.tsx`) has the tabs Money, Habits, Tasks, Goals, Journal and Inbox. Each tab has a "Tell EDITH" box plus normal forms, and supports edit and delete.
- **Supporting frontend files:** `frontend/src/api/life.ts` (typed API calls), `frontend/src/components/ui/Kit.tsx` (shared cards, buttons and fields), and `frontend/src/navigation.ts` (new "Life" item).

### Tests
- **Backend:** `backend/tests/test_life_assistant.py`.
- **Live UI runs:** adding, editing and deleting a transaction; budgets; creating and logging a habit; goals with milestones; journal search; a reminder from a sentence; completing a task.
- **Cleanup:** all test records were removed from the real database afterwards.
