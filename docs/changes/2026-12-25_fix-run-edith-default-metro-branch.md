# Fix Default `run_edith.ps1` Skipping Metro Bundler

## When
2026-12-25 — After running `run_edith.ps1` and seeing the app show "backend disconnected" (with no backend or Metro listener active).

## Why
1. Running `.\run_edith.ps1` with no flags (or `-MetroOnly`) is supposed to launch the full stack: backend (`18425`), voice worker, and Metro bundler (`8081`).
2. Because of a wrong condition in `run_edith.ps1`, the default mode fell into the `-BackendOnly` branch and skipped launching Metro.

## How it happened
In `run_edith.ps1`, line 245 checked `elseif ($startsBackend)` instead of `elseif ($BackendOnly)`. Because `$startsBackend` is `$true` in the default mode (and `-MetroOnly`), it never reached the `else` block that runs `npx react-native start --port 8081 --host 0.0.0.0`.
Additionally, at the time of checking, the previous backend/voice worker had stopped at `21:34:43` (`data/boot.log`) and nothing was listening on ports `18425`, `8081`, or `1420`.

## Solution
- Changed `elseif ($startsBackend)` to `elseif ($BackendOnly)` in `run_edith.ps1` so default `.\run_edith.ps1` and `-MetroOnly` launch Metro properly while `-BackendOnly` still stays backend-only.

## Changed Files
- `run_edith.ps1`
- `docs/changes/2026-12-25_fix-run-edith-default-metro-branch.md`
