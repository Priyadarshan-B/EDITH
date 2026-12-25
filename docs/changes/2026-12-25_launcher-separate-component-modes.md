# run_edith.ps1: separate launch modes for backend / web / Android

## When

2026-12-25 (night), when the operator asked how to start the backend, the web
frontend and the Android app **separately** from the terminal, and whether the
`run_edith.ps1` launcher supports that.

## Why

The launcher could only start the full stack: every invocation began the Python
backend, the voice worker, and then a frontend target (`-Desktop`, `-Windows`,
`-Android`, or bare Metro). There was no way to:

- run just the backend (e.g. while developing only the frontend),
- run just the web UI against an already-running backend,
- run just Metro + the Android app against an already-running backend.

Worse, the old stale-process cleanup killed **whatever** held ports 18425 and
8081 on every launch — so starting a second component could kill the first one
(a Metro bundler started for Android testing was found running on 8081 during
this work and would have been killed by any launcher invocation).

## How it happened

The script predated the web/Android split workflow: it was written as a
one-click "start everything" tool, and the cleanup + fixed port list
(18425 + 8081) reflected that assumption. As EDITH grew a web frontend, an
Android app and a separately launched backend, the monolithic launcher became
the bottleneck for day-to-day development.

## Solution

`run_edith.ps1` gained three mutually exclusive component switches (existing
switches behave exactly as before):

| Command | What starts |
|---|---|
| `.\run_edith.ps1` | Full stack: backend (18425) + voice worker + Metro (8081) |
| `.\run_edith.ps1 -Desktop` | Full stack + Web UI on http://localhost:1420 (Edge app window) |
| `.\run_edith.ps1 -Windows` | Full stack + React Native Windows app |
| `.\run_edith.ps1 -Android` | Full stack + React Native Android app |
| `.\run_edith.ps1 -BackendOnly` | **Only** the backend API on 18425 |
| `.\run_edith.ps1 -WebOnly` | **Only** the Web UI on 1420 (backend must run elsewhere) |
| `.\run_edith.ps1 -AndroidOnly` | **Only** Metro (8081) + Android build/run (backend must run elsewhere) |

Supporting changes in the same file:

- **Mode-aware port ownership**: each mode only cleans up and later sweeps the
  ports it actually owns (backend → 18425, native Metro → 8081, Expo web →
  1420). Side-by-side terminals no longer kill each other.
- **Mode validation**: `-BackendOnly`/`-WebOnly`/`-AndroidOnly`/`-MetroOnly`
  are mutually exclusive and rejected when combined with `-Desktop`/`-Windows`/
  `-Android`.
- **Voice worker** now only starts with the full stack (it is the wake-word /
  mic-stream engine, not needed for `-BackendOnly`).
- **Mobile pairing URL** is only printed when this script actually starts the
  backend (it would be misleading otherwise).
- **Robust boot log**: launcher writes to `data/boot.log` via a
  `Write-BootLog` helper that swallows IO errors — previously a running backend
  holding the file open made `Out-File` throw (seen during testing). The file
  is now append-only instead of truncated per launch.
- `-AndroidOnly` / `-WebOnly` print a hint to start the backend separately.

## Verification

- PowerShell parser: `SYNTAX OK`.
- Live test: `.\run_edith.ps1 -BackendOnly` in a clean terminal — showed
  `Mode: BackendOnly`, killed the stale backend on 18425, started a fresh one,
  left an unrelated Metro on 8081 untouched (old script would have killed it),
  started no Expo web, health endpoint green.
- The boot-log `Out-File` IOException that occurred during that test (old
  backend still held the file) is fixed by the `Write-BootLog` helper.