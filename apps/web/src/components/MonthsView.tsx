import {useMemo, useState} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import {matchesSmartQuery, newStableId, todayIstIso, type BusinessEvent, type BusinessLedger, type MonthNotesRow} from '@vyaj/domain';
import {monthActivityXlsx} from '@vyaj/reports';
import {downloadBytes} from '../utils/download.js';

interface MonthsViewProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
}

type BucketFilter = 'all' | MonthNotesRow['bucket'];

const BUCKET_LABELS: readonly Readonly<{id: BucketFilter; label: string}>[] = [
  {id: 'all', label: 'सर्व नोंदी'},
  {id: 'newAccounts', label: '१. नवीन खाती'},
  {id: 'principalAndCompound', label: '२. मुद्दल व चक्रवाढ'},
  {id: 'interestAndPayments', label: '३. व्याज व वसुली'},
  {id: 'udhaari', label: '४. उधारी'},
  {id: 'cashbook', label: 'कॅशबुक'}
];

export function MonthsView({ledger, month, mask, onCommit}: MonthsViewProps) {
  const [bucket, setBucket] = useState<BucketFilter>('all');
  const [query, setQuery] = useState('');

  const view = useMemo(() => ledger.monthNotesView(month), [ledger, month]);

  const filteredRows = useMemo(
    () =>
      view.rows
        .filter(r => bucket === 'all' || r.bucket === bucket)
        .filter(r => matchesSmartQuery(query, [r.customerName, r.kindLabel, r.note, r.accountId ?? ''])),
    [view, bucket, query]
  );

  function handleExportXlsx() {
    downloadBytes(
      monthActivityXlsx(view),
      `vyaj-month-${month}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>
              महिनावार नोंदी ({month}){' '}
              <span className="pill">{view.locked ? '🔒 LOCKED' : '🔓 OPEN'}</span>
            </h2>
            <div className="muted">प्रत्येक व्यवहार फक्त एकाच गटात मोजला जातो (No Double Counting).</div>
          </div>
          <div className="actions">
            <button type="button" onClick={handleExportXlsx}>Excel (.xlsx)</button>
            {!view.locked && (
              <button
                type="button"
                className="primary"
                onClick={() => onCommit([{kind: 'period.lock', id: newStableId('mlk'), date: todayIstIso(), throughMonth: month}], `${month} महिना सुरक्षित लॉक केला.`)}
              >
                🔒 {month} लॉक करा
              </button>
            )}
          </div>
        </div>

        <div className="metrics">
          <article className="metric"><small>एकूण आवक (In)</small><strong>{mask(formatPaise(view.totalIncoming))}</strong></article>
          <article className="metric"><small>एकूण जावक (Out)</small><strong>{mask(formatPaise(view.totalOutgoing))}</strong></article>
          <article className="metric"><small>निव्वळ रोख/बँक</small><strong>{mask(formatPaise(view.netLiquid))}</strong></article>
          <article className="metric"><small>Non-cash नोंदी</small><strong>{mask(formatPaise(view.totalNoncash))}</strong></article>
        </div>

        <div className="actions" style={{marginTop: 12}}>
          {BUCKET_LABELS.map(b => {
            const count = b.id === 'all' ? view.rows.length : view.counts[b.id];
            return (
              <button key={b.id} type="button" aria-pressed={bucket === b.id} onClick={() => setBucket(b.id)}>
                {b.label} ({count})
              </button>
            );
          })}
        </div>

        <label style={{marginTop: 10}}>
          नोंदी शोधा (मराठी / Roman / टीप)
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="उदा. किरण, चक्रवाढ, उधारी..." />
        </label>
      </div>

      <div className="card">
        <h3>निवडलेल्या नोंदी ({filteredRows.length})</h3>
        {filteredRows.length === 0 ? (
          <p className="muted">या फिल्टरमध्ये नोंदी नाहीत.</p>
        ) : (
          filteredRows.map(r => (
            <div key={r.id} className="row-item row-main">
              <div>
                <strong>{r.date}</strong> · {r.customerName} <span className="pill">{r.kindLabel}</span>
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
