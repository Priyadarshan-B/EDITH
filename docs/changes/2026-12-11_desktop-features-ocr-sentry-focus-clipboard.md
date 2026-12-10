# Desktop Features: Screen OCR, Sentry Mode, Focus, Clipboard, Search, Files, PC Health and Notifications

## 1. When
December 11, 2026, as part of the upgrade request.

## 2. Why
The request asked EDITH to:
- read text from the PC screen and send it to the phone;
- watch the laptop camera while you are away and alert the phone;
- track focus time;
- keep a smart clipboard;
- search across everything it knows;
- answer questions about files;
- warn about PC health.

There was also no single place for alerts, and reminders only showed a Windows toast.

## 3. How it happened
All of this is new feature work. During testing, two bugs were found and fixed:
- **Screen OCR failed in the app** with "ConvertToFinalInvalidCastException". The PowerShell script used `$line.Words[0]`. In Windows PowerShell 5.1, indexing the Windows OCR word list like this returns a list instead of one word, so turning its X position into a number failed. The standalone test had passed earlier only because it printed plain text without positions.
- **Card numbers were not treated as secrets** by the clipboard, so they could have been saved in its history.

## 4. Solution

### Notifications hub
- **`backend/edith/life/notify.py`** handles every alert in one place. It stores the alert, pushes it to the phone and the desktop over the WebSocket, and can show a Windows toast.
- **Reminders** (`backend/edith/productivity/scheduler.py`) now go through this hub. Repeating reminders schedule their next run. Times are handled as UTC so a reminder does not fire hours early or late.
- **In the app:** alerts appear as animated toasts with vibration on the phone, and the Inbox tab keeps the history. Files: `frontend/src/components/ui/NotificationToasts.tsx` and `frontend/src/stores/notifyStore.ts`.

### Screen OCR (`backend/edith/desktop/ocr.py`)
- Uses the OCR engine that is built into Windows, so it works offline with nothing to install.
- Reads the full screen, the active window or a region. It spots error lines and code, and can send the text to the phone's Inbox.
- **Fix:** take the first word with `Select-Object -First 1` and convert X and Y separately.

### Laptop Sentry Mode (`backend/edith/desktop/sentry.py`)
- Detects camera motion and sends a phone alert.
- Sensitivity and a cooldown can be set.
- Privacy is controlled by switches: whether to save snapshots, how long to keep them, and whether to attach them to phone alerts. By default nothing is sent.

### Focus timer and app usage (`backend/edith/desktop/focus.py`)
- Pomodoro-style focus sessions.
- Optional app-usage tracking, which stores app names only and never window contents.

### Clipboard, search, files and PC health (`backend/edith/desktop/knowledge.py`)
- **Smart clipboard:** off by default. It skips secrets; card numbers are now caught with a Luhn checksum (`_luhn_ok`).
- **Universal search:** searches money, habits, tasks, journal, goals, memories and the clipboard at once.
- **File questions:** works with PDF, DOCX, text and code files, but only inside allowed folders.
- **PC health:** CPU, RAM, GPU, disk and battery, with warnings.

### Background jobs (`backend/edith/desktop/background.py`)
- Habit reminders.
- Recurring payments.
- PC health checks, with each warning sent at most once an hour.
- The 9 am overdue digest.
- The 3 am backup and clean-up.

### Feature switches (`backend/edith/core/features.py`, `data/features.json`)
- Every feature can be turned on or off and configured from **System → Settings** (`frontend/src/components/settings/SettingsPanel.tsx`).
- **Fix:** the text "false" used to count as *on*, because `bool("false")` is True in Python. Values such as "false", "0", "no" and "off" now mean off.

### API and app
- **API:** `backend/edith/api/v1/desktop.py` (`/api/v1/desktop/...`).
- **App:** a new **Automate → Desktop** tab (`frontend/src/components/builders/DesktopToolsPanel.tsx`) and a PC health card on **System** (`frontend/src/components/ui/PcHealthCard.tsx`).

### Tests
- **Backend:** `backend/tests/test_desktop_features.py` (11 tests) covers:
  - motion detection;
  - sentry on a generated test video;
  - a missing camera;
  - clipboard secret rules;
  - reading PDF, DOCX and code files, and refusing files outside allowed folders;
  - modes;
  - feature switches;
  - the wake-word API;
  - metrics;
  - spoken summaries.
- **Live OCR:** full screen (145 lines) and active window (135 lines). Sending to the phone also worked: the result arrived in the Inbox.
- **Limitations:** the camera was not plugged in, so sentry was tested only with generated video. The phone was not connected, so phone alerts were checked through the app's Inbox and the WebSocket, not on the device.
