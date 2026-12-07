import {useCallback, useEffect, useRef, useState} from 'react';
import {
  createWebKeyVault,
  loadAppPreferences,
  registerNativeLifecycleHooks,
  saveAppPreferences,
  type AppPreferences,
  type VaultMeta
} from '@vyaj/security';
import {createIndexedDbSegmentPort} from '@vyaj/data';
import {buildDemoSandboxEvents, openEncryptedBusinessRepo, todayIstIso, type BusinessEvent, type EncryptedBusinessRepo} from '@vyaj/domain';
import {attachGlobalErrorMonitor, triggerSafeCacheCleanRecovery} from '@vyaj/guardian';
import {calendarDay} from '@vyaj/financial-core';
import {initialNavState, navTransition, type NavAction, type NavState} from './navigation/router.js';
import {LockScreen} from './components/LockScreen.js';
import {DashboardShell} from './components/DashboardShell.js';
import type {VaultStreamInfo} from './components/GuardianView.js';
import {downloadBytes} from './utils/download.js';

const OWNER_ID = 'primary-owner';
const DEFAULT_STREAM = 'business-ledger-v1';
const LAST_MANUAL_KEY = 'vyaj-last-manual-download-v1';

function isWeeklyBackupDueNow(): boolean {
  try {
    const last = localStorage.getItem(LAST_MANUAL_KEY);
    if (!last) return true;
    return calendarDay(todayIstIso()) - calendarDay(last) >= 7;
  } catch {
    return false;
  }
}

