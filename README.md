# VYAJ INFINITY X — Enterprise 360 Audited Ultra-Fast Edition (v2.2.1)

Offline-first, banking-grade Marathi interest & loan accounting ledger engineered for **60 FPS smoothness**, **zero-float BigInt accuracy**, **AES-256-GCM segmented storage (100k+ events)**, **2-Way Firebase Spark Sync**, **Google Drive 3-Tier Backup & Browser**, and **Android Production Shell**.

## What's New in v2.2.0 (Ultra-Fast Edition)
- **Zero-Lag Performance Engine:** `React.lazy` + Vite `manualChunks` (isolates `firebase` SDK from offline boot), in-memory `BusinessLedger` projection cache (auto-invalidated on `commit`), React 19 `useDeferredValue` search + 25-row pagination across Customers/Collection/Udhaari, Stale-While-Revalidate PWA `sw.js` + real 192px/512px installable PNG icons, and CSS `content-visibility: auto`.
- **2-Way Cloud Sync:** Safe Firebase `pullEncryptedSegments()` + Drive Backup Browser (list, SHA-256 verified download, 1-click restore into new stream) + non-destructive Safe Retention Cleanup.
- **5 High-Impact Practical Upgrades:** 1-Click 1st-of-Month Bulk Interest Assessment, Customer Full Passbook A4 Print + Privacy-Safe WhatsApp Mini-Statement, In-Session Change PIN + Configurable Auto-Lock Timer (1/2/5/10 min), `CustomersView` job-filter bug fix, and Isolated `demo-sandbox` Stream Generator.

## Verify & Run Locally (Windows 11 / Node 22+)
```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify-release.ps1
npm run dev
```
See `docs/CLOUD_SETUP_GUIDE_MR.md` for Marathi Firebase Spark + Google Drive OAuth setup.
