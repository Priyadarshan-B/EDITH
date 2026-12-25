# Ignore Local Runtime Data, Build Caches, and OS Junk

## When
2026-12-25 — Requested to `.gitignore` unnecessary files and keep them local only.

## Why
Personal runtime files (training logs, voice settings, feature flags, wake words, triggers) and generated mobile/editor caches were cluttering `git status` or getting tracked by git even though they belong only on this machine.

## How it happened
Several `data/` files were previously committed to git (`data/training/*`, `data/voice_settings.json`, `data/features.json`, `data/wake_words.json`), and `data/triggers.json` was untracked. Build/editor paths like `.expo/` and Android/Windows build caches were also missing from `.gitignore`.

## Solution
- Updated `.gitignore` to ignore:
  - `data/training/`
  - `data/voice_settings.json`, `data/triggers.json`, `data/features.json`, `data/wake_words.json`
  - `.expo/`, `frontend/.expo/`, `frontend/android/local.properties`, `frontend/android/.gradle/`, `frontend/android/build/`, `frontend/android/app/build/`, `frontend/android/app/.cxx/`, `frontend/windows/x64/`
  - `.idea/`, `.DS_Store`, `Thumbs.db`, `*.tmp`, `*.bak`
- Ran `git rm --cached` on the already-tracked runtime files so git stops tracking them while keeping every file safely on local disk.

## Changed Files
- `.gitignore`
- `docs/changes/2026-12-25_gitignore-local-runtime-files.md`
