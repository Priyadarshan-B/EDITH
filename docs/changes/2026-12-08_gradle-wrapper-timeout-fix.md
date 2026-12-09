# Fix Gradle Wrapper 10s Timeout

## 1. When
December 8, 2026 — During initial Android build setup (`npx react-native run-android`).

## 2. Why
The default Gradle wrapper configuration used `networkTimeout=10000` (10 seconds) and `gradle-8.10.2-all.zip` (~200MB), causing `SocketTimeoutException: Read timed out` during TLS handshake / download on `services.gradle.org`.

## 3. How it happened
React Native CLI `0.76.6` generated `frontend/android/gradle/wrapper/gradle-wrapper.properties` with a 10-second timeout and the `-all.zip` distribution.

## 4. Solution
- Updated `frontend/android/gradle/wrapper/gradle-wrapper.properties` to use `gradle-8.10.2-bin.zip` (smaller runtime distribution) and increased `networkTimeout` from `10000` to `120000` (120 seconds).
- Added `org.gradle.vfs.watch=false` in `frontend/android/gradle.properties` and configured `frontend/android/gradlew.bat` to pass `--project-cache-dir "%LOCALAPPDATA%\Temp\edith-gradle-cache"` so Windows file-watchers on the workspace never lock `dependencies-accessors` during atomic moves.
