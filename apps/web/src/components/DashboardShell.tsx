import {Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode} from 'react';
import {emi, formatPaise, parseRate, parseRupees, simpleInterest} from '@vyaj/financial-core';
import {
  isFeatureActive,
  MODE_PRESETS,
  type AppPreferences,
  type DashboardWidgetId,
  type EnterpriseThemeId,
  type OperatingMode
} from '@vyaj/security';
import {todayIstIso, type BusinessEvent, type BusinessLedger, type EncryptedBusinessRepo} from '@vyaj/domain';
import {computeBusinessHealthScore} from '@vyaj/intelligence';
import {
  BOTTOM_BARS,
  ENTERPRISE_MODULES,
  getPrimarySection,
  NINE_MENU_GROUPS,
  type NavAction,
  type NavState,
  type RootId
} from '../navigation/router.js';
import {CustomersView} from './CustomersView.js';
import {CollectionDayView} from './CollectionDayView.js';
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

// Lazy-load secondary & heavy modules (including Firebase SDK) so initial boot is instant!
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

const ROOT_LABELS: Record<RootId, string> = {
  home: '🏠 Home',
  months: '🔒 महिने',
  customers: '👥 Customers',
  collection: '💰 वसुली',
  reports: '📊 Reports',
  more: '⚙️ सेटिंग्ज',
  day: '📅 दिवस',
  udhaari: '🤝 उधारी',
  cashbook: '📒 कॅशबुक',
  new: '➕ नवीन',
  calculator: '🧮 कॅल्क्युलेटर',
  smart: '🔔 स्मार्ट',
  guardian: '🛡️ गार्डियन',
  cloud: '☁️ क्लाउड',
  capital: '🏦 भांडवल',
  interest: '💹 व्याज',
  transactions: '🧾 Transactions',
  notes: '📝 नोंदी',
  analytics: '📈 विश्लेषण',
  security: '🛡️ सुरक्षा',
  hub: '☰ More'
};

