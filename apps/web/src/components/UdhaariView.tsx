import {useDeferredValue, useMemo, useState, type FormEvent} from 'react';
import {formatPaise, parseRate, parseRupees, type PaymentMedium} from '@vyaj/financial-core';
import {
  matchesSmartQuery,
  newStableId,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger,
  type UdhaariAccountView
} from '@vyaj/domain';

interface UdhaariViewProps {
  readonly ledger: BusinessLedger;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onNotifyError: (msg: string) => void;
}

const PAGE_SIZE = 25;

export function UdhaariView({ledger, mask, onCommit, onNotifyError}: UdhaariViewProps) {
  const today = todayIstIso();
  const list = ledger.listAllUdhaaris();
  const customers = ledger.listProfiles({role: 'customer'});

  const [query, setQuery] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [page, setPage] = useState(1);
  const deferredQuery = useDeferredValue(query);

  const [custId, setCustId] = useState(customers[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [medium, setMedium] = useState<PaymentMedium>('cash');

  const [activeAction, setActiveAction] = useState<{u: UdhaariAccountView; kind: 'topup' | 'repay' | 'convert'} | null>(null);
  const [actAmt, setActAmt] = useState('');
  const [actMed, setActMed] = useState<PaymentMedium>('cash');
  const [convRate, setConvRate] = useState('3');
  const [convPartial, setConvPartial] = useState(false);

  const filtered = useMemo(() => {
    return list.filter(u => {
      if (onlyOpen && u.outstanding === 0n) return false;
      if (deferredQuery.trim() && !matchesSmartQuery(deferredQuery, [u.customerName, u.label, u.id])) return false;
      return true;
    });
  }, [list, onlyOpen, deferredQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageList = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  async function handleOpen(e: FormEvent) {
    e.preventDefault();
    const targetCust = custId || customers[0]?.id;
    if (!targetCust) { onNotifyError('आधी किमान एक ग्राहक तयार करा.'); return; }
    let amt: bigint;
    try { amt = parseRupees(amount); } catch { onNotifyError('कृपया योग्य रक्कम टाका.'); return; }
    await onCommit(
      [{kind: 'udhaari.open', id: newStableId('ev'), date: today, accountId: newStableId('ud'), customerId: targetCust, label: label || 'उधारी', amount: amt, medium, note: ''}],
      'नवीन उधारी खाते उघडले.'
    );
    setLabel('');
    setAmount('');
  }

  async function handleAction(e: FormEvent) {
    e.preventDefault();
    if (!activeAction) return;
    let amt: bigint;
    try { amt = parseRupees(actAmt); } catch { onNotifyError('कृपया योग्य रक्कम टाका.'); return; }
    const u = activeAction.u;

    if (activeAction.kind === 'topup') {
      await onCommit(
        [{kind: 'udhaari.topup', id: newStableId('ut'), date: today, accountId: u.id, amount: amt, medium: actMed, note: 'उधारी वाढ'}],
        'अतिरिक्त उधारी नोंदवली (Payoff नंतरही सुरक्षित).'
      );
    } else if (activeAction.kind === 'repay') {
      await onCommit(
        [{kind: 'udhaari.repay', id: newStableId('ur'), date: today, accountId: u.id, amount: amt, medium: actMed, note: 'उधारी परतफेड'}],
        'उधारी परतफेड नोंदवली.'
      );
    } else {
      let rate: bigint;
      try { rate = parseRate(convRate); } catch { onNotifyError('योग्य व्याज दर (%) टाका.'); return; }
      const convAmount = convPartial ? amt : u.outstanding;
      await onCommit(
        [{
          kind: 'udhaari.convert',
          id: newStableId('uc'),
          date: today,
          accountId: u.id,
          destinationLoanId: newStableId('ln'),
          amount: convAmount,
          destinationLabel: `${u.label} (रूपांतरित)`,
          partial: (convAmount) < u.outstanding,
          terms: {rate, period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          compoundEnabled: false
        }],
        'उधारी व्याजाच्या कर्जात अचूक रूपांतरित झाली (Non-Cash Transfer).'
      );
    }
    setActiveAction(null);
    setActAmt('');
  }

  return (
    <section className="stack">
      <form className="card stack" onSubmit={handleOpen}>
        <h2>नवीन उधारी नोंदवा (बिनव्याजी)</h2>
        <div className="grid-form">
          <label>
            ग्राहक
            <select value={custId || customers[0]?.id || ''} onChange={e => setCustId(e.target.value)} required>
              {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>तपशील<input value={label} onChange={e => setLabel(e.target.value)} placeholder="उदा. हातउसने" /></label>
          <label>रक्कम (₹) *<input value={amount} onChange={e => setAmount(e.target.value)} required /></label>
          <label>
            माध्यम
            <select value={medium} onChange={e => setMedium(e.target.value as PaymentMedium)}>
              <option value="cash">रोख</option>
              <option value="upi">UPI</option>
              <option value="bank">बँक</option>
            </select>
          </label>
        </div>
        <button type="submit" className="primary">उधारी खाते उघडा</button>
      </form>

      <div className="card stack">
        <div className="topbar">
          <h3>उधारी वही ({filtered.length} / {list.length})</h3>
          <div className="actions">
            <button type="button" aria-pressed={onlyOpen} onClick={() => { setOnlyOpen(true); setPage(1); }}>फक्त शिल्लक</button>
            <button type="button" aria-pressed={!onlyOpen} onClick={() => { setOnlyOpen(false); setPage(1); }}>सर्व</button>
          </div>
        </div>

        <input
          type="search"
          placeholder="उधारी ग्राहक किंवा तपशील शोधा..."
          value={query}
          onChange={e => { setQuery(e.target.value); setPage(1); }}
        />

        {pageList.length === 0 ? (
          <p className="muted">निवडलेल्या फिल्टरमध्ये उधारी खाते नाही.</p>
        ) : (
          pageList.map(u => (
            <article key={u.id} className="row-item">
              <div className="row-main">
                <div>
                  <strong>{u.customerName}</strong> · {u.label} <span className="pill">{u.status}</span>
                  <div className="muted">
                    दिलेले: {mask(formatPaise(u.given))} · परत: {mask(formatPaise(u.repaid))} · रूपांतरित: {mask(formatPaise(u.converted))}
                  </div>
                </div>
                <strong>बाकी: {mask(formatPaise(u.outstanding))}</strong>
              </div>

              {activeAction?.u.id === u.id ? (
                <form className="stack" onSubmit={handleAction} style={{marginTop: 8}}>
                  <div className="grid-form">
                    {activeAction.kind === 'convert' ? (
                      <>
                        <label className="check-row">
                          <input type="checkbox" checked={convPartial} onChange={e => setConvPartial(e.target.checked)} />
                          <span>अंशतः (Partial) रूपांतरण</span>
                        </label>
                        {convPartial && <label>रक्कम (₹)<input value={actAmt} onChange={e => setActAmt(e.target.value)} required /></label>}
                        <label>नवीन मासिक दर (%)<input value={convRate} onChange={e => setConvRate(e.target.value)} required /></label>
                      </>
                    ) : (
                      <>
                        <label>रक्कम (₹)<input value={actAmt} onChange={e => setActAmt(e.target.value)} required /></label>
                        <label>
                          माध्यम
                          <select value={actMed} onChange={e => setActMed(e.target.value as PaymentMedium)}>
                            <option value="cash">रोख</option>
                            <option value="upi">UPI</option>
                            <option value="bank">बँक</option>
                          </select>
                        </label>
                      </>
                    )}
                  </div>
                  <div className="actions">
                    <button type="submit" className="primary">नोंदवा</button>
                    <button type="button" onClick={() => setActiveAction(null)}>रद्द</button>
                  </div>
                </form>
              ) : (
                <div className="actions">
                  <button type="button" onClick={() => { setActiveAction({u, kind: 'topup'}); setActAmt(''); }}>+ अतिरिक्त उधारी (Top-up)</button>
                  {u.outstanding > 0n && (
                    <>
                      <button type="button" className="primary" onClick={() => { setActiveAction({u, kind: 'repay'}); setActAmt((u.outstanding / 100n).toString()); }}>परतफेड</button>
                      <button type="button" onClick={() => { setActiveAction({u, kind: 'convert'}); setActAmt((u.outstanding / 100n).toString()); setConvPartial(false); }}>कर्जात रूपांतरित करा</button>
                    </>
                  )}
                </div>
              )}
            </article>
          ))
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
