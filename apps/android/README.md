# VYAJ INFINITY X — Android Production APK Build Guide

## Prerequisites (Windows 11)
1. **Node.js 22+**, **JDK 17**, and **Android Studio** (SDK 35 + Gradle 8.9).
2. From the repository root, build & verify the web bundle first:
```powershell
npm install
npm run verify
```
3. Open `apps/android` in **Android Studio** (or run Gradle from `apps/android`):
```powershell
gradle :app:assembleDebug :app:lintDebug
```
The `preBuild` task automatically copies `dist/web` into `generated/web-assets`.

## Physical Device QA Checklist
- Screenshot & Recents thumbnail blocked (`FLAG_SECURE`).
- Switching apps for 2 seconds shows dark Privacy Shield and locks session without wiping WebView state.
- Fingerprint / Face enrollment & unlock works via Android Keystore (`AES/GCM/NoPadding`).
- Excel `.xlsx`, CSV, and `.vyajbkp` exports open the Android Share/Save sheet via `FileProvider`.
- Hardware Back button navigates inside app first, then asks confirmation before exit.
