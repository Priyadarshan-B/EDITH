# Android Build: JAVA_HOME Error and Running on a Real Phone

## 1. When
December 11, 2026. Running `npx react-native run-android` from the `frontend` folder stopped with:
`ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.`
After that, the app needed to run on a Samsung S24 connected by USB debugging.

## 2. Why
Android builds need a Java JDK and the Android SDK. Gradle could not find Java, so nothing could build. Later, the phone showed a red "Unable to load script" screen because the JavaScript server (Metro) was not running.

## 3. How it happened
- The JDK (`E:\DevTools\jdk-17`) and Android SDK (`E:\DevTools\Android\Sdk`) were already installed and saved in the user environment variables. But the terminal had been opened **before** they were set, so it still had the old, empty values.
- `react-native run-android` could not see the phone, even though `adb devices` listed it. The likely cause is the phone's Secure Folder (a second Android user).
- A build that was stopped halfway left a broken cache, so the next build failed at `mergeDebugNativeLibs` (missing `x86/libjsi.so`).
- A debug app loads its JavaScript from Metro on port 8081. With Metro stopped, the phone showed "Unable to load script".

## 4. Solution
- Opened a fresh terminal so `JAVA_HOME` / `ANDROID_HOME` were picked up. Nothing new needed to be installed for the build.
- Built and installed straight through Gradle, only for the phone's CPU type:
  ```powershell
  cd frontend\android
  $env:ANDROID_SERIAL = "<phone serial from adb devices>"
  .\gradlew.bat app:installDebug -PreactNativeArchitectures=arm64-v8a
  ```
- Deleted the broken `app\build\intermediates\merged_native_libs` folder once, before rebuilding.
- Started Metro (`npx react-native start --port 8081`) and forwarded the ports over USB:
  ```powershell
  adb reverse tcp:8081 tcp:8081    # JavaScript bundle
  adb reverse tcp:18425 tcp:18425  # EDITH backend
  ```
- **Files changed:** none in the app for this part (environment and build steps only). See also `2026-12-11_fix-android-metro-launcher.md`.
