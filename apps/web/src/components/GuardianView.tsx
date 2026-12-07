import {useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import {shiftIsoDate, todayIstIso, type BusinessLedger, type EncryptedBusinessRepo} from '@vyaj/domain';
import {
  buildRedactedErrorReport,
  captureVersionBaseline,
  clearRedactedErrorLogs,
  compareSandboxBackup,
  compareWithVersionBaseline,
  computeLedgerHashProof,
  getRedactedErrorLogs,
  guardianAudit,
  guardianTimeMachine,
  loadBaselineLocal,
  runFinancialErrorScan,
  runInAppFinancialSelfTests,
  saveBaselineLocal,
  triggerSafeCacheCleanRecovery,
  verifyLedgerHashHead,
  type LedgerHashProof,
  type SandboxRestorePreview,
  type SelfTestSuiteResult,
  type VersionBaseline
} from '@vyaj/guardian';
import {
  buildLegacyImportPlan,
  reviewLegacyEncryptedArchive,
  type LegacyImportPlan,
  type LegacyReviewReport
} from '@vyaj/migration';

export interface VaultStreamInfo {
  readonly stream: string;
  readonly revision: number;
  readonly anchor: string;
  readonly updatedAt: number;
  readonly active: boolean;
}

interface GuardianViewProps {
  readonly repo: EncryptedBusinessRepo;
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly emergencyReadOnly: boolean;
  readonly availableStreams: readonly VaultStreamInfo[];
  readonly onOpenCustomer: (customerId: string) => void;
  readonly onToggleEmergencyReadOnly: (enabled: boolean) => void;
  readonly onSwitchRestoredStream: (newStream: string, message: string) => Promise<void>;
}

type GuardianTab = 'audit' | 'detector' | 'compare' | 'selftests' | 'crash' | 'timemachine' | 'sandbox' | 'legacy';

export function GuardianView({
  repo,
  ledger,
  month,
  mask,
  emergencyReadOnly,
  availableStreams,
  onOpenCustomer,
  onToggleEmergencyReadOnly,
  onSwitchRestoredStream
}: GuardianViewProps) {
  const today = todayIstIso();
  const [tab, setTab] = useState<GuardianTab>('audit');

  // Hash chain state
  const [proof, setProof] = useState<LedgerHashProof | null>(null);
  const [expectedHead, setExpectedHead] = useState('');
  const [headCheckMsg, setHeadCheckMsg] = useState('');

  // Version Compare state
  const [baseline, setBaseline] = useState<VersionBaseline | null>(() => loadBaselineLocal());

  // Self-Test state
  const [selfTestRes, setSelfTestRes] = useState<SelfTestSuiteResult | null>(null);

  // Crash Monitor state
  const [crashTick, setCrashTick] = useState(0);

  // Time Machine state
  const [baseDate, setBaseDate] = useState(shiftIsoDate(today, -30));
  const [asOfDate, setAsOfDate] = useState(today);

  // VYAJBKP1 Sandbox Restore state
  const [backupFileBytes, setBackupFileBytes] = useState<Uint8Array | null>(null);
  const [backupFileName, setBackupFileName] = useState('');
  const [restoreKey, setRestoreKey] = useState('');
  const [sandboxPreview, setSandboxPreview] = useState<Readonly<{preview: SandboxRestorePreview; fingerprint: string}> | null>(null);
  const [restoreMsg, setRestoreMsg] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);

  // Legacy .enc.json Review + Reversible Sandbox Importer state
  const [legacyText, setLegacyText] = useState('');
  const [legacyOwner, setLegacyOwner] = useState('');
  const [legacyPasskey, setLegacyPasskey] = useState('');
  const [legacyFallbackRate, setLegacyFallbackRate] = useState('0');
  const [legacyReport, setLegacyReport] = useState<LegacyReviewReport | null>(null);
  const [importPlan, setImportPlan] = useState<LegacyImportPlan | null>(null);
  const [importConfirmed, setImportConfirmed] = useState(false);
  const [legacyBusy, setLegacyBusy] = useState(false);
  const [legacyErr, setLegacyErr] = useState('');

  const audit = useMemo(() => guardianAudit(ledger, today), [ledger, today]);
  const errorScan = useMemo(() => runFinancialErrorScan(ledger, month), [ledger, month]);
  const versionDiff = useMemo(
    () => (baseline ? compareWithVersionBaseline(ledger, baseline, today) : null),
    [ledger, baseline, today]
  );
  const crashLogs = useMemo(() => {
    void crashTick;
    return getRedactedErrorLogs();
  }, [crashTick]);

  const timeMachine = useMemo(() => {
    try {
      return {ok: true as const, data: guardianTimeMachine(ledger, baseDate, asOfDate)};
    } catch (err) {
      return {ok: false as const, error: err instanceof Error ? err.message : 'तारीख अवैध'};
    }
  }, [ledger, baseDate, asOfDate]);

  async function runHashProof() {
    setHeadCheckMsg('SHA-256 साखळी पडताळणी सुरू आहे...');
    const p = await computeLedgerHashProof(ledger, repo.stream);
    setProof(p);
    if (expectedHead.trim()) {
      try {
        const matched = verifyLedgerHashHead(p, expectedHead);
        setHeadCheckMsg(matched ? '✅ स्वतंत्र Head १००% जुळले.' : '⚠️ स्वतंत्र Head जुळले नाही!');
      } catch {
        setHeadCheckMsg('अवैध ६४-अंकी SHA-256 Head.');
      }
    } else {
      setHeadCheckMsg('SHA-256 Hash Chain तयार झाली.');
    }
  }

  async function handleSelectBackupFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupFileBytes(new Uint8Array(await file.arrayBuffer()));
    setBackupFileName(file.name);
    setSandboxPreview(null);
    setRestoreMsg('');
    e.target.value = '';
  }

  async function handlePreviewSandbox(e: FormEvent) {
    e.preventDefault();
    if (!backupFileBytes) return;
    setRestoreBusy(true);
    try {
      const opened = await repo.openBackupForSandbox(backupFileBytes, restoreKey);
      const preview = compareSandboxBackup(ledger, opened.sandboxLedger, today);
      setSandboxPreview({preview, fingerprint: opened.fingerprint});
      setRestoreMsg('सँडबॉक्स प्रिव्ह्यू तयार (लाइव्ह डेटा अबाधित).');
    } catch (err) {
      setSandboxPreview(null);
      setRestoreMsg(err instanceof Error ? `पडताळणी अयशस्वी: ${err.message}` : 'अवैध फाईल किंवा Key.');
    } finally {
      setRestoreBusy(false);
    }
  }

  async function handleApplyStagedRestore() {
    if (!backupFileBytes || !sandboxPreview) return;
    setRestoreBusy(true);
    try {
      const staged = await repo.stageRestoreIntoNewStream(backupFileBytes, restoreKey);
      setRestoreKey('');
      setBackupFileBytes(null);
      setSandboxPreview(null);
      await onSwitchRestoredStream(staged.newStream, `नवीन सुरक्षित Stream (${staged.newStream}) सुरू झाला.`);
    } catch (err) {
      setRestoreMsg(err instanceof Error ? `रिस्टोअर अयशस्वी: ${err.message}` : 'रिस्टोअर त्रुटी.');
    } finally {
      setRestoreBusy(false);
    }
  }

  async function handleLegacyFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLegacyText(await file.text());
    setLegacyReport(null);
    setImportPlan(null);
    setImportConfirmed(false);
    setLegacyErr('');
    e.target.value = '';
  }

  async function handleRunLegacyReview(e: FormEvent) {
    e.preventDefault();
    setLegacyErr('');
    setLegacyReport(null);
    setImportPlan(null);
    setImportConfirmed(false);
    setLegacyBusy(true);
    const pass = legacyPasskey;
    try {
      const rep = await reviewLegacyEncryptedArchive(legacyText, pass, legacyOwner);
      setLegacyReport(rep);
      if (!rep.partial) {
        setImportPlan(await buildLegacyImportPlan({
          rawText: legacyText,
          passkey: pass,
          expectedOwnerUid: legacyOwner,
          targetOwnerId: repo.owner,
          migrationDate: today,
          fallbackRatePercent: legacyFallbackRate
        }));
      }
      setLegacyPasskey('');
    } catch (err) {
      setLegacyPasskey('');
      setLegacyErr(err instanceof Error ? `तपासणी थांबली: ${err.message}` : 'अवैध फाईल.');
    } finally {
      setLegacyBusy(false);
    }
  }

  async function handleStageLegacyImport() {
    if (!importPlan || !importPlan.exactReconciled || !importConfirmed) return;
    setLegacyBusy(true);
    try {
      const staged = await repo.stageEventsIntoNewStream(importPlan.events);
      setImportPlan(null);
      setLegacyReport(null);
      setLegacyText('');
      setImportConfirmed(false);
      await onSwitchRestoredStream(staged.newStream, `जुना v16 डेटा सुरक्षित Stream (${staged.newStream}) मध्ये मायग्रेट झाला.`);
    } catch (err) {
      setLegacyErr(err instanceof Error ? `मायग्रेशन अयशस्वी: ${err.message}` : 'मायग्रेशन त्रुटी.');
    } finally {
      setLegacyBusy(false);
    }
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>🛡️ सिस्टम गार्डियन (Guardian Enterprise 360)</h2>
            <div className="muted">
              Stream: <b>{repo.stream}</b> · Health: <b>{errorScan.score}/100</b> · Replay: {audit.ok ? '✅ PASS' : '⚠️ CHECK'}
            </div>
          </div>
        </div>
        <div className="actions">
          <button type="button" aria-pressed={tab === 'audit'} onClick={() => setTab('audit')}>🛡️ ऑडिट/Hash</button>
          <button type="button" aria-pressed={tab === 'detector'} onClick={() => setTab('detector')}>🔍 Error Scan ({errorScan.issues.length})</button>
          <button type="button" aria-pressed={tab === 'compare'} onClick={() => setTab('compare')}>⚖️ Version Compare</button>
          <button type="button" aria-pressed={tab === 'selftests'} onClick={() => setTab('selftests')}>🧪 Self-Tests</button>
          <button type="button" aria-pressed={tab === 'crash'} onClick={() => setTab('crash')}>🚨 Crash/Cache ({crashLogs.length})</button>
          <button type="button" aria-pressed={tab === 'timemachine'} onClick={() => setTab('timemachine')}>⏳ Time Machine</button>
          <button type="button" aria-pressed={tab === 'sandbox'} onClick={() => setTab('sandbox')}>📦 रिस्टोअर/Rollback</button>
          <button type="button" aria-pressed={tab === 'legacy'} onClick={() => setTab('legacy')}>🗂️ v16 मायग्रेशन</button>
        </div>
      </div>

      {tab === 'audit' && (
        <div className="stack">
          <div className="metrics">
            <article className="metric"><small>संपूर्ण Replay</small><strong>{audit.replayMatches ? '✅ PASS' : '❌ FAIL'}</strong></article>
            <article className="metric"><small>Trial Debit = Credit</small><strong>{mask(formatPaise(audit.trialDebit))}</strong></article>
            <article className="metric"><small>तपासलेली खाती / नोंदी</small><strong>{audit.checkedAccounts} / {audit.checkedEntries}</strong></article>
            <article className="metric"><small>Emergency Lock</small><strong>{emergencyReadOnly ? '🛑 ON' : '🔓 OFF'}</strong></article>
          </div>
          <div className="card stack">
            <h3>SHA-256 Hash Chain व Emergency Read-Only</h3>
            <label>स्वतंत्र SHA-256 Head (तुलनेसाठी ऐच्छिक)<input value={expectedHead} onChange={e => setExpectedHead(e.target.value)} /></label>
            <div className="actions">
              <button type="button" className="primary" onClick={runHashProof}>SHA-256 तपासा</button>
              <button type="button" onClick={() => onToggleEmergencyReadOnly(!emergencyReadOnly)}>
                {emergencyReadOnly ? '🔓 Read-Only बंद करा' : '🛑 Emergency Read-Only चालू करा'}
              </button>
            </div>
            {headCheckMsg && <p className="muted">{headCheckMsg}</p>}
            {proof && <pre className="recovery-box">{`Rev: ${proof.revision} · Entries: ${proof.journalEntries}
Proof Head: ${proof.head}`}</pre>}
          </div>
        </div>
      )}

      {tab === 'detector' && (
        <div className="card stack">
          <h3>आर्थिक त्रुटी व ₹0 व्याज खाती शोध (Score: {errorScan.score}/100)</h3>
          <div className="metrics">
            <article className="metric"><small>सक्रिय कर्जे</small><strong>{errorScan.activeLoans}</strong></article>
            <article className="metric"><small>₹0 व्याज खाती</small><strong>{errorScan.zeroInterestCount}</strong></article>
            <article className="metric"><small>गंभीर (Critical)</small><strong>{errorScan.criticalCount}</strong></article>
            <article className="metric"><small>चेतावणी (Warning)</small><strong>{errorScan.warningCount}</strong></article>
          </div>
          {errorScan.issues.length === 0 ? (
            <p className="muted">✅ कोणतीही आर्थिक विसंगती किंवा चेतावणी आढळली नाही.</p>
          ) : (
            errorScan.issues.map((iss, idx) => (
              <div key={`${iss.code}_${idx}`} className="row-item row-main">
                <div>
                  <strong>{iss.title}</strong> <span className="pill">{iss.severity}</span>
                  <div className="muted">{iss.detail}</div>
                </div>
                {iss.customerId && <button type="button" onClick={() => onOpenCustomer(iss.customerId!)}>पहा →</button>}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'compare' && (
        <div className="card stack">
          <h3>⚖️ Version Compare (अपडेटपूर्वी विरुद्ध नंतर पैशा-पैशाची तुलना)</h3>
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                const snap = captureVersionBaseline(ledger, today, `Snapshot Rev #${ledger.revision}`);
                saveBaselineLocal(snap);
                setBaseline(snap);
              }}
            >
              📸 सध्याचा Baseline Snapshot जतन करा
            </button>
          </div>
          {!versionDiff ? (
            <p className="muted">तुलनेसाठी आधी वरील बटनाने Baseline जतन करा.</p>
          ) : (
            <div className="stack">
              <div className="muted">
                Baseline: <b>{versionDiff.baselineLabel}</b> ({new Date(versionDiff.baselineSavedAt).toLocaleString('en-IN')}) ·{' '}
                <b>{versionDiff.allMatched ? '✅ १००% जुळले' : '⚡ बदल आढळले'}</b>
              </div>
              {versionDiff.metrics.map(m => (
                <div key={m.key} className="row-item row-main">
                  <span>{m.labelMr}</span>
                  <span>
                    आधी: {mask(formatPaise(m.before))} → आता: <b>{mask(formatPaise(m.after))}</b> ({m.matched ? '✅ 0' : `Δ ₹${formatPaise(m.delta)}`})
                  </span>
                </div>
              ))}
              {versionDiff.changedAccounts.map(c => (
                <div key={c.accountId} className="muted">• {c.name}: {c.change}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'selftests' && (
        <div className="card stack">
          <h3>🧪 In-App Live Financial Self-Tests (१२ गणिती चाचण्या)</h3>
          <button type="button" className="primary" onClick={() => setSelfTestRes(runInAppFinancialSelfTests())}>
            ▶ सर्व १२ BigInt चाचण्या आता चालवा
          </button>
          {selfTestRes && (
            <div className="stack">
              <strong>निकाल: {selfTestRes.passed} / {selfTestRes.total} {selfTestRes.allPassed ? '✅ ALL PASS' : '❌ FAIL'}</strong>
              {selfTestRes.results.map(r => (
                <div key={r.name} className="row-item row-main">
                  <span>{r.ok ? '✅' : '❌'} {r.name}</span>
                  <span className="muted">{r.actual}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'crash' && (
        <div className="card stack">
          <h3>🚨 Redacted Crash Monitor व Safe Cache Clean Recovery</h3>
          <p className="muted">लॉग्समध्ये ग्राहकाचे नाव किंवा रक्कम कधीही जतन होत नाही. Safe Cache Clean Recovery मुळे तुमचा एन्क्रिप्टेड डेटा सुरक्षित राहून फक्त PWA कॅश ताजा होतो.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => void triggerSafeCacheCleanRecovery()}>
              🧹 Safe Cache Clean Recovery (डेटा सुरक्षित)
            </button>
            <button type="button" onClick={() => navigator.clipboard?.writeText(buildRedactedErrorReport())}>📋 लॉग कॉपी</button>
            <button type="button" onClick={() => { clearRedactedErrorLogs(); setCrashTick(t => t + 1); }}>🗑️ लॉग साफ करा</button>
          </div>
          {crashLogs.length === 0 ? (
            <p className="muted">✅ कोणतीही तांत्रिक त्रुटी नोंदवलेली नाही.</p>
          ) : (
            crashLogs.map(l => (
              <div key={l.id} className="row-item">
                <b>[{l.source}]</b> {l.count > 1 ? `(x${l.count}) ` : ''}{l.message}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'timemachine' && (
        <div className="card stack">
          <h3>⏳ Time Machine — ऐतिहासिक तारीख तुलना (Read-Only)</h3>
          <div className="grid-form">
            <label>पूर्वीची तारीख<input type="date" value={baseDate} onChange={e => setBaseDate(e.target.value)} /></label>
            <label>तुलना तारीख<input type="date" value={asOfDate} onChange={e => setAsOfDate(e.target.value)} /></label>
          </div>
          {!timeMachine.ok ? (
            <p className="error">{timeMachine.error}</p>
          ) : (
            <div className="metrics">
              <article className="metric"><small>मुद्दल फरक</small><strong>{mask(formatPaise(timeMachine.data.delta.loanPrincipal))}</strong></article>
              <article className="metric"><small>व्याज बाकी फरक</small><strong>{mask(formatPaise(timeMachine.data.delta.interestDue))}</strong></article>
              <article className="metric"><small>उधारी फरक</small><strong>{mask(formatPaise(timeMachine.data.delta.udhaari))}</strong></article>
              <article className="metric"><small>रोख + बँक फरक</small><strong>{mask(formatPaise(timeMachine.data.delta.cashNet + timeMachine.data.delta.bankNet))}</strong></article>
            </div>
          )}
        </div>
      )}

      {tab === 'sandbox' && (
        <div className="stack">
          <div className="card stack">
            <h3>📦 VYAJBKP1 सँडबॉक्स प्रिव्ह्यू व सुरक्षित रिस्टोअर</h3>
            <form className="stack" onSubmit={handlePreviewSandbox}>
              <label>
                `.vyajbkp` बॅकअप फाईल {backupFileName && `(${backupFileName})`}
                <input type="file" accept=".vyajbkp,application/octet-stream" onChange={handleSelectBackupFile} />
              </label>
              <label>६४-अंकी Recovery Key<input type="password" autoComplete="off" value={restoreKey} onChange={e => setRestoreKey(e.target.value)} required /></label>
              <button type="submit" className="primary" disabled={restoreBusy || !backupFileBytes}>सँडबॉक्समध्ये तपासा</button>
            </form>
            {restoreMsg && <p className="muted">{restoreMsg}</p>}
            {sandboxPreview && (
              <div className="stack">
                <div className="metrics">
                  <article className="metric"><small>संबंध</small><strong>{sandboxPreview.preview.relationship}</strong></article>
                  <article className="metric"><small>Revision</small><strong>{sandboxPreview.preview.currentRevision} → {sandboxPreview.preview.archiveRevision}</strong></article>
                  <article className="metric"><small>बॅकअप मुद्दल</small><strong>{mask(formatPaise(sandboxPreview.preview.archiveTotals.principal))}</strong></article>
                </div>
                <button type="button" className="primary" disabled={restoreBusy} onClick={handleApplyStagedRestore}>
                  ✅ नवीन सुरक्षित Stream वर रिस्टोअर लागू करा
                </button>
              </div>
            )}
          </div>
          <div className="card stack">
            <h3>↩️ Stream History व Instant Rollback ({availableStreams.length})</h3>
            {availableStreams.map(st => (
              <div key={st.stream} className="row-item row-main">
                <div><strong>{st.stream}</strong> {st.active && <span className="pill">ACTIVE</span>} · Rev #{st.revision}</div>
                {!st.active && <button type="button" onClick={() => onSwitchRestoredStream(st.stream, `Stream Rollback: ${st.stream}`)}>↩️ हा Stream सुरू करा</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'legacy' && (
        <div className="card stack">
          <h3>🗂️ जुन्या अ‍ॅपचा `.enc.json` रिव्ह्यू व Reversible मायग्रेशन (v16 Format-3)</h3>
          <form className="stack" onSubmit={handleRunLegacyReview}>
            <label>जुनी `.enc.json` फाईल<input type="file" accept=".json,.enc.json,application/json" onChange={handleLegacyFile} /></label>
            <div className="grid-form">
              <label>Owner UID<input value={legacyOwner} onChange={e => setLegacyOwner(e.target.value)} required /></label>
              <label>Passkey<input type="password" value={legacyPasskey} onChange={e => setLegacyPasskey(e.target.value)} required /></label>
              <label>Fallback दर (%)<input value={legacyFallbackRate} onChange={e => setLegacyFallbackRate(e.target.value)} /></label>
            </div>
            <button type="submit" className="primary" disabled={legacyBusy || !legacyText}>१. रीड-ओन्ली पडताळणी व Dry-Run ताळमेळ</button>
          </form>
          {legacyErr && <p className="error">{legacyErr}</p>}
          {legacyReport && (
            <div className="metrics">
              <article className="metric"><small>Borrowers / Udhaari</small><strong>{legacyReport.counts.borrowers} / {legacyReport.counts.udhaari}</strong></article>
              <article className="metric"><small>नोंदवलेले मुद्दल</small><strong>{mask(formatPaise(legacyReport.recordedSumsPaise.borrowerPrincipal))}</strong></article>
              <article className="metric"><small>Partial?</small><strong>{legacyReport.partial ? '⚠️ BLOCKED' : 'नाही'}</strong></article>
            </div>
          )}
          {importPlan && (
            <div className="stack">
              <div className="muted">अचूक ताळमेळ: <b>{importPlan.exactReconciled ? '✅ १००% जुळले' : '❌ विसंगती'}</b> · इव्हेंट्स: {importPlan.events.length}</div>
              <label className="check-row">
                <input type="checkbox" checked={importConfirmed} onChange={e => setImportConfirmed(e.target.checked)} />
                <span>मी ताळमेळ तपासला आहे. नवीन सुरक्षित Stream वर इम्पोर्ट मंजूर आहे.</span>
              </label>
              <button type="button" className="primary" disabled={legacyBusy || !importPlan.exactReconciled || !importConfirmed} onClick={handleStageLegacyImport}>
                ✅ नवीन सुरक्षित Stream मध्ये इम्पोर्ट करा
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
