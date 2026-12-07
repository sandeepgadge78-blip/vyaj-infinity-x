import {useMemo, useState, type ChangeEvent, type FormEvent} from 'react';
import {daysInMonth, formatPaise, parseRupees, type PaymentMedium} from '@vyaj/financial-core';
import {
  newStableId,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger,
  type CashbookClassification
} from '@vyaj/domain';
import {
  cashbookXlsx,
  parseIndianBankStatement,
  reconcileBankStatement,
  type BankReconciliationResult
} from '@vyaj/reports';
import {downloadBytes} from '../utils/download.js';

interface CashbookViewProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onNotifyError: (msg: string) => void;
}

const CLASS_LABELS: Readonly<Record<CashbookClassification, string>> = Object.freeze({
  expense: 'खर्च (Expense)',
  income: 'इतर उत्पन्न (Other Income)',
  capital_in: 'भांडवल जमा (Capital In)',
  capital_out: 'भांडवल काढले (Capital Out)',
  opening_balance: 'आरंभी शिल्लक (Opening Balance)',
  transfer_cash_to_bank: 'रोख -> बँक ट्रान्सफर',
  transfer_bank_to_cash: 'बँक -> रोख ट्रान्सफर'
});

export function CashbookView({ledger, month, mask, onCommit, onNotifyError}: CashbookViewProps) {
  const today = todayIstIso();
  const dim = daysInMonth(month);
  const from = `${month}-01`;
  const to = `${month}-${String(dim).padStart(2, '0')}`;

  const summary = useMemo(() => ledger.cashbookSummary(from, to), [ledger, from, to]);

  const [classification, setClassification] = useState<CashbookClassification>('expense');
  const [medium, setMedium] = useState<PaymentMedium>('cash');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');

  // Bank CSV reconciliation state
  const [csvText, setCsvText] = useState('');
  const [recon, setRecon] = useState<BankReconciliationResult | null>(null);
  const [reconErr, setReconErr] = useState('');

  const isTransfer = classification === 'transfer_cash_to_bank' || classification === 'transfer_bank_to_cash';

  async function handleAddEntry(e: FormEvent) {
    e.preventDefault();
    let amt: bigint;
    try {
      amt = parseRupees(amount);
    } catch {
      onNotifyError('कृपया योग्य रक्कम (₹) टाका.');
      return;
    }
    const ev: BusinessEvent = {
      kind: 'cashbook.entry',
      id: newStableId('cb'),
      date: today,
      classification,
      medium: isTransfer ? (classification === 'transfer_cash_to_bank' ? 'cash' : 'bank') : medium,
      amount: amt,
      category: category.trim() || CLASS_LABELS[classification],
      note
    };
    await onCommit([ev], 'कॅशबुक नोंद अचूक जतन झाली (Trial Balance Verified).');
    setAmount('');
    setCategory('');
    setNote('');
  }

  async function handleSameDayVoid(targetId: string) {
    const ev: BusinessEvent = {
      kind: 'cashbook.void',
      id: newStableId('cbv'),
      date: today,
      targetId,
      reason: 'entry-error-no-funds-moved'
    };
    await onCommit([ev], 'त्याच दिवसाची चुकीची नोंद रद्द (Compensating Void) केली.');
  }

  function runBankReconcile(rawCsv: string) {
    setReconErr('');
    try {
      const parsed = parseIndianBankStatement(rawCsv);
      const res = reconcileBankStatement(ledger, parsed, from, to);
      setRecon(res);
    } catch (err) {
      setRecon(null);
      setReconErr(err instanceof Error ? `CSV त्रुटी: ${err.message}` : 'बँक स्टेटमेंट वाचता आले नाही.');
    }
  }

  async function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    runBankReconcile(text);
    e.target.value = '';
  }

  function handleDownloadXlsx() {
    const bytes = cashbookXlsx(summary);
    downloadBytes(bytes, `vyaj-cashbook-${month}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>कॅशबुक व बँक खाते ({month})</h2>
            <div className="muted">
              Trial Balance: <b>{summary.trialBalanced ? '✅ संतुलित' : '⚠️ विसंगती'}</b> · अंतर्गत ट्रान्सफर नफा मानले जात नाहीत
            </div>
          </div>
          <button type="button" className="primary" onClick={handleDownloadXlsx}>
            Excel (.xlsx) डाउनलोड
          </button>
        </div>

        <div className="metrics">
          <article className="metric">
            <small>रोख अखेरची शिल्लक (Cash)</small>
            <strong>{mask(formatPaise(summary.cashClosing))}</strong>
            <span className="muted">आवक +{mask(formatPaise(summary.cashIn))} / जावक -{mask(formatPaise(summary.cashOut))}</span>
          </article>
          <article className="metric">
            <small>बँक अखेरची शिल्लक (Bank/UPI)</small>
            <strong>{mask(formatPaise(summary.bankClosing))}</strong>
            <span className="muted">आवक +{mask(formatPaise(summary.bankIn))} / जावक -{mask(formatPaise(summary.bankOut))}</span>
          </article>
          <article className="metric">
            <small>महिना खर्च (Expense)</small>
            <strong>{mask(formatPaise(summary.totalExpense))}</strong>
            <span className="muted">इतर उत्पन्न: {mask(formatPaise(summary.totalOtherIncome))}</span>
          </article>
          <article className="metric">
            <small>भांडवल निव्वळ (Capital)</small>
            <strong>{mask(formatPaise(summary.capitalNet))}</strong>
            <span className="muted">Cash↔Bank: {mask(formatPaise(summary.transferVolume))}</span>
          </article>
        </div>
      </div>

      <form className="card stack" onSubmit={handleAddEntry}>
        <h3>नवीन कॅशबुक नोंद (खर्च / भांडवल / ट्रान्सफर)</h3>
        <div className="grid-form">
          <label>
            व्यवहाराचा प्रकार
            <select value={classification} onChange={e => setClassification(e.target.value as CashbookClassification)}>
              {(Object.entries(CLASS_LABELS) as [CashbookClassification, string][]).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </label>
          {!isTransfer && (
            <label>
              माध्यम
              <select value={medium} onChange={e => setMedium(e.target.value as PaymentMedium)}>
                <option value="cash">रोख (Cash)</option>
                <option value="upi">UPI (बँक)</option>
                <option value="bank">बँक (Bank)</option>
              </select>
            </label>
          )}
          <label>
            रक्कम (₹) *
            <input value={amount} onChange={e => setAmount(e.target.value)} placeholder="उदा. 500" required />
          </label>
          <label>
            वर्गवारी (उदा. ऑफिस भाडे / चहा / भांडवल)
            <input value={category} onChange={e => setCategory(e.target.value)} maxLength={60} />
          </label>
        </div>
        <label>
          टीप
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={200} />
        </label>
        <button type="submit" className="primary">कॅशबुकमध्ये नोंदवा</button>
      </form>

      <div className="card stack">
        <h3>{month} मधील कॅशबुक नोंदी ({summary.entries.length})</h3>
        {summary.entries.length === 0 ? (
          <p className="muted">या महिन्यात कोणतीही स्वतंत्र कॅशबुक नोंद नाही.</p>
        ) : (
          summary.entries.map(e => (
            <article key={e.id} className="row-item">
              <div className="row-main">
                <div>
                  <strong>{e.date}</strong> · {CLASS_LABELS[e.classification]} ({e.category})
                  {e.correctedBy && <span className="pill">VOID</span>}
                  {e.note && <div className="muted">{e.note}</div>}
                </div>
                <div className="actions">
                  <strong>{mask(formatPaise(e.amount))}</strong>
                  {e.correctedBy === null && e.date === today && (
                    <button type="button" onClick={() => handleSameDayVoid(e.id)}>
                      आजची चूक रद्द करा
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      <div className="card stack">
        <h3>भारतीय बँक / UPI स्टेटमेंट ताळमेळ (Read-Only Reconciliation)</h3>
        <p className="muted">
          SBI, HDFC, ICICI, Axis, Kotak, PhonePe/GPay किंवा 4-column CSV अपलोड/पेस्ट करा. १२-अंकी UTR आपोआप शोधून डुप्लिकेट तपासले जातील.
        </p>
        <div className="actions">
          <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} />
          <button type="button" className="primary" onClick={() => runBankReconcile(csvText)} disabled={!csvText.trim()}>
            ताळमेळ तपासा
          </button>
        </div>
        <textarea
          rows={4}
          placeholder="Date,Narration,Ref No,Debit,Credit&#10;06/12/2026,UPI/CR/434123456789/KIRAN,,0,1500.00"
          value={csvText}
          onChange={e => setCsvText(e.target.value)}
        />
        {reconErr && <p className="error">{reconErr}</p>}
        {recon && (
          <div className="stack">
            <div className="metrics">
              <article className="metric"><small>जुळलेल्या नोंदी (Matched)</small><strong>{recon.matched.length}</strong></article>
              <article className="metric"><small>फक्त बँक स्टेटमेंटमध्ये</small><strong>{recon.statementOnly.length}</strong></article>
              <article className="metric"><small>फक्त अ‍ॅप जर्नलमध्ये</small><strong>{recon.ledgerOnly.length}</strong></article>
              <article className="metric"><small>डुप्लिकेट UTR / संदिग्ध</small><strong>{recon.duplicateUtrs.length + recon.ambiguous.length}</strong></article>
            </div>
            {recon.duplicateUtrs.length > 0 && (
              <p className="error">चेतावणी: {recon.duplicateUtrs.length} डुप्लिकेट UTR नोंदी स्टेटमेंटमध्ये आढळल्या.</p>
            )}
            {recon.statementOnly.slice(0, 10).map(s => (
              <div key={s.reference} className="row-item row-main">
                <span><b>[फक्त बँक]</b> {s.date} · {s.reference} · {s.narration}</span>
                <strong>{s.direction === 'in' ? '+' : '-'}{mask(formatPaise(s.amount))}</strong>
              </div>
            ))}
            {recon.ledgerOnly.slice(0, 10).map(l => (
              <div key={l.id} className="row-item row-main">
                <span><b>[फक्त अ‍ॅप]</b> {l.date} · Tx: {l.id}</span>
                <strong>{l.direction === 'in' ? '+' : '-'}{mask(formatPaise(l.amount))}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
