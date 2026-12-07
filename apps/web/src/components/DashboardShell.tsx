import {Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode} from 'react';
import {emi, formatPaise, parseRate, parseRupees, simpleInterest} from '@vyaj/financial-core';
import {
  isFeatureActive,
  MODE_PRESETS,
  type AppPreferences,
  type EnterpriseThemeId,
  type OperatingMode
} from '@vyaj/security';
import {todayIstIso, type BusinessEvent, type BusinessLedger, type EncryptedBusinessRepo} from '@vyaj/domain';
import {computeBusinessHealthScore, portfolioAgeingAndRisk} from '@vyaj/intelligence';
import {
  BOTTOM_BARS,
  getPrimarySection,
  type NavAction,
  type NavState,
  type RootId
} from '../navigation/router.js';
import {CustomersView} from './CustomersView.js';
import {CollectionDayView} from './CollectionDayView.js';
import {InlineCustomerCards} from './InlineCustomerCards.js';
import {
  BusinessAnalyticsView,
  CapitalManagementView,
  EnterpriseHubView,
  InterestManagementView,
  SecurityPrivacyCenterView,
  SmartNotesCenterView,
  TransactionCenterView
} from './EnterpriseModulesView.js';
import type {VaultStreamInfo} from './GuardianView.js';

const Customer360View = lazy(() => import('./Customer360View.js').then(m => ({default: m.Customer360View})));
const UdhaariView = lazy(() => import('./UdhaariView.js').then(m => ({default: m.UdhaariView})));
const MoreVaultView = lazy(() => import('./MoreVaultView.js').then(m => ({default: m.MoreVaultView})));
const CashbookView = lazy(() => import('./CashbookView.js').then(m => ({default: m.CashbookView})));
const MonthsView = lazy(() => import('./MonthsView.js').then(m => ({default: m.MonthsView})));
const ReportsView = lazy(() => import('./ReportsView.js').then(m => ({default: m.ReportsView})));
const SmartRemindersView = lazy(() => import('./SmartRemindersView.js').then(m => ({default: m.SmartRemindersView})));
const GuardianView = lazy(() => import('./GuardianView.js').then(m => ({default: m.GuardianView})));
const CloudSyncView = lazy(() => import('./CloudSyncView.js').then(m => ({default: m.CloudSyncView})));

class ViewErrorBoundary extends Component<
  {readonly resetKey: string; readonly onHome: () => void; readonly children: ReactNode},
  {readonly hasError: boolean}
> {
  override state = {hasError: false};

  static getDerivedStateFromError() {
    return {hasError: true};
  }

  override componentDidUpdate(prevProps: {readonly resetKey: string}) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({hasError: false});
    }
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="card stack">
          <h3>⚠️ ही स्क्रीन सध्या लोड होऊ शकली नाही</h3>
          <p className="muted">तुमचा एन्क्रिप्टेड डेटा १००% सुरक्षित आहे. ऑफलाईन असताना पहिल्यांदा उघडत असल्यास इंटरनेट जोडून पुन्हा प्रयत्न करा.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => this.setState({hasError: false})}>पुन्हा प्रयत्न करा</button>
            <button type="button" onClick={this.props.onHome}>होमवर जा</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface DashboardShellProps {
  readonly businessName: string;
  readonly repo: EncryptedBusinessRepo;
  readonly ledger: BusinessLedger;
  readonly nav: NavState;
  readonly prefs: AppPreferences;
  readonly revision: number;
  readonly segments: number;
  readonly anchorShort: string;
  readonly emergencyReadOnly: boolean;
  readonly availableStreams: readonly VaultStreamInfo[];
  readonly weeklyBackupDue: boolean;
  readonly toast: string;
  readonly errorToast: string;
  readonly dispatch: (action: NavAction) => void;
  readonly onUpdatePrefs: (next: AppPreferences) => void;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onVerifyCriticalPin: (pin: string) => Promise<boolean>;
  readonly onNotify: (msg: string) => void;
  readonly onNotifyError: (msg: string) => void;
  readonly onExportBackup: (recoveryKey: string) => Promise<{fingerprint: string; fileName: string}>;
  readonly onChangePin: (oldPin: string, newPin: string) => Promise<void>;
  readonly onCreateDemoSandbox: () => Promise<void>;
  readonly onToggleEmergencyReadOnly: (enabled: boolean) => void;
  readonly onSwitchRestoredStream: (newStream: string, message: string) => Promise<void>;
  readonly onLockNow: () => void;
}

