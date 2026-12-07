import {useDeferredValue, useMemo, useState} from 'react';
import {DEFAULT_ALLOCATION_ORDER, formatPaise, parseRupees} from '@vyaj/financial-core';
import {
  matchesSmartQuery,
  newStableId,
  shiftIsoDate,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger
} from '@vyaj/domain';

interface CollectionDayViewProps {
  readonly mode: 'collection' | 'day';
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onOpenCustomer: (customerId: string) => void;
  readonly onNotifyError: (msg: string) => void;
}

const PAGE_SIZE = 25;

export function CollectionDayView({mode, ledger, month, mask, onCommit, onOpenCustomer, onNotifyError}: CollectionDayViewProps) {
  const today = todayIstIso();
  const [date, setDate] = useState(today);
  const [quickAmounts, setQuickAmounts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('all');
  const [page, setPage] = useState(1);
  const [bulkBusy, setBulkBusy] = useState(false);

  const deferredSearch = useDeferredValue(search);

  const activeLoans = useMemo(
    () => ledger.listAllLoans(month).filter(l => l.status === 'active'),
    [ledger, month]
  );

  const unassessedEvents = useMemo(
    () => ledger.buildBulkAssessEvents(month, today),
    [ledger, month, today]
  );

  const filteredLoans = useMemo(() => {
    return activeLoans.filter(l => {
      if (statusFilter === 'pending' && l.totalInterestDue === 0n && l.currentMonthAssessed) return false;
      if (deferredSearch.trim() && !matchesSmartQuery(deferredSearch, [l.customerName, l.customerMobile, l.label, l.id])) {
        return false;
      }
      return true;
    });
  }, [activeLoans, statusFilter, deferredSearch]);

  if (mode === 'day') {
    const day = ledger.dayLedger(date);
    return (
      <section className="stack">
        <div className="card">
          <div className="topbar">
            <h2>दिवस हिशोब (Day Ledger)</h2>
            <div className="actions">
              <button type="button" onClick={() => setDate(d => shiftIsoDate(d, -1))}>← मागील</button>
              <button type="button" onClick={() => setDate(today)}>आज</button>
              <button type="button" onClick={() => setDate(d => shiftIsoDate(d, 1))}>पुढील →</button>
            </div>
          </div>
          <label>
            तारीख निवडा
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <div className="metrics" style={{marginTop: 12}}>
            <article className="metric"><small>एकूण आवक (In)</small><strong>{mask(formatPaise(day.incoming))}</strong></article>
            <article className="metric"><small>एकूण जावक (Out)</small><strong>{mask(formatPaise(day.outgoing))}</strong></article>
            <article className="metric"><small>निव्वळ रोख/बँक (Net)</small><strong>{mask(formatPaise(day.net))}</strong></article>
            <article className="metric"><small>Non-cash समायोजन</small><strong>{mask(formatPaise(day.noncash))}</strong></article>
          </div>
        </div>

        <div className="card">
          <h3>{date} चे व्यवहार ({day.rows.length})</h3>
          {day.rows.length === 0 ? (
            <p className="muted">या तारखेला कोणताही व्यवहार नोंदवलेला नाही.</p>
          ) : (
            day.rows.map(r => (
              <div key={r.id} className="row-item row-main">
                <div>
                  <strong>{r.customerName}</strong> · {r.kind} ({r.medium})
                  {r.note && <div className="muted">{r.note}</div>}
                </div>
                <strong>
                  {r.incoming > 0n
                    ? `+${mask(formatPaise(r.incoming))}`
                    : r.outgoing > 0n
                      ? `-${mask(formatPaise(r.outgoing))}`
                      : `NC ${mask(formatPaise(r.noncash))}`}
                </strong>
              </div>
            ))
          )}
        </div>
      </section>
    );
  }

  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageLoans = filteredLoans.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  async function handleBulkAssess() {
    if (unassessedEvents.length === 0) return;
    setBulkBusy(true);
    try {
      for (let i = 0; i < unassessedEvents.length; i += 64) {
        const batch = unassessedEvents.slice(i, i + 64);
        await onCommit(
          batch,
          `${month} महिन्याचे सर्व ${unassessedEvents.length} सक्रिय खात्यांचे मासिक व्याज अचूक आकारले गेले.`
        );
      }
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <section className="stack">
      {unassessedEvents.length > 0 && (
        <div className="card">
          <div className="row-main">
            <div>
              <strong>📅 १ तारीख मासिक व्याज आकारणी ({month})</strong>
              <div className="muted">
                अजून <b>{unassessedEvents.length}</b> सक्रिय खात्यांचे {month} चे व्याज आकारायचे बाकी आहे (आधी आकारलेली खाती वगळली जातील).
              </div>
            </div>
            <button type="button" className="primary" disabled={bulkBusy} onClick={handleBulkAssess}>
              {bulkBusy ? 'आकारणी सुरू...' : `⚡ सर्व ${unassessedEvents.length} खात्यांचे व्याज आकारा`}
            </button>
          </div>
        </div>
      )}

      <div className="card stack">
        <div className="topbar">
          <h2>जलद व्याज वसुली ({month}) — {filteredLoans.length} / {activeLoans.length}</h2>
          <div className="actions">
            <button type="button" aria-pressed={statusFilter === 'all'} onClick={() => { setStatusFilter('all'); setPage(1); }}>सर्व</button>
            <button type="button" aria-pressed={statusFilter === 'pending'} onClick={() => { setStatusFilter('pending'); setPage(1); }}>फक्त बाकी</button>
          </div>
        </div>

        <input
          type="search"
          placeholder="ग्राहक नाव, मोबाईल किंवा खाते शोधा (मराठी / English)..."
          value={search}
          onChange={e => { setSearch(e.target.value); setPage(1); }}
        />

        {pageLoans.length === 0 ? (
          <p className="muted">निवडलेल्या फिल्टरमध्ये सक्रिय कर्ज खाते नाही.</p>
        ) : (
          pageLoans.map(l => {
            const defaultVal = l.totalInterestDue > 0n ? (l.totalInterestDue / 100n).toString() : (l.monthlyInterestEstimate / 100n).toString();
            const val = quickAmounts[l.id] ?? defaultVal;
            return (
              <article key={l.id} className="row-item">
                <div className="row-main">
                  <div>
                    <strong>{l.customerName}</strong> · {l.label}
                    <div className="muted">
                      मुद्दल: {mask(formatPaise(l.currentPrincipal))} · व्याज बाकी: <b>{mask(formatPaise(l.totalInterestDue))}</b>
                    </div>
                  </div>
                  <button type="button" onClick={() => onOpenCustomer(l.customerId)}>360 →</button>
                </div>
                <div className="actions">
                  {!l.currentMonthAssessed && (
                    <button
                      type="button"
                      onClick={() => onCommit([{kind: 'loan.assess', id: newStableId('as'), date: today, accountId: l.id, month}], `${l.customerName}: ${month} व्याज आकारले.`)}
                    >
                      व्याज आकारा
                    </button>
                  )}
                  <input
                    style={{width: 120}}
                    value={val}
                    onChange={e => setQuickAmounts(prev => ({...prev, [l.id]: e.target.value}))}
                    aria-label="रक्कम"
                  />
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      try {
                        const amt = parseRupees(val);
                        void onCommit([{kind: 'loan.payment', id: newStableId('qpay'), date: today, accountId: l.id, amount: amt, medium: 'cash', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'जलद वसुली'}], `${l.customerName}: रोख जमा झाले.`);
                      } catch { onNotifyError('कृपया योग्य रक्कम टाका.'); }
                    }}
                  >
                    रोख जमा
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        const amt = parseRupees(val);
                        void onCommit([{kind: 'loan.payment', id: newStableId('qpay'), date: today, accountId: l.id, amount: amt, medium: 'upi', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'UPI जलद वसुली'}], `${l.customerName}: UPI जमा झाले.`);
                      } catch { onNotifyError('कृपया योग्य रक्कम टाका.'); }
                    }}
                  >
                    UPI जमा
                  </button>
                </div>
              </article>
            );
          })
        )}

        {totalPages > 1 && (
          <div className="actions">
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>← मागील</button>
            <span className="muted">पान {safePage} / {totalPages}</span>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>पुढील →</button>
          </div>
        )}
      </div>
    </section>
  );
}
