# VYAJ INFINITY X (v1.0.0) — Production Release, Signing & Rollback Checklist

## 1. Local Full Verification (Windows 11)
```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-release.ps1
```
सर्व ५ टप्पे (install, typecheck, lint, Vitest, Vite build) **PASS** असणे अनिवार्य आहे.

## 2. Android Keystore & Signed Release APK (एकदाच तयार करा)
**महत्त्वाचे:** Keystore फाईल आणि पासवर्ड कधीही GitHub मध्ये किंवा चॅटमध्ये टाकू नका.

1. नवीन Upload/Release Keystore तयार करा:
```powershell
keytool -genkeypair -v -keystore C:\secure\vyaj-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias vyaj-owner
```
2. PowerShell मध्ये तात्पुरते Environment Variables सेट करून Signed APK तयार करा:
```powershell
$env:VYAJ_KEYSTORE_PATH="C:\secure\vyaj-release.jks"
$env:VYAJ_KEYSTORE_PASSWORD="YOUR_STORE_PASSWORD"
$env:VYAJ_KEY_ALIAS="vyaj-owner"
$env:VYAJ_KEY_PASSWORD="YOUR_KEY_PASSWORD"

cd apps/android
gradle :app:assembleRelease :app:lintDebug
```
आउटपुट APK: `apps/android/app/build/outputs/apk/release/app-release.apk`.

## 3. Firebase Spark & Google Drive Setup
1. `firebase/firestore.rules` मधील `OWNER_UID_HERE` तुमच्या verified Firebase Auth UID ने बदला.
2. Firebase Emulator वर नियम तपासूनच manual deploy करा (`firebase deploy --only firestore:rules`).
3. Google Cloud Console मध्ये `drive.file` scope सह OAuth Web Client ID सेट करा (कोणतेही Client Secret वेब कोडमध्ये नाही).

## 4. Legacy v16 Data Migration & Instant Rollback Runbook
1. जुन्या अ‍ॅपमधून **संपूर्ण** (non-partial) `.enc.json` बॅकअप एक्सपोर्ट घ्या.
2. नवीन अ‍ॅपमध्ये **Guardian → जुना बॅकअप मायग्रेशन** उघडून रीड-ओन्ली पडताळणी व Dry-Run ताळमेळ (`exactReconciled === true`, `trialBalanced === true`) तपासा.
3. परवानगी देऊन **नवीन सुरक्षित Stream** मध्ये इम्पोर्ट करा.
4. कोणत्याही कारणास्तव आधीच्या स्थितीत परत जायचे असल्यास **Guardian → रिस्टोअर व Rollback** मधून जुन्या Stream वर (`business-ledger-v1`) एका क्लिकमध्ये परत जा — कोणताही डेटा नष्ट होत नाही.

## 5. Physical Device Acceptance Sign-Off
- [ ] `FLAG_SECURE`: Screenshot व Recents preview काळे/ब्लॉक दिसते.
- [ ] `onPause()` -> 2 सेकंद दुसऱ्या अ‍ॅपवर जाऊन परत आल्यास Privacy Shield + PIN/Biometric lock येतो, WebView crash/reset होत नाही.
- [ ] Hardware Fingerprint / Face अनलॉक Android Keystore मधून चालते.
- [ ] Excel `.xlsx`, Safe CSV आणि `.vyajbkp` एक्सपोर्ट Android Share Sheet मधून सेव्ह/शेअर होतात.
- [ ] जुन्या महिन्यावर Period Lock लावल्यावर मागील नोंदी बदलण्यास नकार मिळतो.
