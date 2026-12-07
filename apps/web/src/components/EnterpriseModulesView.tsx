import {useMemo, useState, type FormEvent} from 'react';
import {emi, formatPaise, parseRate, parseRupees, simpleInterest} from '@vyaj/financial-core';
import {
  matchesSmartQuery,
  newStableId,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger
} from '@vyaj/domain';
import {computeBusinessHealthScore} from '@vyaj/intelligence';
import type {AppPreferences} from '@vyaj/security';
import {ENTERPRISE_MODULES, type RootId} from '../navigation/router.js';

interface CommonModuleProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onNavigate: (root: RootId) => void;
  readonly onOpenCustomer: (customerId: string) => void;
}

export function EnterpriseHubView({onNavigate}: {readonly onNavigate: (root: RootId) => void}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      ENTERPRISE_MODULES.filter(
        m =>
          !q ||
          m.titleMr.toLowerCase().includes(q) ||
          m.titleEn.toLowerCase().includes(q) ||
          m.descMr.toLowerCase().includes(q)
      ),
    [q]
  );

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>🏢 सर्व १६ एंटरप्राइझ बिझनेस मॉड्यूल्स</h2>
            <div className="sub">कोणताही विभाग १-टॅप मध्ये उघडा — सर्व जुने फीचर्स व डेटा १००% सुरक्षित</div>
          </div>
          <input
            type="search"
            style={{minWidth: 240}}
            placeholder="विभाग शोधा (उदा. वसुली, भांडवल, ऑडिट)..."
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="eos-module-grid">
        {filtered.map(m => (
          <button key={m.id} type="button" className="eos-module-card" onClick={() => onNavigate(m.root)}>
            <div className="row-main">
              <span style={{fontSize: '1.45rem'}}>{m.icon}</span>
              <span className="pill">{m.titleEn}</span>
            </div>
            <strong style={{fontSize: '1rem', marginTop: 4}}>{m.titleMr}</strong>
            <span className="muted" style={{fontSize: '0.82rem'}}>{m.descMr}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function CapitalManagementView({ledger, month, mask, onCommit, onNavigate}: CommonModuleProps) {
  const today = todayIstIso();
  const summary = useMemo(() => ledger.dashboardSummary(today, month), [ledger, today, month]);
  const [amountText, setAmountText] = useState('');
  const [medium, setMedium] = useState<'cash' | 'bank'>('cash');
  const [note, setNote] = useState('');

  const availableLiquidity = summary.cashNet + summary.bankNet;
  const deployedCapital = summary.totalLoanPrincipal + summary.totalUdhaariOutstanding;
  const totalBusinessCapital = availableLiquidity + deployedCapital;

  async function handleAddCapital(e: FormEvent) {
    e.preventDefault();
    const amt = parseRupees(amountText);
    if (amt <= 0n) return;
    await onCommit(
      [
        {
          kind: 'cashbook.entry',
          id: newStableId('cap'),
          date: today,
          classification: 'capital_in',
          medium,
          amount: amt,
          category: 'व्यवसाय भांडवल वाढ',
          note
        }
      ],
      'नवीन व्यवसाय भांडवल नोंदवले गेले.'
    );
    setAmountText('');
    setNote('');
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>🏦 भांडवल व्यवस्थापन केंद्र (Capital Management Center)</h2>
            <div className="sub">सर्व आकडे सत्यापित Double-Entry व BigInt लेजरमधून मोजलेले</div>
          </div>
          <button type="button" onClick={() => onNavigate('cashbook')}>कॅशबुक व बँक →</button>
        </div>

        <div className="metrics">
          <article className="metric"><small>एकूण व्यवसाय भांडवल</small><strong>{mask(formatPaise(totalBusinessCapital))}</strong></article>
          <article className="metric"><small>कर्जात गुंतवलेले मुद्दल</small><strong>{mask(formatPaise(summary.totalLoanPrincipal))}</strong></article>
          <article className="metric"><small>उधारीत अडकलेले भांडवल</small><strong>{mask(formatPaise(summary.totalUdhaariOutstanding))}</strong></article>
          <article className="metric"><small>उपलब्ध भांडवल (रोख + बँक)</small><strong>{mask(formatPaise(availableLiquidity))}</strong></article>
          <article className="metric"><small>हातातील रोख (Cash)</small><strong>{mask(formatPaise(summary.cashNet))}</strong></article>
          <article className="metric"><small>बँक शिल्लक (Bank)</small><strong>{mask(formatPaise(summary.bankNet))}</strong></article>
        </div>
      </div>

      <form className="card stack" onSubmit={handleAddCapital}>
        <h3>+ व्यवसायात नवीन भांडवल जमा करा</h3>
        <div className="grid-form">
          <label>रक्कम (₹)<input value={amountText} onChange={e => setAmountText(e.target.value)} placeholder="उदा. 50000" required /></label>
          <label>
            माध्यम
            <select value={medium} onChange={e => setMedium(e.target.value as 'cash' | 'bank')}>
              <option value="cash">रोख (Cash)</option>
              <option value="bank">बँक / UPI</option>
            </select>
          </label>
          <label>तपशील / टीप<input value={note} onChange={e => setNote(e.target.value)} placeholder="उदा. स्वतःचे भांडवल" /></label>
        </div>
        <button type="submit" className="primary">भांडवल नोंदवा</button>
      </form>
    </section>
  );
}

export function InterestManagementView({ledger, month, mask, onCommit, onNavigate}: CommonModuleProps) {
  const today = todayIstIso();
  const split = useMemo(() => ledger.dashboardSplitBreakdown(month), [ledger, month]);
  const unassessed = useMemo(() => ledger.buildBulkAssessEvents(month, today), [ledger, month, today]);

  const [principalText, setPrincipalText] = useState('65000');
  const [rateText, setRateText] = useState('10');
  const [monthsText, setMonthsText] = useState('12');
  const [method, setMethod] = useState<'flat' | 'reducing'>('reducing');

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

  return (
    <section className="stack">
      <div className="card stack">
        <div className="topbar">
          <div>
            <h2>💹 व्याज व्यवस्थापन केंद्र (Interest Management Center)</h2>
            <div className="sub">महिना: {month} · BigInt अचूक व्याज आकारणी व वसुली स्थिती</div>
          </div>
          <div className="actions">
            {unassessed.length > 0 && (
              <button
                type="button"
                className="primary"
                onClick={() => void onCommit(unassessed, `${month} साठी ${unassessed.length} खात्यांचे मासिक व्याज आकारले गेले.`)}
              >
                ⚡ सर्व खात्यांचे व्याज आकारा ({unassessed.length})
              </button>
            )}
            <button type="button" onClick={() => onNavigate('collection')}>वसुली केंद्र →</button>
          </div>
        </div>

        <div className="metrics">
          <article className="metric"><small>अपेक्षित मासिक व्याज</small><strong>{mask(formatPaise(split.expectedInterest))}</strong></article>
          <article className="metric"><small>प्रत्यक्ष जमा व्याज</small><strong>{mask(formatPaise(split.collectedInterest))}</strong></article>
          <article className="metric"><small>चालू महिना बाकी</small><strong>{mask(formatPaise(split.currentPending))}</strong></article>
          <article className="metric"><small>मागील थकबाकी व्याज</small><strong>{mask(formatPaise(split.pastPending))}</strong></article>
          <article className="metric"><small>वसुली प्रमाण</small><strong>{split.collectionPct}%</strong></article>
        </div>
      </div>

      <section className="card">
        <h3>अचूक BigInt व्याज व EMI कॅल्क्युलेटर</h3>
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
    </section>
  );
}

export function TransactionCenterView({ledger, month, mask, onNavigate}: CommonModuleProps) {
  const monthNotes = useMemo(() => ledger.monthNotesView(month), [ledger, month]);
  const [bucketFilter, setBucketFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return monthNotes.rows.filter(r => {
      if (bucketFilter !== 'all' && r.bucket !== bucketFilter) return false;
      if (search.trim() && !matchesSmartQuery(search, [r.customerName, r.kindLabel, r.note, r.date])) return false;
      return true;
    });
  }, [monthNotes.rows, bucketFilter, search]);

  return (
    <section className="stack">
      <div className="card stack">
        <div className="topbar">
          <div>
            <h2>🧾 व्यवहार केंद्र (Transaction Center · {month})</h2>
            <div className="sub">सर्व कर्ज वाटप, व्याज जमा, उधारी आणि कॅशबुक व्यवहार एकाच ठिकाणी</div>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={() => onNavigate('collection')}>+ व्याज जमा</button>
            <button type="button" onClick={() => onNavigate('udhaari')}>+ उधारी व्यवहार</button>
            <button type="button" onClick={() => onNavigate('cashbook')}>+ कॅशबुक नोंद</button>
          </div>
        </div>

        <div className="metrics">
          <article className="metric"><small>एकूण व्यवहार</small><strong>{monthNotes.rows.length}</strong></article>
          <article className="metric"><small>एकूण आवक (Incoming)</small><strong>{mask(formatPaise(monthNotes.totalIncoming))}</strong></article>
          <article className="metric"><small>एकूण जावक (Outgoing)</small><strong>{mask(formatPaise(monthNotes.totalOutgoing))}</strong></article>
          <article className="metric"><small>निव्वळ रोकड प्रवाह</small><strong>{mask(formatPaise(monthNotes.netLiquid))}</strong></article>
        </div>

        <div className="grid-form">
          <label>
            व्यवहार शोधा
            <input placeholder="ग्राहक नाव, प्रकार किंवा टीप..." value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <label>
            विभाग फिल्टर
            <select value={bucketFilter} onChange={e => setBucketFilter(e.target.value)}>
              <option value="all">सर्व व्यवहार ({monthNotes.rows.length})</option>
              <option value="interestAndPayments">व्याज व वसुली ({monthNotes.counts.interestAndPayments})</option>
              <option value="newAccounts">नवीन खाती ({monthNotes.counts.newAccounts})</option>
              <option value="principalAndCompound">मुद्दल व चक्रवाढ ({monthNotes.counts.principalAndCompound})</option>
              <option value="udhaari">उधारी ({monthNotes.counts.udhaari})</option>
              <option value="cashbook">कॅशबुक ({monthNotes.counts.cashbook})</option>
            </select>
          </label>
        </div>
      </div>

      <div className="card">
        {filtered.length === 0 ? (
          <p className="muted">या महिन्यात निवडलेल्या फिल्टरसाठी व्यवहार आढळले नाहीत.</p>
        ) : (
          <div className="list-rows">
            {filtered.slice(0, 80).map(r => (
              <div key={r.id} className="row-item row-main">
                <div>
                  <strong>{r.customerName}</strong> · <span className="pill">{r.kindLabel}</span> <span className="muted">{r.date} · {r.medium.toUpperCase()}</span>
                  {r.note && <div className="muted">{r.note}</div>}
                </div>
                <div className="row-nums">
                  {r.incoming > 0n && <span style={{color: '#10b981'}}>+ {mask(formatPaise(r.incoming))}</span>}
                  {r.outgoing > 0n && <span style={{color: '#f87171'}}>- {mask(formatPaise(r.outgoing))}</span>}
                  {r.noncash > 0n && <span>अजमाव: {mask(formatPaise(r.noncash))}</span>}
                  {r.accountId && (
                    <button type="button" onClick={() => onNavigate('customers')}>ग्राहक पहा</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function SmartNotesCenterView({ledger, month, onOpenCustomer}: CommonModuleProps) {
  const [query, setQuery] = useState('');
  const profiles = useMemo(() => ledger.listProfiles({role: 'all', query}), [ledger, query]);
  const monthNotes = useMemo(() => ledger.monthNotesView(month), [ledger, month]);

  const profilesWithNotes = profiles.filter(p => p.note.trim().length > 0 || p.guarantorText.trim().length > 0);
  const txWithNotes = monthNotes.rows.filter(r => r.note.trim().length > 0);

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>📝 स्मार्ट नोंदी केंद्र (Smart Notes · नोंदी)</h2>
            <div className="sub">सर्व ग्राहक टिपा, जामीनदार संदर्भ आणि व्यवहारांवरील नोंदी</div>
          </div>
          <input
            type="search"
            style={{minWidth: 240}}
            placeholder="नोंद किंवा ग्राहक शोधा..."
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="card stack">
        <h3>ग्राहक व जामीनदार टिपा ({profilesWithNotes.length})</h3>
        {profilesWithNotes.length === 0 ? (
          <p className="muted">कोणतीही ग्राहक टीप आढळली नाही.</p>
        ) : (
          profilesWithNotes.map(p => (
            <div key={p.id} className="row-item row-main">
              <div>
                <strong>{p.name}</strong> {p.guarantorText && <span className="pill">जामीनदार: {p.guarantorText}</span>}
                <div className="muted">{p.note || '—'}</div>
              </div>
              {p.role === 'customer' && (
                <button type="button" onClick={() => onOpenCustomer(p.id)}>360 उघडा →</button>
              )}
            </div>
          ))
        )}
      </div>

      <div className="card stack">
        <h3>{month} मधील व्यवहार नोंदी ({txWithNotes.length})</h3>
        {txWithNotes.length === 0 ? (
          <p className="muted">या महिन्यात व्यवहारांवर स्वतंत्र टीप नाही.</p>
        ) : (
          txWithNotes.map(r => (
            <div key={r.id} className="row-item row-main">
              <div>
                <strong>{r.customerName}</strong> · <span className="pill">{r.date}</span>
                <div className="muted">{r.note}</div>
              </div>
              <span className="muted">{r.kindLabel}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export function BusinessAnalyticsView({ledger, month, mask, onNavigate}: CommonModuleProps) {
  const today = todayIstIso();
  const year = month.slice(0, 4);
  const health = useMemo(() => computeBusinessHealthScore(ledger, today, month), [ledger, today, month]);
  const annual = useMemo(() => ledger.annualSummary(year), [ledger, year]);
  const split = useMemo(() => ledger.dashboardSplitBreakdown(month), [ledger, month]);

  const netProfit = annual.totals.interestCollected + annual.totals.otherIncome - annual.totals.expense;

  return (
    <section className="stack">
      <div className="card stack">
        <div className="topbar">
          <div>
            <h2>📈 व्यवसाय विश्लेषण केंद्र (Business Analytics · {year})</h2>
            <div className="sub">वार्षिक नफा-तोटा, वसुली प्रमाण आणि Business Health Score</div>
          </div>
          <button type="button" className="primary" onClick={() => onNavigate('reports')}>PDF / Excel रिपोर्ट्स →</button>
        </div>

        <div className="metrics">
          <article className="metric"><small>Business Health Score</small><strong>{health.score} / 100</strong><span className="muted">{health.gradeMr}</span></article>
          <article className="metric"><small>{year} एकूण व्याज जमा</small><strong>{mask(formatPaise(annual.totals.interestCollected))}</strong></article>
          <article className="metric"><small>{year} एकूण खर्च</small><strong>{mask(formatPaise(annual.totals.expense))}</strong></article>
          <article className="metric"><small>{year} निव्वळ नफा (Net Profit)</small><strong>{mask(formatPaise(netProfit))}</strong></article>
          <article className="metric"><small>{month} वसुली कार्यक्षमता</small><strong>{split.collectionPct}%</strong></article>
        </div>

        <div className="actions">
          {health.pillars.map(p => (
            <span key={p.id} className="pill">{p.labelMr}: {p.score}/{p.max}</span>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>{year} महिनावार जमा व खर्च तक्ता</h3>
        <div className="table-scroll">
          <table className="report-table" style={{minWidth: 640}}>
            <thead>
              <tr>
                <th>महिना</th>
                <th>आकारलेले व्याज</th>
                <th>जमा व्याज</th>
                <th>इतर उत्पन्न</th>
                <th>खर्च</th>
                <th>निव्वळ प्रवाह</th>
              </tr>
            </thead>
            <tbody>
              {annual.rows.map(r => (
                <tr key={r.month}>
                  <td><b>{r.month}</b></td>
                  <td>{mask(formatPaise(r.interestAssessed))}</td>
                  <td>{mask(formatPaise(r.interestCollected))}</td>
                  <td>{mask(formatPaise(r.otherIncome))}</td>
                  <td>{mask(formatPaise(r.expense))}</td>
                  <td><b>{mask(formatPaise(r.netLiquid))}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export function SecurityPrivacyCenterView({
  prefs,
  privacyMode,
  emergencyReadOnly,
  onTogglePrivacy,
  onUpdatePrefs,
  onChangePin,
  onToggleEmergencyReadOnly,
  onLockNow,
  onNavigate
}: {
  readonly prefs: AppPreferences;
  readonly privacyMode: boolean;
  readonly emergencyReadOnly: boolean;
  readonly onTogglePrivacy: () => void;
  readonly onUpdatePrefs: (next: AppPreferences) => void;
  readonly onChangePin: (oldPin: string, newPin: string) => Promise<void>;
  readonly onToggleEmergencyReadOnly: (enabled: boolean) => void;
  readonly onLockNow: () => void;
  readonly onNavigate: (root: RootId) => void;
}) {
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');

  return (
    <section className="stack">
      <div className="card stack">
        <div className="topbar">
          <div>
            <h2>🛡️ सुरक्षा आणि गोपनीयता केंद्र (Security & Privacy Center)</h2>
            <div className="sub">AES-256-GCM एन्क्रिप्शन, PIN संरक्षण, ऑटो-लॉक आणि गोपनीय मोड</div>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={onLockNow}>🔒 आता लॉक करा</button>
            <button type="button" onClick={() => onNavigate('guardian')}>गार्डियन ऑडिट →</button>
          </div>
        </div>

        <div className="actions">
          <button type="button" aria-pressed={privacyMode} onClick={onTogglePrivacy}>
            {privacyMode ? '🙈 गोपनीय मोड चालू (रक्कम लपवलेली)' : '👁️ गोपनीय मोड बंद (रक्कम दृश्यमान)'}
          </button>
          <button type="button" aria-pressed={emergencyReadOnly} onClick={() => onToggleEmergencyReadOnly(!emergencyReadOnly)}>
            {emergencyReadOnly ? '🛑 Emergency Read-Only चालू' : '✏️ सामान्य लेखन मोड'}
          </button>
        </div>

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
      </div>

      <form
        className="card stack"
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
        <h3>🔐 ६-अंकी व्हॉल्ट PIN बदला</h3>
        <div className="grid-form">
          <label>जुना ६ अंकी PIN<input type="password" inputMode="numeric" maxLength={6} value={oldPin} onChange={e => setOldPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
          <label>नवीन ६ अंकी PIN<input type="password" inputMode="numeric" maxLength={6} value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
          <label>नवीन PIN पुन्हा टाका<input type="password" inputMode="numeric" maxLength={6} value={confirmNewPin} onChange={e => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
        </div>
        <button type="submit" className="primary">नवीन PIN जतन करा</button>
        {pinMsg && <p className="muted">{pinMsg}</p>}
      </form>
    </section>
  );
}