export function App() {
  const vaultRef = useRef(createWebKeyVault());
  const repoRef = useRef<EncryptedBusinessRepo | null>(null);
  const keyRef = useRef<CryptoKey | null>(null);

  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [meta, setMeta] = useState<VaultMeta | null>(null);
  const [availableStreams, setAvailableStreams] = useState<readonly VaultStreamInfo[]>([]);
  const [prefs, setPrefs] = useState<AppPreferences>(() => loadAppPreferences());
  const [nav, setNav] = useState<NavState>(initialNavState);
  const [renderTick, setRenderTick] = useState(0);
  const [toast, setToast] = useState('');
  const [errorToast, setErrorToast] = useState('');
  const [crashBanner, setCrashBanner] = useState(false);
  const [swWaiting, setSwWaiting] = useState<ServiceWorker | null>(null);
  const [weeklyBackupDue, setWeeklyBackupDue] = useState<boolean>(() => isWeeklyBackupDueNow());

  const lastActivityRef = useRef(Date.now());
  const navRef = useRef<NavState>(nav);
  navRef.current = nav;

  // Apply 4-Theme Enterprise Design System cleanly
  useEffect(() => {
    const activeTheme = prefs.enterpriseTheme || (prefs.theme === 'light' ? 'professional-light' : 'midnight-enterprise');
    document.documentElement.setAttribute('data-theme', activeTheme);
    document.body.setAttribute('data-theme', activeTheme);
    document.body.classList.toggle('light-mode', activeTheme === 'professional-light' || prefs.theme === 'light');
  }, [prefs.enterpriseTheme, prefs.theme]);

  // Global Redacted Error Monitor & Safe Crash Recovery Banner
  useEffect(() => attachGlobalErrorMonitor(() => setCrashBanner(true)), []);

  // 1-Click PWA Service Worker Update Watcher
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let active = true;
    navigator.serviceWorker.getRegistration().then(reg => {
      if (!active || !reg) return;
      if (reg.waiting) setSwWaiting(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const inst = reg.installing;
        inst?.addEventListener('statechange', () => {
          if (inst.state === 'installed' && navigator.serviceWorker.controller) {
            setSwWaiting(inst);
          }
        });
      });
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const dispatch = useCallback((action: NavAction) => {
    lastActivityRef.current = Date.now();
    setNav(prev => navTransition(prev, action).state);
  }, []);

  const lockNow = useCallback(() => {
    repoRef.current?.close();
    repoRef.current = null;
    keyRef.current = null;
    setToast('');
    setErrorToast('');
    setNav(prev => navTransition(prev, {type: 'lock'}).state);
  }, []);

  useEffect(() => {
    let active = true;
    vaultRef.current.getStatus(OWNER_ID).then(st => {
      if (!active) return;
      setInitialized(st.initialized);
      setMeta(st.meta);
      setBooting(false);
    }).catch(() => {
      if (active) setBooting(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const idleLockMs = prefs.autoLockMinutes * 60_000;
    const onVisibility = () => { if (document.visibilityState !== 'visible') lockNow(); };
    const onTouch = () => { lastActivityRef.current = Date.now(); };
    const timer = window.setInterval(() => {
      if (!nav.locked && Date.now() - lastActivityRef.current >= idleLockMs) lockNow();
    }, 1000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', lockNow);
    document.addEventListener('pointerdown', onTouch);
    document.addEventListener('keydown', onTouch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', lockNow);
      document.removeEventListener('pointerdown', onTouch);
      document.removeEventListener('keydown', onTouch);
    };
  }, [lockNow, nav.locked, prefs.autoLockMinutes]);

  useEffect(() => {
    return registerNativeLifecycleHooks({
      onBack: () => {
        const res = navTransition(navRef.current, {type: 'back'});
        if (res.effect === 'exit-request' || res.effect === 'unlock-required') return false;
        setNav(res.state);
        return true;
      },
      onPause: () => {
        lockNow();
      }
    });
  }, [lockNow]);

  useEffect(() => {
    if (!history.state || history.state.vyaj !== 'guard') {
      history.replaceState({vyaj: 'base'}, '');
      history.pushState({vyaj: 'guard'}, '');
    }
    let lastExitBackAt = 0;
    const onPop = () => {
      setNav(prev => {
        const res = navTransition(prev, {type: 'back'});
        if (!res.state.locked && res.effect !== 'exit-request') {
          history.pushState({vyaj: 'guard'}, '');
        } else if (!res.state.locked && res.effect === 'exit-request') {
          const now = Date.now();
          if (now - lastExitBackAt <= 2000) {
            try { window.close(); } catch { /* browser tab ignore */ }
          } else {
            lastExitBackAt = now;
            setToast('अ‍ॅप बंद करण्यासाठी पुन्हा Back दाबा.');
            history.pushState({vyaj: 'guard'}, '');
          }
        }
        return res.state;
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function handleUpdatePrefs(next: AppPreferences) {
    setPrefs(saveAppPreferences(next));
  }

  async function mountRepo(dbName: string, stream: string, dataKey: CryptoKey) {
    repoRef.current?.close();
    keyRef.current = dataKey;
    repoRef.current = await openEncryptedBusinessRepo({
      port: createIndexedDbSegmentPort(dbName),
      vault: vaultRef.current,
      owner: OWNER_ID,
      stream,
      key: dataKey
    });
    setAvailableStreams(await vaultRef.current.listStreams(OWNER_ID));
    setRenderTick(t => t + 1);
  }

  async function handleSetup(args: {businessName: string; pin: string}) {
    const res = await vaultRef.current.setup({ownerId: OWNER_ID, pin: args.pin, businessName: args.businessName});
    await mountRepo(res.meta.dbName, res.meta.activeStream ?? DEFAULT_STREAM, res.dataKey);
    setInitialized(true);
    setMeta(res.meta);
    // Keep LockScreen mounted until user copies their 64-hex Recovery Key & clicks Continue
    return {recoveryKeyFormatted: res.recoveryKeyFormatted, meta: res.meta};
  }

  function handleConfirmSetupDone() {
    if (repoRef.current) dispatch({type: 'unlock'});
  }

  async function handleUnlock(pin: string) {
    const res = await vaultRef.current.unlockWithPin(OWNER_ID, pin);
    await mountRepo(res.meta.dbName, res.meta.activeStream ?? DEFAULT_STREAM, res.dataKey);
    setMeta(res.meta);
    dispatch({type: 'unlock'});
  }

  async function handleResetPin(recoveryKey: string, newPin: string) {
    await vaultRef.current.resetPinWithRecovery(OWNER_ID, recoveryKey, newPin);
  }

  async function handleChangePin(oldPin: string, newPin: string) {
    await vaultRef.current.changePin(OWNER_ID, oldPin, newPin);
  }

  async function handleCreateDemoSandbox() {
    const repo = repoRef.current;
    if (!repo) throw new Error('SESSION_LOCKED');
    const demoEvents = buildDemoSandboxEvents(todayIstIso());
    const staged = await repo.stageEventsIntoNewStream(demoEvents, {
      newStreamId: `demo-sandbox-${Date.now()}`
    });
    await handleSwitchRestoredStream(
      staged.newStream,
      `🧪 स्वतंत्र Demo Sandbox (${staged.newStream}) सुरू झाले! खरा हिशोब Rollback साठी सुरक्षित आहे.`
    );
  }

  async function handleVerifyCriticalPin(pin: string): Promise<boolean> {
    try {
      await vaultRef.current.unlockWithPin(OWNER_ID, pin);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCommit(events: readonly BusinessEvent[], successMsg: string) {
    setToast('');
    setErrorToast('');
    const repo = repoRef.current;
    if (!repo) {
      setErrorToast('सत्र लॉक आहे. पुन्हा PIN ने अनलॉक करा.');
      return;
    }
    try {
      await repo.commit(events);
      if (repoRef.current !== repo) return;
      lastActivityRef.current = Date.now();
      setAvailableStreams(await vaultRef.current.listStreams(OWNER_ID));
      setRenderTick(t => t + 1);
      setToast(successMsg);
    } catch (err) {
      if (repoRef.current !== repo) return;
      setErrorToast(err instanceof Error ? `त्रुटी: ${err.message}` : 'व्यवहार जतन झाला नाही.');
    }
  }

  async function handleExportBackup(recoveryKey: string) {
    const repo = repoRef.current;
    if (!repo) throw new Error('SESSION_LOCKED');
    const out = await repo.exportEncryptedBackup(recoveryKey);
    downloadBytes(out.bytes, out.fileName, 'application/octet-stream');
    try { localStorage.setItem(LAST_MANUAL_KEY, todayIstIso()); } catch { /* ignore */ }
    setWeeklyBackupDue(false);
    return {fingerprint: out.fingerprint, fileName: out.fileName};
  }

  function handleToggleEmergencyReadOnly(enabled: boolean) {
    repoRef.current?.setEmergencyReadOnly(enabled);
    setRenderTick(t => t + 1);
    setToast(enabled ? 'Emergency Read-Only Mode चालू झाले.' : 'Emergency Read-Only Mode बंद झाले.');
  }

  async function handleSwitchRestoredStream(newStream: string, message: string) {
    if (!meta || !keyRef.current) throw new Error('SESSION_LOCKED');
    await vaultRef.current.setActiveStream(OWNER_ID, newStream);
    await mountRepo(meta.dbName, newStream, keyRef.current);
    setMeta({...meta, activeStream: newStream});
    setToast(message);
    dispatch({type: 'root', id: 'home'});
  }

  function handleApplySwUpdate() {
    if (!swWaiting) return;
    swWaiting.postMessage({type: 'SKIP_WAITING'});
    window.setTimeout(() => window.location.reload(), 250);
  }

  const banners = (
    <>
      {swWaiting && (
        <div className="toast ok no-print" style={{margin: '8px 16px'}}>
          <div className="row-main">
            <span>🚀 नवीन अपडेट उपलब्ध आहे (डेटा सुरक्षित राहील).</span>
            <button type="button" className="primary" onClick={handleApplySwUpdate}>आता अपडेट करा</button>
          </div>
        </div>
      )}
      {crashBanner && (
        <div className="toast err no-print" style={{margin: '8px 16px'}}>
          <div className="row-main">
            <span>⚠️ तांत्रिक त्रुटी आढळली. तुमचा एन्क्रिप्टेड डेटा १००% सुरक्षित आहे.</span>
            <div className="actions">
              <button type="button" onClick={() => window.location.reload()}>साधा Reload</button>
              <button type="button" className="primary" onClick={() => void triggerSafeCacheCleanRecovery()}>Safe Cache Clean</button>
              <button type="button" onClick={() => setCrashBanner(false)}>✕</button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (booting) {
    return <main className="lock-wrap"><p className="muted">VYAJ INFINITY X लोड होत आहे...</p></main>;
  }

  if (nav.locked || !repoRef.current) {
    return (
      <>
        {banners}
        <LockScreen
          initialized={initialized}
          businessName={meta?.businessName ?? 'व्याज हिशोब वही'}
          onSetup={handleSetup}
          onConfirmSetupDone={handleConfirmSetupDone}
          onUnlock={handleUnlock}
          onResetPin={handleResetPin}
        />
      </>
    );
  }

  const st = repoRef.current.getStorageStatus();
  void renderTick;

  return (
    <>
      {banners}
      <DashboardShell
        businessName={meta?.businessName ?? 'व्याज हिशोब वही'}
        repo={repoRef.current}
        ledger={repoRef.current.getLedger()}
        nav={nav}
        prefs={prefs}
        revision={st.revision}
        segments={st.segments}
        anchorShort={st.anchor.slice(0, 10)}
        emergencyReadOnly={st.emergencyReadOnly}
        availableStreams={availableStreams}
        weeklyBackupDue={weeklyBackupDue}
        toast={toast}
        errorToast={errorToast}
        dispatch={dispatch}
        onUpdatePrefs={handleUpdatePrefs}
        onCommit={handleCommit}
        onVerifyCriticalPin={handleVerifyCriticalPin}
        onNotify={msg => { setErrorToast(''); setToast(msg); }}
        onNotifyError={msg => { setToast(''); setErrorToast(msg); }}
        onExportBackup={handleExportBackup}
        onChangePin={handleChangePin}
        onCreateDemoSandbox={handleCreateDemoSandbox}
        onToggleEmergencyReadOnly={handleToggleEmergencyReadOnly}
        onSwitchRestoredStream={handleSwitchRestoredStream}
        onLockNow={lockNow}
      />
    </>
  );
}
