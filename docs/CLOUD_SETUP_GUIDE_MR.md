# VYAJ INFINITY X — Firebase Spark व Google Drive लाइव्ह सेटअप मार्गदर्शिका (मराठी)

या मार्गदर्शिकेप्रमाणे एकदाच सेटअप केल्यावर तुमचे अ‍ॅप **₹० (मोफत Spark Plan + Google Drive)** वर पूर्णपणे लाइव्ह जोडले जाईल. जुन्या `hishob-4b548` प्रोजेक्टला कोणताही धक्का लागणार नाही.

---

## भाग १: नवीन Firebase प्रोजेक्ट (मोफत Spark Plan)

1. **प्रोजेक्ट तयार करा:** `https://console.firebase.google.com/` उघडा → **Create a project** → नाव द्या: `vyaj-infinity-x-prod` (Analytics बंद ठेवा, Spark Free Plan राहील).
2. **Authentication चालू करा:** Build → **Authentication** → Get started → **Email/Password** आणि **Google** दोन्ही Enable करा.
   - Users टॅबमध्ये जाऊन तुमचे स्वतःचे मालक खाते (Email + Password) तयार करा आणि त्या खात्याचा **User UID** कॉपी करून ठेवा.
3. **Firestore Database (Mumbai):** Build → **Firestore Database** → Create database → Location: **`asia-south1 (Mumbai)`** → **Start in production mode** (सर्व काही बंद राहील).
4. **सुरक्षा नियम (`firestore.rules`) लावा:**
   - आपल्या प्रोजेक्टमधील `firebase/firestore.rules` उघडा.
   - त्यात `OWNER_UID_HERE` या जागी तुमचा कॉपी केलेला **User UID** टाका.
   - Firebase Console → Firestore → **Rules** टॅबमध्ये ते नियम पेस्ट करून **Publish** करा.
5. **Web App कॉन्फिग घ्या:** Project Settings (⚙️) → Your apps → **Web (`</>`)** जोडा → नाव: `vyaj-infinity-x-web` (Firebase Hosting आत्ता टिक करू नका).
   - तिथून फक्त हे ३ आकडे टिपून ठेवा (हे पब्लिक कॉन्फिग आहेत):
     - **`projectId`** (उदा. `vyaj-infinity-x-prod`)
     - **`apiKey`** (`AIza...`)
     - **`appId`** (`1:...:web:...`)

---

## भाग २: Google Cloud Console — Google Drive OAuth Client ID (मोफत)

1. `https://console.cloud.google.com/` उघडा आणि वरून तुमचाच नवीन `vyaj-infinity-x-prod` प्रोजेक्ट निवडा.
2. **Google Drive API चालू करा:** APIs & Services → Library → `Google Drive API` शोधा → **Enable** करा.
3. **OAuth Consent Screen सेट करा:** APIs & Services → OAuth consent screen → **External** निवडा:
   - App name: `VYAJ INFINITY X`
   - Support email व Developer email: तुमचा ईमेल
   - **Scopes:** फक्त `https://www.googleapis.com/auth/drive.file` जोडा (इतर कोणतेही Drive scope जोडू नका).
   - **Test users:** फक्त तुमचा स्वतःचा Gmail ID जोडा.
4. **OAuth Web Client ID तयार करा:** Credentials → **Create Credentials** → **OAuth client ID** → Application type: **Web application**.
   - **Authorized JavaScript origins** मध्ये हे URLs जोडा:
     - `http://127.0.0.1:5173`
     - `http://localhost:5173`
     - (तुम्ही वेब होस्ट केल्यास तो HTTPS डोमेन नंतर जोडा)
   - Create केल्यावर मिळणारा **`Client ID`** (`xxxx.apps.googleusercontent.com`) कॉपी करा. (**Client Secret कॉपी किंवा वापरू नका — अ‍ॅपला त्याची गरज नाही.**)

---

## भाग ३: अ‍ॅपमध्ये लाइव्ह जोडणी व मॅन्युअल टेस्टिंग क्रम

1. अ‍ॅपमध्ये **☁️ Drive / Android** स्क्रीन उघडा.
2. **Google Drive Live टॅब:** `Client ID` सेव्ह करा → **१. Connect Google Drive** → **२. ६ फोल्डर्स तयार/पडताळा** → तुमची ६४-अंकी Recovery Key टाकून **`00-DEMO`** फोल्डरमध्ये पहिला एन्क्रिप्टेड अपलोड व SHA-256 Readback तपासा.
3. **Firebase Live Sync टॅब:** `Project ID`, `Web API Key`, `Web App ID`, आणि `Owner UID` टाकून तयार करा → ईमेल किंवा Google ने लॉगिन करा (पहिल्यांदा Verification ईमेल लिंक उघडून व्हेरिफाय करा) → **Firestore वर Sync करा** बटनाने पहिले एन्क्रिप्टेड सेगमेंट्स अपलोड करून तपासा.