const BOTTOM_TAB_META: Readonly<Record<RootId, {icon: string; label: string}>> = {
  home: {icon: '🏠', label: 'Home'},
  months: {icon: '📅', label: 'Months'},
  new: {icon: '➕', label: 'नवीन'},
  cashbook: {icon: '📒', label: 'कॅशबुक'},
  collection: {icon: '💰', label: 'वसुली'},
  customers: {icon: '👥', label: 'ग्राहक'},
  reports: {icon: '📊', label: 'रिपोर्ट्स'},
  more: {icon: '⚙️', label: 'सेटिंग्ज'},
  day: {icon: '📅', label: 'दिवस'},
  udhaari: {icon: '🤝', label: 'उधारी'},
  calculator: {icon: '🧮', label: 'EMI'},
  smart: {icon: '🔔', label: 'स्मार्ट'},
  guardian: {icon: '🛡️', label: 'Guardian'},
  cloud: {icon: '☁️', label: 'क्लाउड'},
  capital: {icon: '🏦', label: 'भांडवल'},
  interest: {icon: '💹', label: 'व्याज'},
  transactions: {icon: '🧾', label: 'व्यवहार'},
  notes: {icon: '📝', label: 'नोंदी'},
  analytics: {icon: '📈', label: 'Analytics'},
  security: {icon: '🛡️', label: 'सुरक्षा'},
  hub: {icon: '☰', label: 'More'}
};

const MARATHI_MONTHS = [
  'जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून',
  'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'
];

function formatMarathiMonthLabel(ym: string): string {
  const parts = ym.split('-');
  const y = parts[0] ?? '2026';
  const mIdx = Math.max(0, Math.min(11, (parseInt(parts[1] ?? '1', 10) || 1) - 1));
  return `${MARATHI_MONTHS[mIdx]} ${y}`;
}

function RingSvg({pct, color}: {readonly pct: number; readonly color: string}) {
  const circ = 113.1;
  const clamped = Math.max(0, Math.min(100, Math.trunc(pct)));
  const offset = (circ * (1 - clamped / 100)).toFixed(1);
  return (
    <div className="ring-box" aria-label={`${clamped}%`}>
      <svg className="ring-svg" viewBox="0 0 44 44">
        <circle className="ring-track" cx="22" cy="22" r="18" />
        <circle className="ring-fill" cx="22" cy="22" r="18" stroke={color} strokeDasharray={circ} strokeDashoffset={offset} />
      </svg>
      <span className="ring-txt">{clamped}%</span>
    </div>
  );
}

type DrillKey = 'fullPaid' | 'partial' | 'unpaid' | 'zeroInterest' | 'withPastDue';

