import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {
  checkBiometricSupport,
  clearNativeBiometricPin,
  enrollNativeBiometricPin,
  isAndroidNativeHost,
  saveNativeLocalBackupCopy,
  scheduleNativeBackgroundWork,
  type BiometricCapability
} from '@vyaj/security';
import {todayIstIso, type EncryptedBusinessRepo} from '@vyaj/domain';
import {
  createDriveBackupClient,
  createDriveTokenSession,
  createFirestoreSegmentSync,
  createLiveFirebaseSession,
  DRIVE_FOLDERS,
  DRIVE_ROOT_NAME,
  evaluateBackupSchedule,
  loadCloudSettings,
  loadGisOAuth2,
  planSafeRetentionCleanup,
  saveCloudSettings,
  validateDriveClientId,
  validateFirebasePublicConfig,
  type BackupTier,
  type DriveFolderName,
  type DriveListedArchive,
  type LiveFirebaseSessionHandle,
  type SavedCloudSettings
} from '@vyaj/cloud';

interface CloudSyncViewProps {
  readonly repo: EncryptedBusinessRepo;
  readonly pendingDueCount: number;
  readonly onNotify: (msg: string) => void;
  readonly onNotifyError: (msg: string) => void;
  readonly onSwitchRestoredStream: (newStream: string, message: string) => Promise<void>;
}

const LAST_MANUAL_KEY = 'vyaj-last-manual-download-v1';

const TIER_BY_FOLDER: Readonly<Record<DriveFolderName, BackupTier>> = Object.freeze({
  '00-DEMO': 'demo',
  '01-Latest': 'latest',
  '02-Half-Monthly': 'half-monthly',
  '03-Monthly-Permanent': 'monthly-permanent',
  '04-Emergency': 'emergency',
  '05-Manual': 'manual'
});

