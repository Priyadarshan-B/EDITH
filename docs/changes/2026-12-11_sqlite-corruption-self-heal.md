# Chat Failed With HTTP 500: Corrupted SQLite Database (Now Self-Heals)

## 1. When
December 11, 2026. Every chat message from the app failed with HTTP 500.

## 2. Why
The backend saves each conversation and message in `data/edith.db` (SQLite). The file was damaged, so every save threw `database disk image is malformed` and the whole chat request crashed.

## 3. How it happened
- `data/edith.db`, `edith.db-wal` and `edith.db-shm` were **tracked in git**. SQLite keeps unsaved changes in the `-wal` file. When git pulled or merged an old `-wal` next to a newer `.db` (their dates did not match), SQLite read pages that did not belong together. That broke the `system_logs` table's index.
- The chat code saved the conversation **before** answering and had no error handling around it, so one database error killed the reply.

## 4. Solution
- **Self-heal on start** (`backend/edith/memory/database.py`, `_heal_corrupt_database`):
  1. Before the server opens the database, it runs `PRAGMA quick_check`.
  2. If the database is damaged, the files are **moved, never deleted**, to `data/corrupt-backup-<time>/`.
  3. A new database is built with the same tables, and every row that can still be read is copied over.
  On this PC it recovered 11 conversations, 44 messages, 2 tasks and 12 audit rows.
- **Chat no longer crashes on a database error** (`backend/edith/api/v1/chat.py`): saving the conversation and the user message is wrapped in try/except. If saving fails, the error is logged and EDITH still answers.
- **Stopped tracking live database files in git**: added `data/*.db-wal`, `data/*.db-shm`, `data/*.db-journal` and `data/corrupt-backup-*/` to `.gitignore`, and ran `git rm --cached` on the `-wal`/`-shm` files. The local files were kept.
- **Tests:** `backend/tests/test_routing_and_automation.py` checks that a healthy database is left alone and that an unreadable file is backed up.
- **Files changed:** `backend/edith/memory/database.py`, `backend/edith/api/v1/chat.py`, `.gitignore`, `backend/tests/test_routing_and_automation.py`.
