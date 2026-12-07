import {useEffect, useState, type FormEvent} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import {
  ALWAYS_ON_GUARDS,
  DEFAULT_DASHBOARD_WIDGETS,
  isFeatureActive,
  MODE_PRESETS,
  type AppPreferences,
  type DashboardWidgetId,
  type FeatureFlagKey,
  type EnterpriseThemeId,
  type OperatingMode
} from '@vyaj/security';
import {newStableId, todayIstIso, type BusinessEvent, type BusinessLedger} from '@vyaj/domain';
import type {NavLayout} from '../navigation/router.js';

interface MoreVaultViewProps {
  readonly ledger: BusinessLedger;
  readonly layout: NavLayout;
  readonly prefs: AppPreferences;
  readonly revision: number;
  readonly segments: number;
  readonly anchorShort: string;
  readonly onChangeLayout: (layout: NavLayout) => void;
  readonly onUpdatePrefs: (next: AppPreferences) => void;
  readonly onOpenGuardian: () => void;
  readonly onOpenSmart: () => void;
  readonly onOpenCloud: () => void;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onExportBackup: (recoveryKey: string) => Promise<{fingerprint: string; fileName: string}>;
  readonly onChangePin: (oldPin: string, newPin: string) => Promise<void>;
  readonly onCreateDemoSandbox: () => Promise<void>;
}

const FEATURE_LABELS: Readonly<Record<FeatureFlagKey, string>> = Object.freeze({
  udhaari: 'उधारी वही (Udhaari)',
  monthActivity: 'महिना नोंदी (4-Tab)',
  cashbook: 'कॅशबुक व बँक ताळमेळ',
  bankingControls: 'महिना लॉक व बँकिंग कंट्रोल्स',
  analyticsAndHealth: 'Business Health Score व Ageing',
  guardianFull: 'सिस्टम गार्डियन (Audit/Compare/Tests)',
  timeMachine: 'Time Machine ऐतिहासिक तुलना',
  versionCompare: 'Version Compare Snapshot',
  voiceAndOcr: 'मराठी व्हॉईस व OCR स्कॅनर',
  documentsVault: 'एन्क्रिप्टेड कागदपत्रे व्हॉल्ट'
});

const WIDGET_LABELS: Readonly<Record<DashboardWidgetId, string>> = Object.freeze({
  kpis: 'मुख्य पोर्टफोलिओ आकडे (KPIs)',
  dualRings: 'Dual-Ring वसुली व बाकी प्रोग्रेस बार्स',
  healthScore: 'Business Health Score (0–100)',
  annualChart: '१२-महिन्यांचा कामगिरी आलेख',
  alerts: 'वायदे अलर्ट्स पट्टी',
  quickActions: 'त्वरित कृती बटणे'
});

