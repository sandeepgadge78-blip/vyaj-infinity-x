import {useDeferredValue, useMemo, useState} from 'react';
import {DEFAULT_ALLOCATION_ORDER, formatPaise, parseRupees, type PaymentMedium} from '@vyaj/financial-core';
import {
  matchesSmartQuery,
  newStableId,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger,
  type JobType
} from '@vyaj/domain';

interface InlineCustomerCardsProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onOpenCustomer: (customerId: string) => void;
  readonly onNotifyError: (msg: string) => void;
}

type StatusFilter = 'all' | 'govt' | 'private' | 'fullPaid' | 'partial' | 'unpaid' | 'closed';

const JOB_LABELS: Record<JobType, string> = {
  '': '',
  govt: 'सरकारी',
  private: 'खाजगी',
  business: 'व्यवसाय',
  other: 'इतर'
};

export function InlineCustomerCards({
  ledger,
  month,
  mask,
  onCommit,
  onOpenCustomer,
  onNotifyError
}: InlineCustomerCardsProps) {
  const today = todayIstIso();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [cardTab, setCardTab] = useState<'hishob' | 'principal' | 'info' | 'promises'>('hishob');
  const [payAmounts, setPayAmounts] = useState<Record<string, string>>({});
  const [payMediums, setPayMediums] = useState<Record<string, PaymentMedium>>({});
  const [busyLoanId, setBusyLoanId] = useState<string | null>(null);
  const [limit, setLimit] = useState(30);

  const deferredSearch = useDeferredValue(search);

  const customerRows = useMemo(() => {
    const profiles = ledger.listProfiles({role: 'customer'});
    return profiles.map((p, idx) => {
      const c360 = ledger.getCustomer360(p.id, month);
      const activeLoans = c360 ? c360.loans.filter(l => l.status === 'active') : [];
      const closedLoans = c360 ? c360.loans.filter(l => l.status !== 'active') : [];
      const primaryLoan = activeLoans[0] ?? closedLoans[0] ?? null;
      const totalPrincipal = c360?.totalLoanPrincipal ?? 0n;
      const totalInterestDue = c360?.totalInterestDue ?? 0n;
      const pastDue = activeLoans.reduce((s, l) => s + l.pastDueInterest, 0n);
      const monthlyEst = activeLoans.reduce((s, l) => s + l.monthlyInterestEstimate, 0n);
      const currentDue = activeLoans.reduce((s, l) => s + l.currentMonthDue, 0n);

      let badgeStatus: 'fullPaid' | 'partial' | 'unpaid' | 'closed' = 'unpaid';
      if (activeLoans.length === 0 && closedLoans.length > 0) {
        badgeStatus = 'closed';
      } else if (totalInterestDue === 0n) {
        badgeStatus = 'fullPaid';
      } else if (monthlyEst > 0n && currentDue < monthlyEst) {
        badgeStatus = 'partial';
      } else {
        badgeStatus = 'unpaid';
      }

      return {
        index: idx + 1,
        profile: p,
        c360,
        activeLoans,
        primaryLoan,
        totalPrincipal,
        totalInterestDue,
        pastDue,
        monthlyEst,
        badgeStatus
      };
    });
  }, [ledger, month]);

  const filtered = useMemo(() => {
    return customerRows.filter(row => {
      if (filter === 'govt' && row.profile.jobType !== 'govt') return false;
      if (filter === 'private' && row.profile.jobType !== 'private') return false;
      if (filter === 'fullPaid' && row.badgeStatus !== 'fullPaid') return false;
      if (filter === 'partial' && row.badgeStatus !== 'partial') return false;
      if (filter === 'unpaid' && row.badgeStatus !== 'unpaid') return false;
      if (filter === 'closed' && row.badgeStatus !== 'closed') return false;

      if (
        deferredSearch.trim() &&
        !matchesSmartQuery(deferredSearch, [
          row.profile.name,
          row.profile.mobile,
          row.profile.guarantorText,
          row.profile.companyDept
        ])
      ) {
        return false;
      }
      return true;
    });
  }, [customerRows, filter, deferredSearch]);

  async function handleQuickPay(loanId: string, customerName: string, amountStr: string, medium: PaymentMedium) {
    let amt: bigint;
    try {
      amt = parseRupees(amountStr);
    } catch {
      onNotifyError('कृपया योग्य रक्कम टाका.');
      return;
    }
    if (amt <= 0n) {
      onNotifyError('रक्कम ₹0 पेक्षा जास्त हवी.');
      return;
    }
    setBusyLoanId(loanId);
    try {
      await onCommit(
        [
          {
            kind: 'loan.payment',
            id: newStableId('pay'),
            date: today,
            accountId: loanId,
            amount: amt,
            medium,
            allocationOrder: DEFAULT_ALLOCATION_ORDER,
            note: 'होम डॅशबोर्ड जलद वसुली'
          }
        ],
        `✅ ${customerName} यांची ₹${formatPaise(amt)} वसुली जमा झाली.`
      );
    } finally {
      setBusyLoanId(null);
    }
  }

  const FILTER_CHIPS: readonly {id: StatusFilter; label: string}[] = [
    {id: 'all', label: 'सर्व खाती'},
    {id: 'govt', label: 'Govt'},
    {id: 'private', label: 'Pvt'},
    {id: 'fullPaid', label: 'पूर्ण जमा'},
    {id: 'partial', label: 'अर्धवट'},
    {id: 'unpaid', label: 'बाकी'},
    {id: 'closed', label: 'Closed'}
  ];

  return (
    <section className="stack" aria-label="ग्राहक खाती यादी">
      <div className="vcmd-search-wrap">
        <input
          type="search"
          className="vcmd-search-input"
          placeholder="🔍 नाव (मराठी/इंग्रजी), मोबाईल किंवा जामीनदार शोधा..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="vcmd-filter-row" role="tablist" aria-label="खाते स्थिती फिल्टर">
        {FILTER_CHIPS.map(ch => (
          <button
            key={ch.id}
            type="button"
            className={`vcmd-filter-pill ${filter === ch.id ? 'active' : ''}`}
            onClick={() => setFilter(ch.id)}
          >
            {ch.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <p className="muted">निवडलेल्या फिल्टरमध्ये कोणतेही खाते आढळले नाही.</p>
        </div>
      ) : (
        filtered.slice(0, limit).map(row => {
          const isExpanded = expandedId === row.profile.id;
          const loan = row.primaryLoan;
          const defaultAmt = loan
            ? formatPaise(loan.currentMonthDue > 0n ? loan.currentMonthDue : loan.monthlyInterestEstimate)
            : '0';
          const inputVal = payAmounts[row.profile.id] ?? defaultAmt;
          const medVal = payMediums[row.profile.id] ?? 'cash';

          const statusLabel =
            row.badgeStatus === 'fullPaid'
              ? 'पूर्ण जमा'
              : row.badgeStatus === 'partial'
                ? 'अर्धवट'
                : row.badgeStatus === 'closed'
                  ? 'Closed'
                  : 'बाकी';

          const rateDisplay = loan
            ? `${(Number(loan.currentInterestRate.rate) / 100).toString().replace(/\.00$/, '')}%`
            : '—';

          return (
            <article key={row.profile.id} className="vcmd-cust-card">
              <div className="vcmd-cust-head">
                <div className="vcmd-cust-title-group">
                  <button
                    type="button"
                    className="vcmd-cust-name-btn"
                    onClick={() => onOpenCustomer(row.profile.id)}
                  >
                    <span className="vcmd-cust-num">#{row.index}</span> {row.profile.name}
                  </button>
                  <span className={`vcmd-status-badge status-${row.badgeStatus}`}>{statusLabel}</span>
                </div>

                <div className="actions">
                  {row.profile.mobile && (
                    <a className="vcmd-call-btn" href={`tel:${row.profile.mobile}`}>
                      📞 Call
                    </a>
                  )}
                  <button
                    type="button"
                    className="vcmd-expand-btn"
                    onClick={() => {
                      setExpandedId(isExpanded ? null : row.profile.id);
                      setCardTab('hishob');
                    }}
                  >
                    {isExpanded ? '▲' : '▼'}
                  </button>
                </div>
              </div>

              <div className="vcmd-cust-tags">
                {row.profile.jobType && (
                  <span className="vcmd-tag tag-job">● {JOB_LABELS[row.profile.jobType]}</span>
                )}
                {row.profile.guarantorText && (
                  <span className="vcmd-tag tag-guar">+ जामीनदार: {row.profile.guarantorText}</span>
                )}
                {row.profile.mobile && <span className="muted">{row.profile.mobile}</span>}
              </div>

              <div className="vcmd-cust-metrics">
                <div>
                  <small>एकूण मुद्दल</small>
                  <strong>{mask(formatPaise(row.totalPrincipal))}</strong>
                </div>
                <div>
                  <small>दर (मासिक)</small>
                  <strong>{rateDisplay}</strong>
                </div>
                <div>
                  <small>महिन्याचे व्याज</small>
                  <strong style={{color: '#38bdf8'}}>{mask(formatPaise(row.monthlyEst))}</strong>
                </div>
              </div>

              <div className="vcmd-cust-footer">
                <div>
                  {row.pastDue > 0n ? (
                    <span className="vcmd-past-warn">▲ मागील बाकी: {mask(formatPaise(row.pastDue))}</span>
                  ) : row.totalInterestDue > 0n ? (
                    <span className="muted">चालू बाकी: {mask(formatPaise(row.totalInterestDue))}</span>
                  ) : (
                    <span style={{color: '#22c55e', fontSize: '0.8rem', fontWeight: 700}}>✓ सर्व व्याज जमा</span>
                  )}
                </div>

                <div className="actions">
                  <button type="button" className="vcmd-mini-btn" onClick={() => onOpenCustomer(row.profile.id)}>
                    📄 360 / पावती
                  </button>
                  {loan && (
                    <button
                      type="button"
                      className="vcmd-jama-toggle"
                      onClick={() => {
                        setExpandedId(isExpanded ? null : row.profile.id);
                        setCardTab('hishob');
                      }}
                    >
                      + जमा
                    </button>
                  )}
                </div>
              </div>

              {isExpanded && loan && (
                <div className="vcmd-inline-drawer">
                  <div className="vcmd-card-tabs">
                    <button
                      type="button"
                      className={cardTab === 'hishob' ? 'active' : ''}
                      onClick={() => setCardTab('hishob')}
                    >
                      हिशोब
                    </button>
                    <button
                      type="button"
                      className={cardTab === 'principal' ? 'active' : ''}
                      onClick={() => setCardTab('principal')}
                    >
                      मुद्दल/दर
                    </button>
                    <button
                      type="button"
                      className={cardTab === 'info' ? 'active' : ''}
                      onClick={() => setCardTab('info')}
                    >
                      खाते/माहिती
                    </button>
                    <button
                      type="button"
                      className={cardTab === 'promises' ? 'active' : ''}
                      onClick={() => setCardTab('promises')}
                    >
                      वायदे ({row.c360?.promises.length ?? 0})
                    </button>
                  </div>

                  {cardTab === 'hishob' && (
                    <div className="stack" style={{marginTop: 10}}>
                      <div className="vcmd-pay-box">
                        <div className="row-main" style={{marginBottom: 6}}>
                          <strong style={{color: '#38bdf8', fontSize: '0.84rem'}}>
                            चालू महिना वसुली ({month})
                          </strong>
                          <span className="muted">एकूण देय: {mask(formatPaise(loan.totalInterestDue))}</span>
                        </div>
                        <div className="vcmd-pay-controls">
                          <input
                            inputMode="decimal"
                            value={inputVal}
                            onChange={e => setPayAmounts(prev => ({...prev, [row.profile.id]: e.target.value}))}
                            placeholder="रक्कम ₹"
                          />
                          <select
                            value={medVal}
                            onChange={e =>
                              setPayMediums(prev => ({...prev, [row.profile.id]: e.target.value as PaymentMedium}))
                            }
                          >
                            <option value="cash">Cash</option>
                            <option value="upi">UPI</option>
                            <option value="bank">Bank</option>
                          </select>
                          <button
                            type="button"
                            className="vcmd-green-submit"
                            disabled={busyLoanId === loan.id}
                            onClick={() => void handleQuickPay(loan.id, row.profile.name, inputVal, medVal)}
                          >
                            {busyLoanId === loan.id ? '...' : 'जमा करा'}
                          </button>
                        </div>
                      </div>

                      {loan.totalInterestDue > 0n && (
                        <div className="vcmd-past-box">
                          <div className="row-main">
                            <span>
                              मागील + चालू एकूण बाकी: <b>{mask(formatPaise(loan.totalInterestDue))}</b>
                            </span>
                            <button
                              type="button"
                              className="vcmd-green-submit"
                              disabled={busyLoanId === loan.id}
                              onClick={() =>
                                void handleQuickPay(
                                  loan.id,
                                  row.profile.name,
                                  formatPaise(loan.totalInterestDue),
                                  medVal
                                )
                              }
                            >
                              ✅ सर्व भरा
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {cardTab === 'principal' && (
                    <div className="stack" style={{marginTop: 10}}>
                      <div className="row-main">
                        <span>मूळ मुद्दल: <b>{mask(formatPaise(loan.originalPrincipal))}</b></span>
                        <span>सध्याचे मुद्दल: <b>{mask(formatPaise(loan.currentPrincipal))}</b></span>
                        <span>दर: <b>{rateDisplay} ({loan.currentInterestRate.method})</b></span>
                      </div>
                      <button type="button" className="primary" onClick={() => onOpenCustomer(row.profile.id)}>
                        मुद्दल वाढ / घट किंवा दर बदला →
                      </button>
                    </div>
                  )}

                  {cardTab === 'info' && (
                    <div className="stack" style={{marginTop: 10}}>
                      <div className="muted">
                        विभाग: {row.profile.companyDept || '—'} · जामीनदार: {row.profile.guarantorText || '—'}
                      </div>
                      {row.profile.note && <div className="muted">टीप: {row.profile.note}</div>}
                      <button type="button" className="primary" onClick={() => onOpenCustomer(row.profile.id)}>
                        संपूर्ण Customer 360 उघडा →
                      </button>
                    </div>
                  )}

                  {cardTab === 'promises' && (
                    <div className="stack" style={{marginTop: 10}}>
                      {(row.c360?.promises ?? []).length === 0 ? (
                        <p className="muted">कोणताही सक्रिय वायदा नाही.</p>
                      ) : (
                        row.c360?.promises.map(pr => (
                          <div key={pr.id} className="row-main">
                            <span>📅 {pr.dueDate} · {mask(formatPaise(pr.expectedAmount))} ({pr.status})</span>
                          </div>
                        ))
                      )}
                      <button type="button" onClick={() => onOpenCustomer(row.profile.id)}>
                        नवीन वायदा / WhatsApp रिमाइंडर →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })
      )}

      {filtered.length > limit && (
        <button type="button" onClick={() => setLimit(l => l + 30)}>
          आणखी खाती पहा ({filtered.length - limit} शिल्लक)...
        </button>
      )}
    </section>
  );
}