const THEME_OPTIONS: readonly {id: EnterpriseThemeId; labelMr: string}[] = [
  {id: 'midnight-enterprise', labelMr: 'Midnight Enterprise'},
  {id: 'royal-black-gold', labelMr: 'Royal Black & Gold'},
  {id: 'professional-light', labelMr: 'Professional Light'},
  {id: 'emerald-business', labelMr: 'Emerald Business'}
];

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
  const dayStats = useMemo(() => ledger.dayLedger(today), [ledger, today]);
  const annualStats = useMemo(() => ledger.annualSummary(selectedMonth.slice(0, 4)), [ledger, selectedMonth]);
  const health = useMemo(() => computeBusinessHealthScore(ledger, today, selectedMonth), [ledger, today, selectedMonth]);
  const effectiveBizName = ledger.businessProfile().name || businessName;

  const availableCapital = summary.cashNet + summary.bankNet;
  const totalBusinessCapital = availableCapital + summary.totalLoanPrincipal + summary.totalUdhaariOutstanding;
  const annualNetProfit = annualStats.totals.interestCollected + annualStats.totals.otherIncome - annualStats.totals.expense;
  const upcomingTotal = useMemo(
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

  function triggerMarathiVoiceCommand() {
    const win = window as unknown as Record<string, unknown>;
    const SpeechRec = win['SpeechRecognition'] || win['webkitSpeechRecognition'];
    if (!SpeechRec) {
      onNotifyError('या डिव्हाइसवर मराठी व्हॉइस शोध समर्थित नाही.');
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

  function renderHomeWidget(w: DashboardWidgetId) {
    if (prefs.hiddenWidgets.includes(w)) return null;

    if (w === 'quickActions') {
      return (
        <div key={w} className="eos-quick-grid no-print" aria-label="त्वरित कृती">
          <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'new'})}>
            <span className="eos-qicon">➕</span>
            <span>नवीन ग्राहक / कर्ज</span>
          </button>
          <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'collection'})}>
            <span className="eos-qicon">💰</span>
            <span>व्याज वसुली</span>
          </button>
          {isFeatureActive(prefs, 'udhaari') && (
            <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'udhaari'})}>
              <span className="eos-qicon">🤝</span>
              <span>उधारी वही</span>
            </button>
          )}
          <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'day'})}>
            <span className="eos-qicon">📅</span>
            <span>दिवस हिशोब</span>
          </button>
          <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'reports'})}>
            <span className="eos-qicon">📑</span>
            <span>A4 / Excel अहवाल</span>
          </button>
          <button type="button" className="eos-quick-btn" onClick={() => dispatch({type: 'root', id: 'cloud'})}>
            <span className="eos-qicon">☁️</span>
            <span>Drive / Sync</span>
          </button>
        </div>
      );
    }

    if (w === 'kpis') {
      return (
        <div key={w} className="metrics">
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'capital'})} style={{cursor: 'pointer'}}>
            <small>एकूण व्यवसाय भांडवल</small>
            <strong>{mask(formatPaise(totalBusinessCapital))}</strong>
            <span className="muted">उपलब्ध रोकड/बँक: {mask(formatPaise(availableCapital))}</span>
          </article>
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'customers'})} style={{cursor: 'pointer'}}>
            <small>एकूण गुंतवलेले मुद्दल</small>
            <strong>{mask(formatPaise(summary.totalLoanPrincipal))}</strong>
            <span className="muted">सक्रिय कर्जे: {summary.activeLoans} · ग्राहक: {summary.customersCount}</span>
          </article>
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'interest'})} style={{cursor: 'pointer'}}>
            <small>{selectedMonth} अपेक्षित / जमा व्याज</small>
            <strong>{mask(formatPaise(split.collectedInterest))}</strong>
            <span className="muted">अपेक्षित: {mask(formatPaise(split.expectedInterest))} ({split.collectionPct}%)</span>
          </article>
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'collection'})} style={{cursor: 'pointer'}}>
            <small>एकूण व्याज बाकी व थकबाकी</small>
            <strong>{mask(formatPaise(summary.totalInterestDue))}</strong>
            <span className="muted">मागील थकबाकी: {mask(formatPaise(split.pastPending))}</span>
          </article>
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'day'})} style={{cursor: 'pointer'}}>
            <small>आजची वसुली व व्यवहार ({today})</small>
            <strong>{mask(formatPaise(dayStats.incoming))}</strong>
            <span className="muted">{dayStats.rows.length} व्यवहार · जावक: {mask(formatPaise(dayStats.outgoing))}</span>
          </article>
          <article className="metric" onClick={() => dispatch({type: 'root', id: 'analytics'})} style={{cursor: 'pointer'}}>
            <small>{selectedMonth.slice(0, 4)} निव्वळ नफा (Net Profit)</small>
            <strong>{mask(formatPaise(annualNetProfit))}</strong>
            <span className="muted">उधारी बाकी: {mask(formatPaise(summary.totalUdhaariOutstanding))}</span>
          </article>
        </div>
      );
    }

    if (w === 'dualRings') {
      return (
        <div key={w} className="card stack">
          <div className="topbar" style={{marginBottom: 4}}>
            <strong>📊 Dual-Ring वसुली व बाकी विभागणी ({selectedMonth})</strong>
            <span className="muted">क्लिक करून खात्यांची यादी पहा (Drilldown)</span>
          </div>
          <div className="split-grid">
            <button type="button" className="split-tile" onClick={() => setDrill('fullPaid')}>
              <div className="split-info">
                <small className="muted">जमा / अपेक्षित व्याज</small>
                <strong>{mask(formatPaise(split.collectedInterest))}</strong>
                <span className="muted">अपेक्षित: {mask(formatPaise(split.expectedInterest))} · पूर्ण: {split.groups.fullPaid.length}</span>
              </div>
              <RingSvg pct={split.collectionPct} color="#22c55e" />
            </button>

            <button type="button" className="split-tile" onClick={() => setDrill('withPastDue')}>
              <div className="split-info">
                <small className="muted">मागील थकबाकी / एकूण बाकी</small>
                <strong>{mask(formatPaise(split.pastPending))}</strong>
                <span className="muted">चालू: {mask(formatPaise(split.currentPending))} · थकीत: {split.groups.withPastDue.length}</span>
              </div>
              <RingSvg pct={split.pastSharePct} color="#f59e0b" />
            </button>
          </div>

          <div className="actions">
            <button type="button" onClick={() => setDrill('fullPaid')}>पूर्ण ({split.groups.fullPaid.length})</button>
            <button type="button" onClick={() => setDrill('partial')}>अर्धवट ({split.groups.partial.length})</button>
            <button type="button" onClick={() => setDrill('unpaid')}>बाकी ({split.groups.unpaid.length})</button>
            <button type="button" onClick={() => setDrill('zeroInterest')}>₹0 व्याज ({split.groups.zeroInterest.length})</button>
            <button type="button" onClick={() => setDrill('withPastDue')}>मागील बाकी ({split.groups.withPastDue.length})</button>
          </div>

          {drill && (
            <div className="stack" style={{borderTop: '1px solid var(--border)', paddingTop: 10}}>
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
      );
    }

    if (w === 'annualChart') {
      const maxVal = annualStats.rows.reduce(
        (mx, r) => (r.interestCollected > mx ? r.interestCollected : mx),
        1n
      );
      return (
        <div key={w} className="card stack">
          <div className="topbar" style={{marginBottom: 0}}>
            <div>
              <strong>📈 {selectedMonth.slice(0, 4)} मासिक व्याज संकलन आलेख (Interactive)</strong>
              <div className="sub">कोणत्याही महिन्याच्या स्तंभावर क्लिक करून तो महिना निवडा</div>
            </div>
            <span className="pill">वार्षिक जमा: {mask(formatPaise(annualStats.totals.interestCollected))}</span>
          </div>
          <div className="eos-bar-chart" role="group" aria-label="Annual Interest Chart">
            {annualStats.rows.map(r => {
              const pct = maxVal > 0n ? Math.max(8, Number((r.interestCollected * 100n) / maxVal)) : 8;
              const isSelected = r.month === selectedMonth;
              return (
                <button
                  key={r.month}
                  type="button"
                  className={`eos-bar-col ${isSelected ? 'selected' : ''}`}
                  onClick={() => setSelectedMonth(r.month)}
                  title={`${r.month}: ${mask(formatPaise(r.interestCollected))}`}
                >
                  <div className="eos-bar-track">
                    <div className="eos-bar-fill" style={{height: `${pct}%`}} />
                  </div>
                  <span>{r.month.slice(5)}</span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (w === 'healthScore') {
      if (!isFeatureActive(prefs, 'analyticsAndHealth')) return null;
      return (
        <div key={w} className="card">
          <div className="topbar" style={{marginBottom: 6}}>
            <strong>🩺 Business Health Score: {health.score} / 100 ({health.gradeMr})</strong>
            <button type="button" onClick={() => dispatch({type: 'root', id: 'analytics'})}>सविस्तर विश्लेषण →</button>
          </div>
          <div className="actions">
            {health.pillars.map(p => (
              <span key={p.id} className="pill">{p.labelMr}: {p.score}/{p.max}</span>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div key={w} className="card">
        <div className="topbar" style={{marginBottom: 6}}>
          <h2>🔔 आगामी वसुली व वायदे अलर्ट्स (Overdue: {summary.overdueCount} · आज: {summary.todayCount} · उद्या: {summary.tomorrowCount})</h2>
          <span className="pill">अपेक्षित: {mask(formatPaise(upcomingTotal))}</span>
        </div>
        {summary.alerts.length === 0 ? (
          <p className="muted">सध्या कोणताही तातडीचा वायदा प्रलंबित नाही.</p>
        ) : (
          summary.alerts.slice(0, 6).map(a => (
            <div key={a.id} className="row-item row-main">
              <span><b>{a.customerName}</b> · {a.dueDate} ({mask(formatPaise(a.expectedAmount))})</span>
              <button type="button" onClick={() => dispatch({type: 'customer', id: a.customerId})}>उघडा →</button>
            </div>
          ))
        )}
      </div>
    );
  }

  return (
    <div className="eos-app-frame">
      {/* Persistent Desktop Enterprise Sidebar */}
      <aside className="eos-desktop-sidebar no-print" aria-label="Enterprise Modules Sidebar">
        <div className="eos-sidebar-brand">
          <div className="eos-brand-icon">VX</div>
          <div>
            <strong>VYAJ INFINITY X</strong>
            <div className="sub">Enterprise Business OS</div>
          </div>
        </div>
        <div className="eos-sidebar-list">
          {ENTERPRISE_MODULES.map(mod => (
            <button
              key={mod.id}
              type="button"
              className={`eos-sidebar-item ${activeRoot === mod.root ? 'active' : ''}`}
              onClick={() => dispatch({type: 'root', id: mod.root})}
            >
              <span>{mod.icon}</span>
              <span>{mod.titleMr}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className="shell">
        <header className="topbar no-print">
          <div className="actions">
            {activeRoot !== 'home' && (
              <button type="button" onClick={() => dispatch({type: 'root', id: 'home'})} title="मुख्य डॅशबोर्डवर परत जा">
                ← Home
              </button>
            )}
            <div>
              <strong>{effectiveBizName}</strong>
              <div className="sub">
                VYAJ INFINITY X · v2.2.1 · {MODE_PRESETS[prefs.mode].labelMr} · Rev #{revision}
                {emergencyReadOnly && ' · READ-ONLY'}
              </div>
            </div>
          </div>
          <div className="top-actions">
            <input type="month" value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)} aria-label="महिना" />
            <select
              aria-label="Theme"
              value={prefs.enterpriseTheme}
              onChange={e => {
                const nextTheme = e.target.value as EnterpriseThemeId;
                onUpdatePrefs({
                  ...prefs,
                  enterpriseTheme: nextTheme,
                  theme: nextTheme === 'professional-light' ? 'light' : 'dark'
                });
              }}
            >
              {THEME_OPTIONS.map(t => (
                <option key={t.id} value={t.id}>🎨 {t.labelMr}</option>
              ))}
            </select>
            <button type="button" onClick={triggerMarathiVoiceCommand} title="मराठी व्हॉइस शोध">🎙️</button>
            <button type="button" onClick={() => dispatch({type: 'privacy'})} aria-pressed={nav.privacyMode} title="गोपनीय मोड">
              {nav.privacyMode ? '👁️' : '🙈'}
            </button>
            <button type="button" onClick={() => dispatch({type: 'overlay', id: 'menu'})}>☰ मेनू</button>
            <button type="button" onClick={onLockNow} title="व्हॉल्ट लॉक करा">🔒</button>
          </div>
        </header>

        {isOffline && (
          <div className="toast warn-strip no-print" role="status">
            📡 ऑफलाईन मोड सक्रिय — सर्व व्यवहार स्थानिक AES-256 व्हॉल्टमध्ये सुरक्षित जतन होत आहेत.
          </div>
        )}
        {toast && <div className="toast ok no-print" role="status">{toast}</div>}
        {errorToast && <div className="toast err no-print" role="alert">{errorToast}</div>}

        <main className="content">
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
                <section className="stack">
                  <div className="card mode-bar no-print">
                    <div className="row-main">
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
                      </div>
                      <div className="actions">
                        <span className="pill">🛡️ AES-256 सुरक्षित · {segments} Seg</span>
                        <button type="button" onClick={() => dispatch({type: 'root', id: 'hub'})}>सर्व १६ मॉड्यूल्स →</button>
                      </div>
                    </div>
                  </div>

                  {showWeeklyStrip && (
                    <div className="toast warn-strip no-print">
                      <div className="row-main">
                        <span>📦 साप्ताहिक एन्क्रिप्टेड बॅकअप (VYAJBKP1) ७+ दिवसांपासून प्रलंबित आहे.</span>
                        <div className="actions">
                          <button type="button" className="primary" onClick={() => dispatch({type: 'root', id: 'cloud'})}>आता बॅकअप घ्या</button>
                          <button
                            type="button"
                            onClick={() => onUpdatePrefs({...prefs, weeklyReminderSnoozeUntil: Date.now() + 24 * 3600_000})}
                          >
                            उद्या आठवण करा
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {prefs.widgetOrder.map(renderHomeWidget)}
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
                  pendingDueCount={summary.overdueCount + summary.todayCount}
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

        {nav.overlay === 'menu' && (
          <div className="modal-backdrop no-print" role="dialog" aria-modal="true">
            <div className="card modal-card">
              <div className="topbar">
                <h2>९-ग्रुप मुख्य मेनू (१६ मॉड्यूल्स)</h2>
                <button type="button" onClick={() => dispatch({type: 'close'})}>बंद करा ✕</button>
              </div>
              <div className="menu-list">
                {NINE_MENU_GROUPS.map(g => (
                  <details key={g.id} open={g.id === 'g1' || g.id === 'g3' || g.id === 'g8' || g.id === 'g9'}>
                    <summary>{g.label}</summary>
                    <div className="actions">
                      {g.items.map(it => (
                        <button key={it.label} type="button" onClick={() => dispatch({type: 'root', id: it.root})}>
                          {it.label}
                        </button>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            </div>
          </div>
        )}

        <nav className="bottom-bar no-print" aria-label="Primary Navigation">
          {BOTTOM_BARS[nav.layout].map(id => {
            const isCurrent =
              activeRoot === id ||
              (nav.layout === 'advanced' &&
                ((id === 'home' && primarySection === 'home') ||
                  (id === 'customers' && primarySection === 'customers') ||
                  (id === 'transactions' && primarySection === 'transactions') ||
                  (id === 'reports' && primarySection === 'reports') ||
                  (id === 'hub' && primarySection === 'more')));
            return (
              <button
                key={id}
                type="button"
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => dispatch({type: 'root', id})}
              >
                {ROOT_LABELS[id]}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