export function MoreVaultView({
  ledger,
  layout,
  prefs,
  revision,
  segments,
  anchorShort,
  onChangeLayout,
  onUpdatePrefs,
  onOpenGuardian,
  onOpenSmart,
  onOpenCloud,
  onCommit,
  onExportBackup,
  onChangePin,
  onCreateDemoSandbox
}: MoreVaultViewProps) {
  const today = todayIstIso();
  const biz = ledger.businessProfile();
  const recon = ledger.reconcile();
  const recycled = ledger.listRecycledItems();
  const auditLogs = ledger.listAuditLogs(50);

  const [subTab, setSubTab] = useState<'profile' | 'modes' | 'recycle' | 'audit' | 'vault'>('profile');

  // Business Profile & Settings form
  const [bizName, setBizName] = useState(biz.name);
  const [ownerName, setOwnerName] = useState(biz.ownerName ?? '');
  const [address, setAddress] = useState(biz.address);
  const [upiId, setUpiId] = useState(biz.upiId);
  const [selfWa, setSelfWa] = useState(biz.selfWaNumber);
  const [defaultRate, setDefaultRate] = useState(biz.defaultRate ?? '2');
  const [autoCashbook, setAutoCashbook] = useState(Boolean(biz.autoCashbookLink));

  useEffect(() => {
    const cur = ledger.businessProfile();
    setBizName(cur.name);
    setOwnerName(cur.ownerName ?? '');
    setAddress(cur.address);
    setUpiId(cur.upiId);
    setSelfWa(cur.selfWaNumber);
    setDefaultRate(cur.defaultRate ?? '2');
    setAutoCashbook(Boolean(cur.autoCashbookLink));
  }, [ledger]);

  // Backup / Lock state
  const [lockMonth, setLockMonth] = useState(today.slice(0, 7));
  const [recoveryKey, setRecoveryKey] = useState('');
  const [backupMsg, setBackupMsg] = useState('');
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [demoBusy, setDemoBusy] = useState(false);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    await onCommit(
      [{
        kind: 'business.profile',
        id: newStableId('bp'),
        date: today,
        profile: {
          name: bizName,
          ownerName,
          address,
          upiId,
          selfWaNumber: selfWa,
          defaultRate,
          autoCashbookLink: autoCashbook
        }
      }],
      'व्यवसाय प्रोफाइल व सेटिंग्ज सुरक्षित सेव्ह झाले.'
    );
  }

  async function handleExport(e: FormEvent) {
    e.preventDefault();
    setBackupMsg('एन्क्रिप्टेड बॅकअप तयार व पडताळणी होत आहे...');
    try {
      const res = await onExportBackup(recoveryKey);
      setRecoveryKey('');
      setBackupMsg(`डाउनलोड पूर्ण: ${res.fileName} (SHA-256: ${res.fingerprint.slice(0, 12)}...)`);
    } catch (err) {
      setBackupMsg(err instanceof Error ? err.message : 'बॅकअप अयशस्वी.');
    }
  }

  function moveWidget(id: DashboardWidgetId, dir: -1 | 1) {
    const arr = [...prefs.widgetOrder];
    const i = arr.indexOf(id);
    const j = i + dir;
    if (i === -1 || j < 0 || j >= arr.length) return;
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
    onUpdatePrefs({...prefs, widgetOrder: arr});
  }

  function toggleWidgetVisible(id: DashboardWidgetId) {
    const hidden = prefs.hiddenWidgets.includes(id)
      ? prefs.hiddenWidgets.filter(x => x !== id)
      : [...prefs.hiddenWidgets, id];
    onUpdatePrefs({...prefs, hiddenWidgets: hidden});
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <h2>⚙️ सेटिंग्ज, व्यवसाय प्रोफाइल, Recycle Bin व Audit</h2>
          <div className="actions">
            <button type="button" className="primary" onClick={onOpenGuardian}>🛡️ गार्डियन</button>
            <button type="button" onClick={onOpenSmart}>🔔 स्मार्ट/OCR</button>
            <button type="button" onClick={onOpenCloud}>☁️ Drive/Android</button>
          </div>
        </div>
        <div className="actions">
          <button type="button" aria-pressed={subTab === 'profile'} onClick={() => setSubTab('profile')}>🏪 प्रोफाइल व सेटिंग्ज</button>
          <button type="button" aria-pressed={subTab === 'modes'} onClick={() => setSubTab('modes')}>🎛️ मोड्स व डॅशबोर्ड</button>
          <button type="button" aria-pressed={subTab === 'recycle'} onClick={() => setSubTab('recycle')}>♻️ Recycle Bin ({recycled.length})</button>
          <button type="button" aria-pressed={subTab === 'audit'} onClick={() => setSubTab('audit')}>📋 Audit Log ({auditLogs.length})</button>
          <button type="button" aria-pressed={subTab === 'vault'} onClick={() => setSubTab('vault')}>💾 बॅकअप व लॉक</button>
        </div>
      </div>

      {subTab === 'profile' && (
        <form className="card stack" onSubmit={handleSaveProfile}>
          <h3>व्यवसाय प्रोफाइल व डीफॉल्ट सेटिंग्ज</h3>
          <div className="grid-form">
            <label>व्यवसायाचे नाव<input value={bizName} onChange={e => setBizName(e.target.value)} required /></label>
            <label>मालकाचे नाव<input value={ownerName} onChange={e => setOwnerName(e.target.value)} /></label>
            <label>स्वतःचा UPI ID (ऑफलाईन QR साठी)<input value={upiId} onChange={e => setUpiId(e.target.value)} placeholder="name@okaxis" /></label>
            <label>स्वतःचा WhatsApp नंबर<input value={selfWa} onChange={e => setSelfWa(e.target.value)} placeholder="98xxxxxxxx" /></label>
            <label>डीफॉल्ट व्याज दर (%)<input value={defaultRate} onChange={e => setDefaultRate(e.target.value)} /></label>
            <label>पत्ता (पावती / वचनचिठ्ठीसाठी)<input value={address} onChange={e => setAddress(e.target.value)} /></label>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={autoCashbook} onChange={e => setAutoCashbook(e.target.checked)} />
            <span>Auto-Cashbook Link प्राधान्य (वसुली/सेटलमेंट कॅशबुकमध्ये आपोआप जोडण्यासाठी)</span>
          </label>
          <button type="submit" className="primary">प्रोफाइल व सेटिंग्ज सेव्ह करा</button>
        </form>
      )}

      {subTab === 'modes' && (
        <div className="stack">
          <div className="card stack">
            <h3>ऑपरेटिंग मोड्स (Simple / Pro / Enterprise 360) व थीम</h3>
            <div className="actions">
              {(['simple', 'pro', 'enterprise360'] as OperatingMode[]).map(m => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={prefs.mode === m}
                  onClick={() => onUpdatePrefs({...prefs, mode: m, overrides: {}})}
                >
                  {MODE_PRESETS[m].labelMr}
                </button>
              ))}
              {(
                [
                  {id: 'midnight-enterprise', label: '🌌 Midnight Enterprise (Default)'},
                  {id: 'royal-black-gold', label: '👑 Royal Black & Gold'},
                  {id: 'professional-light', label: '☀️ Professional Light'},
                  {id: 'emerald-business', label: '🌲 Emerald Business'}
                ] as readonly {id: EnterpriseThemeId; label: string}[]
              ).map(t => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={prefs.enterpriseTheme === t.id}
                  onClick={() =>
                    onUpdatePrefs({
                      ...prefs,
                      enterpriseTheme: t.id,
                      theme: t.id === 'professional-light' ? 'light' : 'dark'
                    })
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="muted">{MODE_PRESETS[prefs.mode].descMr}</div>

            <h4>Adaptive Feature Manager (सुरक्षा नियम नेहमी ON राहतात)</h4>
            <div className="actions">
              {Object.keys(ALWAYS_ON_GUARDS).map(g => (
                <span key={g} className="pill">🔒 {g}: ALWAYS ON</span>
              ))}
            </div>
            <div className="grid-form">
              {(Object.keys(FEATURE_LABELS) as FeatureFlagKey[]).map(k => {
                const enabled = isFeatureActive(prefs, k);
                return (
                  <label key={k} className="check-row">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={e => onUpdatePrefs({...prefs, overrides: {...prefs.overrides, [k]: e.target.checked}})}
                    />
                    <span>{FEATURE_LABELS[k]}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="card stack">
            <div className="topbar">
              <h3>Custom Dashboard Layout (क्रम व लपवा/दाखवा)</h3>
              <button
                type="button"
                onClick={() => onUpdatePrefs({...prefs, widgetOrder: DEFAULT_DASHBOARD_WIDGETS, hiddenWidgets: []})}
              >
                ↺ Reset
              </button>
            </div>
            {prefs.widgetOrder.map((w, idx) => {
              const visible = !prefs.hiddenWidgets.includes(w);
              return (
                <div key={w} className="row-item row-main">
                  <label className="check-row">
                    <input type="checkbox" checked={visible} onChange={() => toggleWidgetVisible(w)} />
                    <span>{WIDGET_LABELS[w]}</span>
                  </label>
                  <div className="actions">
                    <button type="button" disabled={idx === 0} onClick={() => moveWidget(w, -1)}>↑</button>
                    <button type="button" disabled={idx === prefs.widgetOrder.length - 1} onClick={() => moveWidget(w, 1)}>↓</button>
                  </div>
                </div>
              );
            })}

            <h4>बॉटम नेव्हिगेशन लेआउट</h4>
            <div className="actions">
              {(['classic', 'advanced', 'business'] as NavLayout[]).map(m => (
                <button key={m} type="button" aria-pressed={layout === m} onClick={() => onChangeLayout(m)}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'recycle' && (
        <div className="card stack">
          <h3>♻️ Recycle Bin व बंद खाती ({recycled.length}) — कायमची डिलीट नाही</h3>
          {recycled.length === 0 ? (
            <p className="muted">Recycle Bin रिकामा आहे.</p>
          ) : (
            recycled.map(item => (
              <div key={`${item.kind}_${item.id}`} className="row-item row-main">
                <div>
                  <strong>{item.customerName}</strong> · {item.label} <span className="pill">{item.kind} ({item.status})</span>
                </div>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    if (item.kind === 'loan') {
                      void onCommit([{kind: 'loan.status', id: newStableId('res'), date: today, accountId: item.id, action: 'restore', note: 'Recycle Bin Restore'}], 'खाते पुन्हा सक्रिय (Restore) केले.');
                    } else {
                      void onCommit([{kind: 'document.restore', id: newStableId('dres'), date: today, docId: item.id, customerId: item.customerId}], 'कागदपत्र Restore झाले.');
                    }
                  }}
                >
                  ↩️ Restore करा
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="card stack">
          <h3>📋 अपरिवर्तनीय Audit Log (अलीकडील {auditLogs.length} नोंदी)</h3>
          {auditLogs.length === 0 ? (
            <p className="muted">अजून नोंदी नाहीत.</p>
          ) : (
            auditLogs.map(log => (
              <div key={log.id} className="row-item row-main">
                <div>
                  <strong>{log.labelMr}</strong> <span className="pill">{log.date}</span>
                  <div className="muted">{log.detail}</div>
                </div>
                <span className="muted">{log.kind}</span>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'vault' && (
        <div className="stack">
          <div className="card">
            <h3>स्टोरेज व ताळमेळ स्थिती</h3>
            <div className="metrics">
              <article className="metric"><small>ताळमेळ</small><strong>{recon.ok ? '✅ १००% जुळले' : '⚠️ विसंगती'}</strong></article>
              <article className="metric"><small>Trial Debit = Credit</small><strong>₹{formatPaise(recon.trialDebit)}</strong></article>
              <article className="metric"><small>Segmented Storage</small><strong>Rev #{revision} · {segments} Seg</strong><span className="muted">Head: {anchorShort}</span></article>
            </div>
          </div>

          <form className="card stack" onSubmit={handleExport}>
            <h3>एन्क्रिप्टेड बॅकअप डाउनलोड (VYAJBKP1)</h3>
            <label>६४-अंकी Recovery Key<input type="password" autoComplete="off" value={recoveryKey} onChange={e => setRecoveryKey(e.target.value)} placeholder="XXXX-XXXX-..." required /></label>
            <button type="submit" className="primary">सुरक्षित बॅकअप डाउनलोड करा</button>
            {backupMsg && <p className="muted">{backupMsg}</p>}
          </form>

          <div className="card stack">
            <h3>🔐 सुरक्षा नियंत्रण — PIN बदला व Auto-Lock वेळ</h3>
            <div className="actions">
              <span className="muted">ऑटो-लॉक निष्क्रियता वेळ:</span>
              {([1, 2, 5, 10] as const).map(mins => (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={prefs.autoLockMinutes === mins}
                  onClick={() => onUpdatePrefs({...prefs, autoLockMinutes: mins})}
                >
                  {mins} मिनिटे
                </button>
              ))}
            </div>
            <form
              className="stack"
              onSubmit={async e => {
                e.preventDefault();
                setPinMsg('');
                if (!/^\d{6}$/.test(oldPin) || !/^\d{6}$/.test(newPin)) {
                  setPinMsg('कृपया जुना व नवीन दोन्ही ६ अंकी PIN टाका.');
                  return;
                }
                if (newPin !== confirmNewPin) {
                  setPinMsg('नवीन दोन्ही PIN सारखे नाहीत.');
                  return;
                }
                try {
                  await onChangePin(oldPin, newPin);
                  setOldPin('');
                  setNewPin('');
                  setConfirmNewPin('');
                  setPinMsg('✅ ६ अंकी PIN सुरक्षित बदलला!');
                } catch (err) {
                  setPinMsg(err instanceof Error ? `PIN बदल अयशस्वी: ${err.message}` : 'अवैध जुना PIN.');
                }
              }}
            >
              <div className="grid-form">
                <label>जुना ६ अंकी PIN<input type="password" inputMode="numeric" maxLength={6} value={oldPin} onChange={e => setOldPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
                <label>नवीन ६ अंकी PIN<input type="password" inputMode="numeric" maxLength={6} value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
                <label>नवीन PIN पुन्हा टाका<input type="password" inputMode="numeric" maxLength={6} value={confirmNewPin} onChange={e => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
              </div>
              <button type="submit" className="primary">PIN बदला</button>
              {pinMsg && <p className="muted">{pinMsg}</p>}
            </form>
          </div>

          <div className="card stack">
            <h3>🧪 स्वतंत्र डेमो सँडबॉक्स (Manual Testing साठी)</h3>
            <p className="muted">
              खऱ्या हिशोबाला अजिबात हात न लावता नवीन <code>demo-sandbox</code> Stream मध्ये नमुना ग्राहक, कर्जे, उधारी व वायदे तयार होतात. नंतर गार्डियनमधील Rollback मधून एका क्लिकवर खऱ्या Stream वर परत येता येते.
            </p>
            <button
              type="button"
              disabled={demoBusy}
              onClick={async () => {
                setDemoBusy(true);
                try { await onCreateDemoSandbox(); } finally { setDemoBusy(false); }
              }}
            >
              {demoBusy ? 'डेमो सँडबॉक्स तयार होत आहे...' : '🧪 नवीन Demo Sandbox Stream सुरू करा'}
            </button>
          </div>

          <div className="card stack">
            <h3>महिना लॉक करा (Period Lock)</h3>
            <p className="muted">सध्याचा लॉक महिना: <b>{ledger.lockedThrough ?? 'नाही'}</b></p>
            <div className="actions">
              <input type="month" value={lockMonth} onChange={e => setLockMonth(e.target.value)} />
              <button
                type="button"
                onClick={() => onCommit([{kind: 'period.lock', id: newStableId('lk'), date: today, throughMonth: lockMonth}], `${lockMonth} पर्यंतचे महिने लॉक झाले.`)}
              >
                महिना लॉक करा
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
