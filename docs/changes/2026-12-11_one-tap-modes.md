# One-Tap Modes (Coding, Away and Your Own)

## 1. When
December 11, 2026, as part of the upgrade request.

## 2. Why
The request asked for one-tap modes such as "Coding mode" and "Away mode" that you can edit as a YAML file and extend with your own modes.

## 3. How it happened
This is new feature work. While testing, two bugs were found:
- **"Dry run" said the mode was turned on and saved it as "last run"**, even though nothing ran.
- **The app expected "last run" as plain text**, but the server sends it as an object (`{at, status}`).

## 4. Solution
- **`backend/edith/automation/modes.py`:**
  - Modes are stored in `data/modes.yaml`. The ready-made ones are Coding, Away and "I'm back".
  - Each step is a command, such as opening an app, setting the volume, starting sentry, starting focus, locking the PC or waiting. Steps go through the same safety rules as chat.
  - A mode can also start from a phrase such as "coding mode".
  - Bad YAML is rejected with a clear message and nothing is saved.
  - **Dry run fix:** it now only lists what *would* happen ("Dry run of Coding: 4 steps would run. Nothing was changed.") and does not touch "last run". A real run counts as successful only when every step completes.
- **API:** `GET /api/v1/automation/modes`, raw YAML get and save, run, and delete (`backend/edith/api/v1/desktop.py`).
- **App: Automate → Modes** (`frontend/src/components/builders/ModesPanel.tsx`):
  - Mode cards show their steps, with Run and Dry run buttons. Run asks first if the mode would lock the PC.
  - A YAML editor and a "New mode" template.
- **Tests:** the modes test in `backend/tests/test_desktop_features.py` (validation, phrase match, dry run, a real run with a 1-second wait, bad YAML) and a live dry run of Coding from the app.
- **Limitation:** the "lock PC" step was never run for real, so the computer was not locked during testing.