export function DashboardShell({
  businessName,
  repo,
  ledger,
  nav,
  prefs,
  revision,
  segments,
  anchorShort,
  emergencyReadOnly,
  availableStreams,
  weeklyBackupDue,
  toast,
  errorToast,
  dispatch,
  onUpdatePrefs,
  onCommit,
  onVerifyCriticalPin,
  onNotify,
  onNotifyError,
  onExportBackup,
  onChangePin,
  onCreateDemoSandbox,
  onToggleEmergencyReadOnly,
  onSwitchRestoredStream,
  onLockNow
}: DashboardShellProps) {
  const today = todayIstIso();
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [drill, setDrill] = useState<DrillKey | null>(null);
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));

  const [principalText, setPrincipalText] = useState('65000');
  const [rateText, setRateText] = useState('10');
  const [monthsText, setMonthsText] = useState('12');
  const [method, setMethod] = useState<'flat' | 'reducing'>('reducing');

  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const summary = useMemo(() => ledger.dashboardSummary(today, selectedMonth), [ledger, today, selectedMonth]);
  const split = useMemo(() => ledger.dashboardSplitBreakdown(selectedMonth), [ledger, selectedMonth]);
  const health = useMemo(() => computeBusinessHealthScore(ledger, today, selectedMonth), [ledger, today, selectedMonth]);
  const riskReport = useMemo(() => portfolioAgeingAndRisk(ledger, today), [ledger, today]);
  const allUdhaaris = useMemo(() => ledger.listAllUdhaaris(), [ledger]);
  const openUdhaaris = useMemo(() => allUdhaaris.filter(u => u.outstanding > 0n), [allUdhaaris]);
  const recycledCount = useMemo(() => ledger.listRecycledItems().length, [ledger]);

  const bizProfile = ledger.businessProfile();
  const effectiveBizName = bizProfile.name || businessName;
  const availableCapital = summary.cashNet + summary.bankNet;
  const riskTotalCount = riskReport.highRiskCount + riskReport.watchCount;

  const todayAlertsTotal = useMemo(
    () => summary.alerts.reduce((acc, a) => acc + a.expectedAmount, 0n),
    [summary.alerts]
  );

  const calc = useMemo(() => {
    try {
      const p = parseRupees(principalText);
      const r = parseRate(rateText);
      const m = Math.max(1, Math.min(360, parseInt(monthsText, 10) || 1));
      return {ok: true as const, monthlySimple: simpleInterest(p, r, 'monthly', 1), emiResult: emi(p, r, m, method)};
    } catch {
      return {ok: false as const};
    }
  }, [principalText, rateText, monthsText, method]);

  const mask = (v: string) => (nav.privacyMode ? '₹ ••••••' : `₹${v}`);
  const activeRoot: RootId = nav.screen.kind === 'root' ? nav.screen.id : 'customers';
  const primarySection = getPrimarySection(nav.screen);
  const showWeeklyStrip = weeklyBackupDue && Date.now() > prefs.weeklyReminderSnoozeUntil;

  const DRILL_TITLES: Record<DrillKey, string> = {
    fullPaid: 'पूर्ण जमा खाती',
    partial: 'अर्धवट जमा खाती',
    unpaid: 'बाकी खाती',
    zeroInterest: '₹0 मासिक व्याज खाती',
    withPastDue: 'मागील थकबाकी खाती'
  };

  function cycleEnterpriseTheme() {
    const order: EnterpriseThemeId[] = [
      'midnight-enterprise',
      'royal-black-gold',
      'professional-light',
      'emerald-business'
    ];
    const idx = order.indexOf(prefs.enterpriseTheme);
    const next = order[(idx + 1) % order.length] ?? 'midnight-enterprise';
    onUpdatePrefs({
      ...prefs,
      enterpriseTheme: next,
      theme: next === 'professional-light' ? 'light' : 'dark'
    });
    onNotify(`🎨 थीम बदलली: ${next}`);
  }

  function triggerMarathiVoiceCommand() {
    const win = window as unknown as Record<string, unknown>;
    const SpeechRec = win['SpeechRecognition'] || win['webkitSpeechRecognition'];
    if (!SpeechRec) {
      dispatch({type: 'root', id: 'smart'});
      return;
    }
    const rec = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      onresult: (e: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
      start: () => void;
    })();
    rec.lang = 'mr-IN';
    rec.interimResults = false;
    rec.onresult = e => {
      const raw = e.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (!raw) return;
      onNotify(`🎙️ व्हॉइस आदेश: "${raw}"`);
      if (raw.includes('वसुली') || raw.includes('थकबाकी')) dispatch({type: 'root', id: 'collection'});
      else if (raw.includes('उधारी')) dispatch({type: 'root', id: 'udhaari'});
      else if (raw.includes('बॅकअप') || raw.includes('सिंक')) dispatch({type: 'root', id: 'cloud'});
      else if (raw.includes('नवीन')) dispatch({type: 'root', id: 'new'});
      else dispatch({type: 'root', id: 'customers'});
    };
    rec.start();
  }

  const totalNotifCount = summary.overdueCount + summary.todayCount;
  const nonZeroInterestCount = Math.max(0, summary.activeLoans - split.groups.zeroInterest.length);
  const totalPendingAll = split.currentPending + split.pastPending;

  const gradeLetter =
    health.score >= 85 ? 'A' : health.score >= 65 ? 'B' : health.score >= 45 ? 'C' : 'D';

  return (
    <div className="vcmd-shell">
      {/* Top App Bar matching screenshot 1000451430.jpg */}
      <header className="vcmd-topbar no-print">
        <div className="vcmd-topbar-left">
          <button
            type="button"
            className="vcmd-hamburger"
            onClick={() => dispatch({type: 'overlay', id: 'menu'})}
            aria-label="मुख्य मेनू"
          >
            ☰
          </button>
          <div>
            <div className="vcmd-brand-title">{effectiveBizName}</div>
            <div className="vcmd-sync-row">
              <span className={`vcmd-online-badge ${isOffline ? 'offline' : 'online'}`}>
                ● {isOffline ? 'Offline' : 'Online'}
              </span>
              <span className="vcmd-synced-badge">Synced · Rev #{revision}</span>
            </div>
          </div>
        </div>

        <div className="vcmd-topbar-right">
          {activeRoot !== 'home' && (
            <button type="button" className="vcmd-icon-circle" onClick={() => dispatch({type: 'root', id: 'home'})} title="Home">
              🏠
            </button>
          )}
          <button
            type="button"
            className="vcmd-icon-circle"
            onClick={() => dispatch({type: 'privacy'})}
            aria-pressed={nav.privacyMode}
            title="गोपनीय मोड (रक्कम लपवा)"
          >
            {nav.privacyMode ? '🙈' : '👁️'}
          </button>
          <button type="button" className="vcmd-icon-circle" onClick={cycleEnterpriseTheme} title="थीम बदला">
            ☀️
          </button>
          <button
            type="button"
            className="vcmd-icon-circle vcmd-bell-btn"
            onClick={() => dispatch({type: 'root', id: 'smart'})}
            title="सूचना आणि वायदे"
          >
            🔔
            {totalNotifCount > 0 && <span className="vcmd-bell-count">{totalNotifCount}</span>}
          </button>
          <button type="button" className="vcmd-icon-circle" onClick={onLockNow} title="व्हॉल्ट लॉक करा">
            🔒
          </button>
        </div>
      </header>

      {toast && <div className="toast ok no-print" role="status">{toast}</div>}
      {errorToast && <div className="toast err no-print" role="alert">{errorToast}</div>}

      <main className="vcmd-content">
        <ViewErrorBoundary
          resetKey={nav.screen.kind === 'customer' ? `c:${nav.screen.id}` : `r:${nav.screen.id}`}
          onHome={() => dispatch({type: 'root', id: 'home'})}
        >
          <Suspense fallback={<div className="card muted">स्क्रीन लोड होत आहे...</div>}>
            {nav.screen.kind === 'customer' ? (
              <Customer360View
                key={nav.screen.id}
                ledger={ledger}
                customerId={nav.screen.id}
                tab={nav.screen.tab}
                month={selectedMonth}
                mask={mask}
                onSelectTab={tab => dispatch({type: 'tab', tab})}
                onBack={() => dispatch({type: 'root', id: 'customers'})}
                onCommit={onCommit}
                onVerifyCriticalPin={onVerifyCriticalPin}
                onNotifyError={onNotifyError}
              />
            ) : activeRoot === 'home' ? (
              <section className="vcmd-home-stack">
                {/* 1. Mode Switcher Strip: Simple | Pro | Enterprise 360 */}
                <div className="vcmd-mode-strip no-print">
                  <div className="vcmd-mode-pills">
                    {(['simple', 'pro', 'enterprise360'] as OperatingMode[]).map(m => (
                      <button
                        key={m}
                        type="button"
                        className={`vcmd-mode-pill ${prefs.mode === m ? 'active' : ''}`}
                        onClick={() => onUpdatePrefs({...prefs, mode: m, overrides: {}})}
                      >
                        {MODE_PRESETS[m].labelMr}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="vcmd-icon-circle"
                    onClick={() => dispatch({type: 'root', id: 'hub'})}
                    title="सर्व १६ मॉड्यूल्स"
                  >
                    ⊞
                  </button>
                </div>

                {/* 2. Udhaari & Today's Promise Alert Strips */}
                {openUdhaaris.length > 0 && (
                  <button
                    type="button"
                    className="vcmd-alert-strip strip-purple no-print"
                    onClick={() => dispatch({type: 'root', id: 'udhaari'})}
                  >
                    <div className="vcmd-alert-title">
                      ⚠️ उधारी वायदा अलर्ट ({openUdhaaris.length} जण)
                    </div>
                    <div className="vcmd-alert-sub">
                      येणे बाकी: {mask(formatPaise(summary.totalUdhaariOutstanding))} · {openUdhaaris[0]?.customerName}
                    </div>
                  </button>
                )}

                {summary.alerts.length > 0 && (
                  <button
                    type="button"
                    className="vcmd-alert-strip strip-slate no-print"
                    onClick={() => dispatch({type: 'root', id: 'smart'})}
                  >
                    <div className="vcmd-alert-title">
                      🔔 आजचे व थकीत {summary.alerts.length} वायदे · {mask(formatPaise(todayAlertsTotal))}
                    </div>
                  </button>
                )}

                {showWeeklyStrip && (
                  <div className="toast warn-strip no-print" style={{marginBottom: 0}}>
                    <div className="row-main">
                      <span>📦 साप्ताहिक एन्क्रिप्टेड बॅकअप ७+ दिवसांपासून प्रलंबित आहे.</span>
                      <div className="actions">
                        <button type="button" className="primary" onClick={() => dispatch({type: 'root', id: 'cloud'})}>
                          आता बॅकअप घ्या
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdatePrefs({...prefs, weeklyReminderSnoozeUntil: Date.now() + 24 * 3600_000})}
                        >
                          उद्या
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. Month Hero Card (डिसेंबर 2026 ▾ + 5-button colorful row + Collection Progress Bar) */}
                <div className="vcmd-month-hero">
                  <div className="vcmd-month-caption">चालू खातेवही महिना</div>
                  <div className="vcmd-month-picker-wrap">
                    <span className="vcmd-month-display">{formatMarathiMonthLabel(selectedMonth)} ▾</span>
                    <input
                      type="month"
                      className="vcmd-month-hidden-input"
                      value={selectedMonth}
                      onChange={e => setSelectedMonth(e.target.value)}
                      aria-label="महिना निवडा"
                    />
                  </div>

                  {/* 5-Button Colorful Action Bar: PDF | Excel | नोंदी | तोडगा | रिकामे */}
                  <div className="vcmd-5btn-grid no-print">
                    <button type="button" className="vcmd-cbtn cbtn-pdf" onClick={() => dispatch({type: 'root', id: 'reports'})}>
                      <span>📄</span>
                      <span>PDF</span>
                    </button>
                    <button type="button" className="vcmd-cbtn cbtn-excel" onClick={() => dispatch({type: 'root', id: 'reports'})}>
                      <span>📊</span>
                      <span>Excel</span>
                    </button>
                    <button type="button" className="vcmd-cbtn cbtn-nondi" onClick={() => dispatch({type: 'root', id: 'months'})}>
                      <span>📝</span>
                      <span>नोंदी</span>
                    </button>
                    <button type="button" className="vcmd-cbtn cbtn-todga" onClick={() => dispatch({type: 'root', id: 'customers'})}>
                      <span>🤝</span>
                      <span>तोडगा</span>
                    </button>
                    <button type="button" className="vcmd-cbtn cbtn-rikame" onClick={() => dispatch({type: 'root', id: 'capital'})}>
                      <span>🏦</span>
                      <span>रिकामे ({mask(formatPaise(availableCapital))})</span>
                    </button>
                  </div>

                  {/* Monthly Collection Progress Bar */}
                  <div className="vcmd-progress-section">
                    <div className="vcmd-progress-labels">
                      <span>महिन्याची वसुली प्रगती</span>
                      <span className="vcmd-progress-val">
                        {split.collectionPct}% ({mask(formatPaise(split.collectedInterest))} / {mask(formatPaise(split.expectedInterest))})
                      </span>
                    </div>
                    <div className="vcmd-progress-track">
                      <div
                        className="vcmd-progress-fill"
                        style={{width: `${Math.max(2, Math.min(100, split.collectionPct))}%`}}
                      />
                    </div>
                  </div>
                </div>

                {/* 4. Business Health Score Card */}
                {isFeatureActive(prefs, 'analyticsAndHealth') && (
                  <button
                    type="button"
                    className="vcmd-health-card"
                    onClick={() => dispatch({type: 'root', id: 'analytics'})}
                  >
                    <div className="vcmd-health-left">
                      <div className="vcmd-health-title">
                        🩺 Business Health Score: {health.score}/100 ({gradeLetter})
                      </div>
                      <div className="vcmd-health-grade">{health.gradeMr}</div>
                      <div className="muted" style={{fontSize: '0.75rem'}}>
                        वसुली: {split.collectionPct}% · थकीत वायदे: {summary.overdueCount} · टॅप करून विश्लेषण पहा
                      </div>
                    </div>
                    <RingSvg pct={health.score} color={health.score >= 65 ? '#22c55e' : '#ef4444'} />
                  </button>
                )}

                {/* 5. Backup Status Strip */}
                <div className="vcmd-backup-strip no-print">
                  <div className="vcmd-backup-info">
                    <span className="vcmd-dot-green">●</span>
                    <span>बॅकअप (नोंदी): Rev #{revision} · {segments} Seg</span>
                  </div>
                  <div className="actions">
                    <button type="button" className="vcmd-mini-pill" onClick={() => dispatch({type: 'root', id: 'cloud'})}>
                      + बॅकअप
                    </button>
                    <button type="button" className="vcmd-mini-pill" onClick={() => dispatch({type: 'root', id: 'more'})}>
                      🛡️ Vault
                    </button>
                  </div>
                </div>

                {/* 6. 2-Column Summary Cards: एकूण सक्रिय खाती | एकूण मुद्दल */}
                <div className="vcmd-2col-kpis">
                  <button type="button" className="vcmd-kpi-box" onClick={() => dispatch({type: 'root', id: 'customers'})}>
                    <div className="vcmd-kpi-top">
                      <span>एकूण सक्रिय खाती</span>
                      <span className="vcmd-link-hint">पहा &gt;</span>
                    </div>
                    <div className="vcmd-kpi-big">{summary.activeLoans}</div>
                  </button>

                  <button type="button" className="vcmd-kpi-box" onClick={() => dispatch({type: 'root', id: 'capital'})}>
                    <div className="vcmd-kpi-top">
                      <span>एकूण मुद्दल</span>
                      <span className="vcmd-link-hint">पहा &gt;</span>
                    </div>
                    <div className="vcmd-kpi-big vcmd-gold-text">{mask(formatPaise(summary.totalLoanPrincipal))}</div>
                  </button>
                </div>

                {/* 7. Dual-Ring Card 1: मासिक व्याज व जमा */}
                <div className="vcmd-ring-section">
                  <div className="vcmd-section-head">
                    <strong>मासिक व्याज व जमा ({formatMarathiMonthLabel(selectedMonth)})</strong>
                    <span className="muted">टॅप करून पहा</span>
                  </div>
                  <div className="split-grid">
                    <button type="button" className="split-tile" onClick={() => setDrill('unpaid')}>
                      <div className="split-info">
                        <small className="muted">मासिक व्याज</small>
                        <strong style={{color: '#38bdf8', fontSize: '1.1rem'}}>{mask(formatPaise(split.expectedInterest))}</strong>
                        <span className="muted">{nonZeroInterestCount} खाती ₹0 वगळून</span>
                      </div>
                      <RingSvg pct={100} color="#38bdf8" />
                    </button>

                    <button type="button" className="split-tile" onClick={() => setDrill('fullPaid')}>
                      <div className="split-info">
                        <small className="muted">जमा व्याज</small>
                        <strong style={{color: '#22c55e', fontSize: '1.1rem'}}>{mask(formatPaise(split.collectedInterest))}</strong>
                        <span className="muted">{split.groups.fullPaid.length} खाती पूर्ण जमा</span>
                      </div>
                      <RingSvg pct={split.collectionPct} color="#22c55e" />
                    </button>
                  </div>
                </div>

                {/* 8. Dual-Ring Card 2: बाकी व्याज विभागणी */}
                <div className="vcmd-ring-section">
                  <div className="vcmd-section-head">
                    <div className="actions">
                      <strong>बाकी व्याज विभागणी</strong>
                      <span className="vcmd-danger-badge">एकूण {mask(formatPaise(totalPendingAll))}</span>
                    </div>
                    <span className="muted">यादी पहा</span>
                  </div>
                  <div className="split-grid">
                    <button type="button" className="split-tile" onClick={() => setDrill('unpaid')}>
                      <div className="split-info">
                        <small className="muted">चालू महिना बाकी</small>
                        <strong style={{color: '#fb7185', fontSize: '1.1rem'}}>{mask(formatPaise(split.currentPending))}</strong>
                        <span className="muted">{split.groups.unpaid.length + split.groups.partial.length} खाती बाकी</span>
                      </div>
                      <RingSvg pct={Math.max(0, 100 - split.pastSharePct)} color="#fb7185" />
                    </button>

                    <button type="button" className="split-tile" onClick={() => setDrill('withPastDue')}>
                      <div className="split-info">
                        <small className="muted">मागील महिने बाकी</small>
                        <strong style={{color: '#fbbf24', fontSize: '1.1rem'}}>{mask(formatPaise(split.pastPending))}</strong>
                        <span className="muted">{split.groups.withPastDue.length} खाती थकीत</span>
                      </div>
                      <RingSvg pct={split.pastSharePct} color="#f59e0b" />
                    </button>
                  </div>

                  {drill && (
                    <div className="stack" style={{borderTop: '1px solid var(--border)', paddingTop: 10, marginTop: 10}}>
                      <div className="topbar" style={{marginBottom: 0}}>
                        <strong>{DRILL_TITLES[drill]} ({split.groups[drill].length})</strong>
                        <button type="button" onClick={() => setDrill(null)}>बंद ✕</button>
                      </div>
                      {split.groups[drill].length === 0 ? (
                        <p className="muted">या गटात कोणतेही खाते नाही.</p>
                      ) : (
                        split.groups[drill].map(l => (
                          <div key={l.id} className="row-item row-main">
                            <span><b>{l.customerName}</b> · {l.label} (बाकी: {mask(formatPaise(l.totalInterestDue))})</span>
                            <button type="button" onClick={() => dispatch({type: 'customer', id: l.customerId})}>360 →</button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* 9. 8 Colorful Quick-Tool Buttons (4 rows x 2 cols matching screenshot 1000451430.jpg) */}
                <div className="vcmd-8tool-grid no-print">
                  <button type="button" className="vcmd-tool-pill tp-purple" onClick={() => dispatch({type: 'root', id: 'udhaari'})}>
                    🤝 उधारी ({openUdhaaris.length})
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-slate" onClick={() => dispatch({type: 'root', id: 'cashbook'})}>
                    📒 कॅशबुक
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-teal" onClick={() => dispatch({type: 'root', id: 'calculator'})}>
                    🧮 EMI
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-orange" onClick={() => dispatch({type: 'root', id: 'guardian'})}>
                    🛡️ Guardian
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-blue" onClick={() => dispatch({type: 'root', id: 'analytics'})}>
                    📈 Analytics
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-crimson" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                    🚨 Risk ({riskTotalCount})
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-emerald" onClick={() => dispatch({type: 'root', id: 'guardian'})}>
                    🔍 Audit
                  </button>
                  <button type="button" className="vcmd-tool-pill tp-amber" onClick={() => dispatch({type: 'root', id: 'more'})}>
                    ⚙️ व्हॉल्ट
                  </button>
                </div>

                {/* 10. Inline Search + Filter Pills + Expandable Customer Cards right on Home Screen! */}
                <InlineCustomerCards
                  ledger={ledger}
                  month={selectedMonth}
                  mask={mask}
                  onCommit={onCommit}
                  onOpenCustomer={id => dispatch({type: 'customer', id})}
                  onNotifyError={onNotifyError}
                />
              </section>
            ) : activeRoot === 'hub' ? (
              <EnterpriseHubView onNavigate={id => dispatch({type: 'root', id})} />
            ) : activeRoot === 'capital' ? (
              <CapitalManagementView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNavigate={id => dispatch({type: 'root', id})}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'interest' ? (
              <InterestManagementView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNavigate={id => dispatch({type: 'root', id})}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'transactions' ? (
              <TransactionCenterView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNavigate={id => dispatch({type: 'root', id})}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'notes' ? (
              <SmartNotesCenterView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNavigate={id => dispatch({type: 'root', id})}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'analytics' ? (
              <BusinessAnalyticsView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNavigate={id => dispatch({type: 'root', id})}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'security' ? (
              <SecurityPrivacyCenterView
                prefs={prefs}
                privacyMode={nav.privacyMode}
                emergencyReadOnly={emergencyReadOnly}
                onTogglePrivacy={() => dispatch({type: 'privacy'})}
                onUpdatePrefs={onUpdatePrefs}
                onChangePin={onChangePin}
                onToggleEmergencyReadOnly={onToggleEmergencyReadOnly}
                onLockNow={onLockNow}
                onNavigate={id => dispatch({type: 'root', id})}
              />
            ) : activeRoot === 'customers' || activeRoot === 'new' ? (
              <CustomersView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
                initialShowCreate={activeRoot === 'new'}
              />
            ) : activeRoot === 'udhaari' ? (
              <UdhaariView ledger={ledger} mask={mask} onCommit={onCommit} onNotifyError={onNotifyError} />
            ) : activeRoot === 'collection' || activeRoot === 'day' ? (
              <CollectionDayView
                mode={activeRoot}
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
                onNotifyError={onNotifyError}
              />
            ) : activeRoot === 'cashbook' ? (
              <CashbookView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
                onNotifyError={onNotifyError}
              />
            ) : activeRoot === 'months' ? (
              <MonthsView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onCommit={onCommit}
              />
            ) : activeRoot === 'reports' ? (
              <ReportsView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
              />
            ) : activeRoot === 'smart' ? (
              <SmartRemindersView
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
              />
            ) : activeRoot === 'guardian' ? (
              <GuardianView
                repo={repo}
                ledger={ledger}
                month={selectedMonth}
                mask={mask}
                emergencyReadOnly={emergencyReadOnly}
                availableStreams={availableStreams}
                onOpenCustomer={id => dispatch({type: 'customer', id})}
                onToggleEmergencyReadOnly={onToggleEmergencyReadOnly}
                onSwitchRestoredStream={onSwitchRestoredStream}
              />
            ) : activeRoot === 'cloud' ? (
              <CloudSyncView
                repo={repo}
                pendingDueCount={totalNotifCount}
                onNotify={onNotify}
                onNotifyError={onNotifyError}
                onSwitchRestoredStream={onSwitchRestoredStream}
              />
            ) : activeRoot === 'more' ? (
              <MoreVaultView
                ledger={ledger}
                layout={nav.layout}
                prefs={prefs}
                revision={revision}
                segments={segments}
                anchorShort={anchorShort}
                onChangeLayout={layout => dispatch({type: 'layout', layout})}
                onUpdatePrefs={onUpdatePrefs}
                onOpenGuardian={() => dispatch({type: 'root', id: 'guardian'})}
                onOpenSmart={() => dispatch({type: 'root', id: 'smart'})}
                onOpenCloud={() => dispatch({type: 'root', id: 'cloud'})}
                onCommit={onCommit}
                onExportBackup={onExportBackup}
                onChangePin={onChangePin}
                onCreateDemoSandbox={onCreateDemoSandbox}
              />
            ) : (
              <section className="card">
                <h2>अचूक BigInt व्याज व EMI कॅल्क्युलेटर</h2>
                <div className="grid-form">
                  <label>मुद्दल (₹)<input value={principalText} onChange={e => setPrincipalText(e.target.value)} /></label>
                  <label>व्याज दर (% मासिक)<input value={rateText} onChange={e => setRateText(e.target.value)} /></label>
                  <label>कालावधी (महिने)<input value={monthsText} onChange={e => setMonthsText(e.target.value)} /></label>
                  <label>
                    पद्धत
                    <select value={method} onChange={e => setMethod(e.target.value as 'flat' | 'reducing')}>
                      <option value="reducing">Reducing</option>
                      <option value="flat">Flat</option>
                    </select>
                  </label>
                </div>
                {calc.ok ? (
                  <div className="metrics" style={{marginTop: 14}}>
                    <article className="metric"><small>१ महिन्याचे सरळ व्याज</small><strong>{mask(formatPaise(calc.monthlySimple))}</strong></article>
                    <article className="metric"><small>मासिक EMI</small><strong>{mask(formatPaise(calc.emiResult.nominal))}</strong></article>
                    <article className="metric"><small>एकूण व्याज</small><strong>{mask(formatPaise(calc.emiResult.totalInterest))}</strong></article>
                    <article className="metric"><small>एकूण परतफेड</small><strong>{mask(formatPaise(calc.emiResult.totalPayable))}</strong></article>
                  </div>
                ) : (
                  <p className="error">योग्य आकडे टाका.</p>
                )}
              </section>
            )}
          </Suspense>
        </ViewErrorBoundary>
      </main>

      {/* Left Slide-out Drawer Menu matching screenshot 1000451428.jpg */}
      {nav.overlay === 'menu' && (
        <div
          className="vcmd-drawer-backdrop no-print"
          role="dialog"
          aria-modal="true"
          onClick={e => {
            if (e.target === e.currentTarget) dispatch({type: 'close'});
          }}
        >
          <aside className="vcmd-left-drawer">
            <div className="vcmd-drawer-head">
              <div>
                <strong>{effectiveBizName}</strong>
                <div className="sub">{bizProfile.ownerName || 'Enterprise Business OS'}</div>
              </div>
              <div className="actions">
                <button type="button" className="vcmd-mini-pill" onClick={() => dispatch({type: 'root', id: 'more'})}>
                  प्रोफाईल ▸
                </button>
                <button type="button" className="vcmd-icon-circle" onClick={() => dispatch({type: 'close'})}>
                  ✕
                </button>
              </div>
            </div>

            <div className="vcmd-drawer-section-label">मुख्य साधने</div>
            <div className="vcmd-drawer-2col">
              <button type="button" className="vcmd-dtool dt-dark" onClick={() => dispatch({type: 'root', id: 'new'})}>
                + नवीन ग्राहक
              </button>
              <button type="button" className="vcmd-dtool dt-green" onClick={() => dispatch({type: 'root', id: 'collection'})}>
                ⚡ जलद वसुली
              </button>
              <button type="button" className="vcmd-dtool dt-blue" onClick={() => { dispatch({type: 'close'}); triggerMarathiVoiceCommand(); }}>
                🎙️ Voice जमा
              </button>
              <button type="button" className="vcmd-dtool dt-slate" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                📷 OCR स्कॅनर
              </button>
              <button type="button" className="vcmd-dtool dt-purple" onClick={() => dispatch({type: 'root', id: 'udhaari'})}>
                🤝 उधारी ({openUdhaaris.length})
              </button>
              <button type="button" className="vcmd-dtool dt-orange" onClick={() => dispatch({type: 'root', id: 'cloud'})}>
                📱 मोबाईल अ‍ॅप
              </button>
            </div>

            <div className="vcmd-drawer-section-label">अहवाल व स्मार्ट साधने</div>
            <div className="vcmd-drawer-list">
              <button type="button" className="vcmd-drow drow-green" onClick={() => dispatch({type: 'root', id: 'analytics'})}>
                🩺 Business Health Score (0-100)
              </button>
              <button type="button" className="vcmd-drow drow-teal" onClick={() => dispatch({type: 'root', id: 'guardian'})}>
                🛡️ स्वतंत्र आर्थिक पडताळणी (Audit)
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'analytics'})}>
                📈 वार्षिक Analytics व नफा चार्ट
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                🔔 Smart Notification Center
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'more'})}>
                🎛️ सानुकूल डॅशबोर्ड लेआउट
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                🎯 Customer Risk Radar ({riskTotalCount})
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'interest'})}>
                🧮 सरळ व्याज कॅल्क्युलेटर
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'months'})}>
                📅 महिना नोंदी (नवीन / मुद्दल / व्याज)
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'reports'})}>
                📄 Master A4 Portrait PDF
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'reports'})}>
                📊 महिनावार Excel / CSV
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'cashbook'})}>
                📒 रोजचा कॅशबुक
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'calculator'})}>
                🔢 EMI कॅल्क्युलेटर
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                ⏰ 10/4/6 Push व WhatsApp रिमाइंडर
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                💬 एकत्रित WhatsApp वसुली रांग
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'smart'})}>
                📲 बँक SMS / UPI नोंदी पार्सर
              </button>
            </div>

            <div className="vcmd-drawer-section-label">सुरक्षा, बॅकअप व सिस्टम</div>
            <div className="vcmd-drawer-list">
              <button type="button" className="vcmd-drow drow-orange" onClick={() => dispatch({type: 'root', id: 'guardian'})}>
                🛡️ System Guardian व Crash Monitor
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'security'})}>
                ℹ️ System Information (तांत्रिक माहिती)
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'day'})}>
                संध्याकाळचा ताळमेळ व पडताळणी
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'months'})}>
                महिना बंद व रोलबॅक
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'cloud'})}>
                💾 Backup & Recovery Center (Vault)
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'more'})}>
                ⚙️ सेटिंग्ज, PIN / फिंगरप्रिंट व मोड
              </button>
              <button type="button" className="vcmd-drow" onClick={() => dispatch({type: 'root', id: 'more'})}>
                ♻️ Recycle Bin ({recycledCount}) व Audit Log
              </button>
              <button type="button" className="vcmd-drow drow-signout" onClick={onLockNow}>
                🚪 सुरक्षित लॉगआउट (Sign Out)
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* 5-Tab Bottom Bar matching screenshot 1000451430.jpg: Home | Months | + नवीन | कॅशबुक | वसुली */}
      <nav className="vcmd-bottom-bar no-print" aria-label="Primary Navigation">
        {BOTTOM_BARS[nav.layout].map(id => {
          const meta = BOTTOM_TAB_META[id];
          const isCenterNew = id === 'new';
          const isCurrent =
            activeRoot === id ||
            (id === 'home' && primarySection === 'home' && activeRoot === 'home');
          return (
            <button
              key={id}
              type="button"
              className={`vcmd-btab ${isCenterNew ? 'center-new' : ''} ${isCurrent ? 'active' : ''}`}
              aria-current={isCurrent ? 'page' : undefined}
              onClick={() => dispatch({type: 'root', id})}
            >
              <span className="vcmd-btab-icon">{meta.icon}</span>
              <span>{meta.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