export function CloudSyncView({repo, pendingDueCount, onNotify, onNotifyError, onSwitchRestoredStream}: CloudSyncViewProps) {
  const today = todayIstIso();
  const st = repo.getStorageStatus();
  const nativeHost = isAndroidNativeHost();

  const [tab, setTab] = useState<'drive' | 'firebase' | 'android'>('drive');
  const [settings, setSettings] = useState<SavedCloudSettings>(() => loadCloudSettings());
  const [lastManualDownload, setLastManualDownload] = useState<string | null>(() => {
    try { return localStorage.getItem(LAST_MANUAL_KEY); } catch { return null; }
  });

  // Live Google Drive RAM-only token state
  const driveSessionRef = useRef<ReturnType<typeof createDriveTokenSession> | null>(null);
  const [driveClientInput, setDriveClientInput] = useState(settings.driveClientId);
  const [driveAuthorizedUntil, setDriveAuthorizedUntil] = useState<number>(0);
  const [uploadFolder, setUploadFolder] = useState<DriveFolderName>('01-Latest');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [browseFolder, setBrowseFolder] = useState<DriveFolderName>('01-Latest');
  const [driveFiles, setDriveFiles] = useState<readonly DriveListedArchive[]>([]);

  // Live Firebase Owner Auth & Sync state
  const fbHandleRef = useRef<LiveFirebaseSessionHandle | null>(null);
  const [fbProjectId, setFbProjectId] = useState(settings.firebase?.projectId ?? '');
  const [fbApiKey, setFbApiKey] = useState(settings.firebase?.apiKey ?? '');
  const [fbAppId, setFbAppId] = useState(settings.firebase?.appId ?? '');
  const [fbOwnerUid, setFbOwnerUid] = useState(settings.firebase?.ownerUid ?? '');
  const [fbEmail, setFbEmail] = useState('');
  const [fbPassword, setFbPassword] = useState('');
  const [fbReady, setFbReady] = useState(false);
  const [fbVerified, setFbVerified] = useState(false);
  const [fbSyncStatus, setFbSyncStatus] = useState('सध्या ऑफलाईन / कनेक्ट केलेले नाही');
  const [fbBusy, setFbBusy] = useState(false);

  // Android Native state
  const [bioCap, setBioCap] = useState<BiometricCapability>({available: false, enrolled: false, provider: 'none'});
  const [bioPin, setBioPin] = useState('');
  const [intervalHours, setIntervalHours] = useState(5);

  useEffect(() => {
    let active = true;
    checkBiometricSupport().then(c => { if (active) setBioCap(c); }).catch(() => {});
    return () => {
      active = false;
      driveSessionRef.current?.clear();
      void fbHandleRef.current?.dispose().catch(() => {});
    };
  }, []);

  const schedule = useMemo(
    () =>
      evaluateBackupSchedule({
        nowMs: Date.now(),
        todayIst: today,
        currentFingerprint: st.anchor,
        receipts: settings.receipts,
        lastManualDownloadDate: lastManualDownload
      }),
    [today, st.anchor, settings.receipts, lastManualDownload]
  );

  const cleanupCandidates = useMemo(() => {
    const activeLatestId = settings.receipts.find(r => r.tier === 'latest')?.fileId ?? null;
    return planSafeRetentionCleanup(settings.receipts, today.slice(0, 7), activeLatestId);
  }, [settings.receipts, today]);

  function persist(next: SavedCloudSettings) {
    setSettings(saveCloudSettings(next));
  }

  // --- LIVE GOOGLE DRIVE ACTIONS ---
  function handleSaveDriveClient(e: FormEvent) {
    e.preventDefault();
    try {
      const cleanId = validateDriveClientId(driveClientInput);
      persist({...settings, driveClientId: cleanId});
      driveSessionRef.current?.clear();
      driveSessionRef.current = null;
      setDriveAuthorizedUntil(0);
      onNotify('Google Drive OAuth Client ID सेव्ह झाला. आता Connect Google Drive वर क्लिक करा.');
    } catch {
      onNotifyError('अवैध Google Drive Client ID (*.apps.googleusercontent.com आवश्यक).');
    }
  }

  async function handleConnectDrive() {
    setDriveBusy(true);
    try {
      const cleanId = validateDriveClientId(driveClientInput || settings.driveClientId);
      const oauth2 = await loadGisOAuth2();
      const session = createDriveTokenSession({
        oauth2,
        clientId: cleanId,
        guard: () => {
          if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED');
        }
      });
      const res = await session.authorize();
      driveSessionRef.current = session;
      setDriveAuthorizedUntil(res.expiresAt);
      persist({...settings, driveClientId: cleanId});
      onNotify('✅ Google Drive (drive.file) कनेक्ट झाले! टोकन फक्त RAM मध्ये सुरक्षित आहे.');
    } catch (err) {
      onNotifyError(err instanceof Error ? `Drive OAuth अयशस्वी: ${err.message}` : 'Drive कनेक्शन अयशस्वी.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleProvisionFolders() {
    const sess = driveSessionRef.current;
    if (!sess) {
      onNotifyError('आधी "Connect Google Drive" करून परवानगी द्या.');
      return;
    }
    setDriveBusy(true);
    try {
      const client = createDriveBackupClient({
        request: (url, init) => fetch(url, init),
        getAccessToken: () => sess.getAccessToken(),
        guard: () => { if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED'); }
      });
      const manifest = await client.provisionFolders();
      persist({...settings, driveManifest: manifest});
      onNotify(`✅ Drive वर "${DRIVE_ROOT_NAME}" व सर्व ६ फोल्डर्स पडताळले गेले!`);
    } catch (err) {
      onNotifyError(err instanceof Error ? `फोल्डर सेटअप अयशस्वी: ${err.message}` : 'फोल्डर सेटअप त्रुटी.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleLiveDriveUpload(e: FormEvent) {
    e.preventDefault();
    const sess = driveSessionRef.current;
    if (!sess || !settings.driveManifest) {
      onNotifyError('आधी Drive कनेक्ट करून ६ फोल्डर्स तयार/पडताळा.');
      return;
    }
    setDriveBusy(true);
    try {
      const archive = await repo.exportEncryptedBackup(recoveryKey);
      const client = createDriveBackupClient({
        request: (url, init) => fetch(url, init),
        getAccessToken: () => sess.getAccessToken(),
        guard: () => { if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED'); }
      });
      const receipt = await client.uploadVerifiedArchive({
        manifest: settings.driveManifest,
        folder: uploadFolder,
        tier: TIER_BY_FOLDER[uploadFolder],
        fileName: archive.fileName,
        businessDate: today,
        bytes: archive.bytes
      });
      setRecoveryKey('');
      persist({...settings, receipts: [receipt, ...settings.receipts]});
      try { localStorage.setItem(LAST_MANUAL_KEY, today); } catch { /* ignore */ }
      setLastManualDownload(today);
      onNotify(`✅ Drive अपलोड व SHA-256 Readback १००% यशस्वी! (${uploadFolder}/${archive.fileName})`);
    } catch (err) {
      onNotifyError(err instanceof Error ? `Drive अपलोड अयशस्वी: ${err.message}` : 'Drive अपलोड त्रुटी.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSaveLocalDeviceBackup() {
    if (!recoveryKey.trim()) {
      onNotifyError('कृपया ६४-अंकी Recovery Key टाका.');
      return;
    }
    try {
      const out = await repo.exportEncryptedBackup(recoveryKey);
      setRecoveryKey('');
      const savedPath = saveNativeLocalBackupCopy(out.bytes, out.fileName);
      try { localStorage.setItem(LAST_MANUAL_KEY, today); } catch { /* ignore */ }
      setLastManualDownload(today);
      if (savedPath) onNotify(`फोन बॅकअप जतन झाला: ${savedPath}`);
      else onNotify(`VYAJBKP1 तयार व Readback सत्यापित (${out.fileName})`);
    } catch (err) {
      onNotifyError(err instanceof Error ? `बॅकअप अयशस्वी: ${err.message}` : 'बॅकअप त्रुटी.');
    }
  }

  async function handleBrowseDriveFolder() {
    const sess = driveSessionRef.current;
    if (!sess || !settings.driveManifest) {
      onNotifyError('आधी Drive कनेक्ट करून ६ फोल्डर्स पडताळा.');
      return;
    }
    setDriveBusy(true);
    try {
      const client = createDriveBackupClient({
        request: (url, init) => fetch(url, init),
        getAccessToken: () => sess.getAccessToken(),
        guard: () => { if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED'); }
      });
      const files = await client.listFolderArchives(settings.driveManifest, browseFolder);
      setDriveFiles(files);
      onNotify(`${browseFolder} मध्ये ${files.length} सुरक्षित बॅकअप फाईल्स आढळल्या.`);
    } catch (err) {
      onNotifyError(err instanceof Error ? `Drive यादी अयशस्वी: ${err.message}` : 'Drive यादी त्रुटी.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleRestoreFromDrive(file: DriveListedArchive) {
    const sess = driveSessionRef.current;
    if (!sess) {
      onNotifyError('आधी Google Drive कनेक्ट करा.');
      return;
    }
    if (!recoveryKey.trim()) {
      onNotifyError('रिस्टोअरसाठी वरील बॉक्समध्ये ६४-अंकी Recovery Key टाका.');
      return;
    }
    setDriveBusy(true);
    try {
      const client = createDriveBackupClient({
        request: (url, init) => fetch(url, init),
        getAccessToken: () => sess.getAccessToken(),
        guard: () => { if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED'); }
      });
      const dl = await client.downloadVerifiedArchive(file.fileId);
      const staged = await repo.stageRestoreIntoNewStream(dl.bytes, recoveryKey, {
        newStreamId: `drive-restore-${Date.now()}`
      });
      setRecoveryKey('');
      await onSwitchRestoredStream(
        staged.newStream,
        `✅ Drive बॅकअप (${file.name}) सुरक्षित नवीन Stream (${staged.newStream}, Rev #${staged.revision}) मध्ये सुरू झाला.`
      );
    } catch (err) {
      onNotifyError(err instanceof Error ? `Drive रिस्टोअर अयशस्वी: ${err.message}` : 'Drive रिस्टोअर त्रुटी.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSafeRetentionCleanup() {
    const sess = driveSessionRef.current;
    if (!sess || cleanupCandidates.length === 0) return;
    setDriveBusy(true);
    try {
      const client = createDriveBackupClient({
        request: (url, init) => fetch(url, init),
        getAccessToken: () => sess.getAccessToken(),
        guard: () => { if (document.visibilityState !== 'visible') throw new Error('APP_BACKGROUNDED'); }
      });
      const trashed = await client.trashSafeCleanupFiles(cleanupCandidates);
      const trashedSet = new Set(trashed);
      persist({...settings, receipts: settings.receipts.filter(r => !trashedSet.has(r.fileId))});
      onNotify(`🧹 सुरक्षित क्लीनअप पूर्ण: ${trashed.length} जुन्या तात्पुरत्या प्रती Trash मध्ये हलवल्या (Permanent सुरक्षित).`);
    } catch (err) {
      onNotifyError(err instanceof Error ? `क्लीनअप थांबवले: ${err.message}` : 'क्लीनअप त्रुटी.');
    } finally {
      setDriveBusy(false);
    }
  }

  // --- LIVE FIREBASE OWNER AUTH & ENCRYPTED SYNC ACTIONS ---
  async function handlePrepareFirebase(e: FormEvent) {
    e.preventDefault();
    setFbBusy(true);
    try {
      const validCfg = validateFirebasePublicConfig({
        projectId: fbProjectId,
        apiKey: fbApiKey,
        appId: fbAppId,
        ownerUid: fbOwnerUid
      });
      if (fbHandleRef.current) {
        await fbHandleRef.current.dispose().catch(() => {});
        fbHandleRef.current = null;
      }
      const handle = await createLiveFirebaseSession(validCfg, () => {
        setFbVerified(false);
      });
      fbHandleRef.current = handle;
      setFbReady(true);
      setFbVerified(false);
      persist({...settings, firebase: validCfg});
      setFbSyncStatus(`तयार (${validCfg.projectId}) — आता लॉगिन करा`);
      onNotify(`✅ Firebase प्रोजेक्ट (${validCfg.projectId}) तयार झाला. आता Email किंवा Google ने लॉगिन करा.`);
    } catch (err) {
      setFbReady(false);
      onNotifyError(
        err instanceof Error && err.message === 'LEGACY_PROJECT_BLOCKED'
          ? 'सुरक्षा ब्लॉक: जुना hishob-4b548 प्रोजेक्ट येथे वापरता येणार नाही. नवीन प्रोजेक्ट ID टाका.'
          : err instanceof Error
            ? `Firebase कॉन्फिग त्रुटी: ${err.message}`
            : 'Firebase कॉन्फिग अवैध.'
      );
    } finally {
      setFbBusy(false);
    }
  }

  async function handleFirebaseSignIn(mode: 'email' | 'google') {
    const h = fbHandleRef.current;
    if (!h) {
      onNotifyError('आधी Firebase प्रोजेक्ट कॉन्फिग तयार करा.');
      return;
    }
    setFbBusy(true);
    try {
      const pass = fbPassword;
      setFbPassword('');
      if (mode === 'email') await h.gateway.signInEmail(fbEmail.trim(), pass);
      else await h.gateway.signInGoogle();
      const verified = await h.gateway.verifyOwnerSession();
      setFbVerified(true);
      setFbSyncStatus(`✅ Verified Owner (${verified.uid}) · Ready for Encrypted Sync`);
      onNotify('✅ मालक ओळख (Owner UID + Verified Email) यशस्वीरित्या पडताळली!');
    } catch (err) {
      setFbVerified(false);
      onNotifyError(err instanceof Error ? `लॉगिन / पडताळणी नाकारली: ${err.message}` : 'लॉगिन अयशस्वी.');
    } finally {
      setFbBusy(false);
    }
  }

  async function handleSendEmailVerification() {
    const h = fbHandleRef.current;
    if (!h) {
      onNotifyError('आधी Firebase प्रोजेक्ट कॉन्फिग तयार करा.');
      return;
    }
    setFbBusy(true);
    try {
      const pass = fbPassword;
      setFbPassword('');
      const res = await h.sendVerificationEmail(fbEmail.trim(), pass);
      if (res === 'already-verified') onNotify('ईमेल आधीच Verified आहे — आता थेट लॉगिन करा.');
      else onNotify('📧 Verification ईमेल पाठवला आहे. ईमेलमधील लिंक उघडून नंतर लॉगिन करा.');
    } catch (err) {
      onNotifyError(err instanceof Error ? `ईमेल पडताळणी अयशस्वी: ${err.message}` : 'ईमेल पाठवता आला नाही.');
    } finally {
      setFbBusy(false);
    }
  }

  async function handlePushEncryptedSync() {
    const h = fbHandleRef.current;
    if (!h || !fbVerified) {
      onNotifyError('आधी मालक लॉगिन व पडताळणी पूर्ण करा.');
      return;
    }
    setFbBusy(true);
    try {
      await h.gateway.verifyOwnerSession();
      const sync = createFirestoreSegmentSync({
        localPort: repo.getSegmentPort(),
        remote: h.remoteTransport,
        guard: () => { h.gateway.assertActiveLease(); }
      });
      const res = await sync.pushEncryptedSegments(h.config.ownerUid, repo.stream, repo.owner);
      if (res.status === 'in-sync') {
        setFbSyncStatus(`✅ Cloud व Local १००% जुळलेले (Rev #${res.localRevision})`);
        onNotify('क्लाउडवर सर्व एन्क्रिप्टेड सेगमेंट्स आधीच अद्ययावत आहेत.');
      } else if (res.status === 'pushed') {
        setFbSyncStatus(`✅ ${res.uploadedSegments} एन्क्रिप्टेड सेगमेंट्स अपलोड झाले (Rev #${res.localRevision})`);
        onNotify(`✅ Firestore वर ${res.uploadedSegments} एन्क्रिप्टेड सेगमेंट्स सुरक्षित Sync झाले!`);
      } else {
        setFbSyncStatus(`⚠️ ${res.status} (Local #${res.localRevision} vs Remote #${res.remoteRevision})`);
        onNotifyError(`Sync थांबवले (${res.status}): अंधाधुंद Overwrite केलेले नाही. आधी बॅकअप तपासा.`);
      }
    } catch (err) {
      onNotifyError(err instanceof Error ? `Firestore Sync अयशस्वी: ${err.message}` : 'Sync त्रुटी.');
    } finally {
      setFbBusy(false);
    }
  }

  async function handlePullEncryptedSync() {
    const h = fbHandleRef.current;
    if (!h || !fbVerified) {
      onNotifyError('आधी मालक लॉगिन व पडताळणी पूर्ण करा.');
      return;
    }
    setFbBusy(true);
    try {
      await h.gateway.verifyOwnerSession();
      const sync = createFirestoreSegmentSync({
        localPort: repo.getSegmentPort(),
        remote: h.remoteTransport,
        guard: () => { h.gateway.assertActiveLease(); }
      });
      const pulled = await sync.pullEncryptedSegments({
        remoteOwnerUid: h.config.ownerUid,
        localOwnerId: repo.owner,
        remoteStream: repo.stream
      });
      const verified = await repo.stagePulledSegments({
        remoteStream: pulled.remoteStream,
        remoteRevision: pulled.remoteRevision,
        expectedHeadAnchor: pulled.headAnchor,
        segments: pulled.segments,
        targetLocalStream: `cloud-pull-${Date.now()}`
      });
      setFbSyncStatus(`✅ Cloud Pull यशस्वी (${verified.newStream}, Rev #${verified.revision})`);
      await onSwitchRestoredStream(
        verified.newStream,
        `✅ क्लाउडवरून एन्क्रिप्टेड डेटा सुरक्षित नवीन Stream (${verified.newStream}, Rev #${verified.revision}) मध्ये आणला. जुना Stream Rollback साठी सुरक्षित आहे.`
      );
    } catch (err) {
      onNotifyError(err instanceof Error ? `Firestore Pull अयशस्वी: ${err.message}` : 'Cloud Pull त्रुटी.');
    } finally {
      setFbBusy(false);
    }
  }

  async function handleFirebaseSignOut() {
    setFbBusy(true);
    try {
      if (fbHandleRef.current) {
        await fbHandleRef.current.dispose();
        fbHandleRef.current = null;
      }
      setFbReady(false);
      setFbVerified(false);
      setFbSyncStatus('साइन आउट पूर्ण');
      onNotify('Firebase मधून सुरक्षित साइन आउट झाले.');
    } finally {
      setFbBusy(false);
    }
  }

  // --- ANDROID NATIVE ACTIONS ---
  async function handleEnrollBiometric(e: FormEvent) {
    e.preventDefault();
    try {
      await enrollNativeBiometricPin(bioPin);
      setBioPin('');
      setBioCap(await checkBiometricSupport());
      onNotify('Android Keystore मध्ये Fingerprint / Face अनलॉक सुरक्षित नोंदवले गेले.');
    } catch (err) {
      onNotifyError(err instanceof Error ? `Biometric त्रुटी: ${err.message}` : 'Biometric नोंदणी अयशस्वी.');
    }
  }

  function handleScheduleWorkManager() {
    const ok = scheduleNativeBackgroundWork(intervalHours, pendingDueCount);
    if (ok) onNotify(`Android WorkManager सक्रिय: दर ${intervalHours} तासांनी बॅकअप/स्मरणपत्र तपासणी.`);
    else onNotifyError('WorkManager फक्त Android APK मध्ये चालते (ब्राउझरमध्ये नाही).');
  }

  const driveConnected = driveAuthorizedUntil > Date.now();

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>☁️ लाइव्ह Google Drive, Firebase व Android केंद्र</h2>
            <div className="muted">
              होस्ट: <b>{nativeHost ? '📱 Android Native APK' : '🌐 Web / PWA'}</b> · Rev #{st.revision} · Head {st.anchor.slice(0, 10)}
            </div>
          </div>
        </div>
        <div className="actions">
          <button type="button" aria-pressed={tab === 'drive'} onClick={() => setTab('drive')}>☁️ Google Drive Live ({driveConnected ? 'ON' : 'OFF'})</button>
          <button type="button" aria-pressed={tab === 'firebase'} onClick={() => setTab('firebase')}>🔥 Firebase Live Sync ({fbVerified ? 'ON' : 'OFF'})</button>
          <button type="button" aria-pressed={tab === 'android'} onClick={() => setTab('android')}>📱 Android Biometric & Work</button>
        </div>
      </div>

      {tab === 'drive' && (
        <div className="stack">
          <div className="metrics">
            <article className="metric"><small>Drive OAuth स्थिती</small><strong>{driveConnected ? '✅ कनेक्टेड (RAM)' : 'कनेक्ट नाही'}</strong></article>
            <article className="metric"><small>६ फोल्डर्स मॅनिफेस्ट</small><strong>{settings.driveManifest ? '✅ तयार' : 'सेटअप बाकी'}</strong></article>
            <article className="metric"><small>५-तास बदल-आधारित</small><strong>{schedule.shouldUploadLatest ? 'बॅकअप बाकी' : 'अद्ययावत'}</strong><span className="muted">{schedule.skipReason ?? 'नवीन बदल'}</span></article>
            <article className="metric"><small>साप्ताहिक डाउनलोड</small><strong>{schedule.weeklyDownloadReminderDue ? '⚠️ ७+ दिवस' : '✅ सुरक्षित'}</strong><span className="muted">Cleanup पात्र: {cleanupCandidates.length}</span></article>
          </div>

          <form className="card stack" onSubmit={handleSaveDriveClient}>
            <h3>पायरी १: Google Drive OAuth Client ID (Zero Secret)</h3>
            <div className="muted">Root: <b>{DRIVE_ROOT_NAME}</b> · Scope: <code>drive.file</code></div>
            <div className="actions">{DRIVE_FOLDERS.map(f => <span key={f} className="pill">{f}</span>)}</div>
            <label>
              Google OAuth Web Client ID (`*.apps.googleusercontent.com`)
              <input value={driveClientInput} onChange={e => setDriveClientInput(e.target.value)} placeholder="123456-xxxx.apps.googleusercontent.com" required />
            </label>
            <div className="actions">
              <button type="submit">Client ID सेव्ह करा</button>
              <button type="button" className="primary" disabled={driveBusy || !driveClientInput.trim()} onClick={handleConnectDrive}>
                {driveBusy ? 'प्रक्रिया सुरू...' : '🔐 १. Connect Google Drive (OAuth)'}
              </button>
              <button type="button" disabled={driveBusy || !driveConnected} onClick={handleProvisionFolders}>
                📁 २. ६ फोल्डर्स तयार/पडताळा
              </button>
            </div>
          </form>

          <form className="card stack" onSubmit={handleLiveDriveUpload}>
            <h3>पायरी २: लाइव्ह एन्क्रिप्टेड `VYAJBKP1` अपलोड (SHA-256 Readback सह)</h3>
            <div className="grid-form">
              <label>
                लक्ष्य Drive फोल्डर
                <select value={uploadFolder} onChange={e => setUploadFolder(e.target.value as DriveFolderName)}>
                  {DRIVE_FOLDERS.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
              <label>
                ६४-अंकी Recovery Key *
                <input type="password" autoComplete="off" value={recoveryKey} onChange={e => setRecoveryKey(e.target.value)} placeholder="XXXX-XXXX-..." required />
              </label>
            </div>
            <div className="actions">
              <button type="submit" className="primary" disabled={driveBusy || !driveConnected || !settings.driveManifest}>
                ☁️ Drive वर एन्क्रिप्टेड अपलोड व Readback करा
              </button>
              <button type="button" disabled={driveBusy || !recoveryKey.trim()} onClick={handleSaveLocalDeviceBackup}>
                {nativeHost ? '📱 फोन VyajBackups मध्ये सेव्ह करा' : '💾 लोकल Readback पडताळणी'}
              </button>
            </div>
          </form>

          <div className="card stack">
            <h3>📂 Drive बॅकअप ब्राउझर व १-क्लिक सुरक्षित रिस्टोअर</h3>
            <div className="actions">
              <select value={browseFolder} onChange={e => setBrowseFolder(e.target.value as DriveFolderName)}>
                {DRIVE_FOLDERS.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
              <button type="button" disabled={driveBusy || !driveConnected || !settings.driveManifest} onClick={handleBrowseDriveFolder}>
                🔍 फोल्डरमधील बॅकअप्स पहा
              </button>
              {cleanupCandidates.length > 0 && (
                <button type="button" disabled={driveBusy || !driveConnected} onClick={handleSafeRetentionCleanup}>
                  🧹 सुरक्षित क्लीनअप ({cleanupCandidates.length})
                </button>
              )}
            </div>
            {driveFiles.map(f => (
              <div key={f.fileId} className="row-item row-main">
                <div>
                  <strong>{f.name}</strong>
                  <div className="muted">{f.modifiedTime ? f.modifiedTime.slice(0, 19).replace('T', ' ') : ''} · {f.byteLength} bytes</div>
                </div>
                <button type="button" className="primary" disabled={driveBusy} onClick={() => handleRestoreFromDrive(f)}>
                  ⬇️ नवीन Stream मध्ये Restore
                </button>
              </div>
            ))}
          </div>

          {settings.receipts.length > 0 && (
            <div className="card stack">
              <h3>सत्यापित Drive बॅकअप पावत्या ({settings.receipts.length})</h3>
              {settings.receipts.slice(0, 10).map(r => (
                <div key={`${r.fileId}_${r.verifiedAt}`} className="row-item row-main">
                  <span><b>{r.folder}</b> · {r.fileName} ({r.businessDate})</span>
                  <span className="muted">SHA: {r.fingerprint.slice(0, 12)}...</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'firebase' && (
        <div className="stack">
          <form className="card stack" onSubmit={handlePrepareFirebase}>
            <h3>पायरी १: नवीन Firebase Spark प्रोजेक्ट कॉन्फिग (जुना `hishob-4b548` ब्लॉक आहे)</h3>
            <p className="muted">फक्त सार्वजनिक Web Config टाका. Firestore मध्ये कधीही plaintext डेटा जात नाही — फक्त AES-256-GCM एन्क्रिप्टेड सेगमेंट्स जातात.</p>
            <div className="grid-form">
              <label>Firebase Project ID *<input value={fbProjectId} onChange={e => setFbProjectId(e.target.value)} placeholder="vyaj-infinity-x-prod" required /></label>
              <label>Web API Key *<input value={fbApiKey} onChange={e => setFbApiKey(e.target.value)} placeholder="AIza..." required /></label>
              <label>Web App ID *<input value={fbAppId} onChange={e => setFbAppId(e.target.value)} placeholder="1:...:web:..." required /></label>
              <label>Verified Owner UID *<input value={fbOwnerUid} onChange={e => setFbOwnerUid(e.target.value)} placeholder="Firebase Auth UID" required /></label>
            </div>
            <div className="actions">
              <button type="submit" className="primary" disabled={fbBusy}>
                {fbBusy ? 'तयार होत आहे...' : '⚙️ १. Firebase प्रोजेक्ट तयार करा'}
              </button>
              {fbReady && <button type="button" disabled={fbBusy} onClick={handleFirebaseSignOut}>साइन आउट</button>}
            </div>
            <div className="muted">स्थिती: <b>{fbSyncStatus}</b></div>
          </form>

          {fbReady && (
            <div className="card stack">
              <h3>पायरी २: मालक लॉगिन व Encrypted Segment Sync</h3>
              <div className="grid-form">
                <label>मालक ईमेल<input type="email" value={fbEmail} onChange={e => setFbEmail(e.target.value)} /></label>
                <label>पासवर्ड<input type="password" value={fbPassword} onChange={e => setFbPassword(e.target.value)} /></label>
              </div>
              <div className="actions">
                <button type="button" className="primary" disabled={fbBusy || !fbEmail || !fbPassword} onClick={() => handleFirebaseSignIn('email')}>
                  🔑 ईमेल लॉगिन
                </button>
                <button type="button" disabled={fbBusy} onClick={() => handleFirebaseSignIn('google')}>
                  🌐 Google Sign-In
                </button>
                <button type="button" disabled={fbBusy || !fbEmail || !fbPassword} onClick={handleSendEmailVerification}>
                  📧 Verification ईमेल पाठवा
                </button>
              </div>
              <div className="actions" style={{borderTop: '1px solid var(--border)', paddingTop: 10}}>
                <button type="button" className="primary" disabled={fbBusy || !fbVerified} onClick={handlePushEncryptedSync}>
                  ⬆️ Firestore वर Upload करा (Push)
                </button>
                <button type="button" disabled={fbBusy || !fbVerified} onClick={handlePullEncryptedSync}>
                  ⬇️ क्लाउडवरून सुरक्षित Pull करा (नवीन Stream)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'android' && (
        <div className="stack">
          <div className="card stack">
            <h3>Android Hardware Keystore + BiometricPrompt</h3>
            <div className="metrics">
              <article className="metric"><small>होस्ट मोड</small><strong>{nativeHost ? 'Android APK' : 'Web Browser'}</strong></article>
              <article className="metric"><small>Biometric हार्डवेअर</small><strong>{bioCap.available ? `✅ ${bioCap.provider}` : 'उपलब्ध नाही'}</strong></article>
              <article className="metric"><small>Biometric नोंदणी</small><strong>{bioCap.enrolled ? '✅ सक्रिय' : 'नोंदवलेले नाही'}</strong></article>
            </div>
            {nativeHost && bioCap.available && (
              <form className="stack" onSubmit={handleEnrollBiometric}>
                <label>
                  तुमचा सध्याचा ६ अंकी PIN (Android Keystore मध्ये एन्क्रिप्ट करून ठेवण्यासाठी)
                  <input type="password" inputMode="numeric" maxLength={6} value={bioPin} onChange={e => setBioPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
                </label>
                <div className="actions">
                  <button type="submit" className="primary">👆 Fingerprint / Face नोंदवा</button>
                  {bioCap.enrolled && (
                    <button
                      type="button"
                      onClick={() => {
                        clearNativeBiometricPin();
                        void checkBiometricSupport().then(setBioCap);
                        onNotify('Biometric नोंदणी काढली (PIN नेहमीप्रमाणे कार्यरत राहील).');
                      }}
                    >
                      Biometric काढा
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          <div className="card stack">
            <h3>Android WorkManager (५-तास बॅकअप व गोपनीय स्मरणपत्रे)</h3>
            <p className="muted">लॉक-स्क्रीनवर फक्त &ldquo;व्याज — स्मरणपत्र&rdquo; दिसते (ग्राहक नाव किंवा रक्कम कधीही नाही).</p>
            <div className="actions">
              <input type="number" min={1} max={24} style={{width: 90}} value={intervalHours} onChange={e => setIntervalHours(parseInt(e.target.value, 10) || 5)} />
              <button type="button" className="primary" onClick={handleScheduleWorkManager}>WorkManager वेळापत्रक अपडेट करा</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
