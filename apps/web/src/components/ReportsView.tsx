import {useEffect, useMemo, useState} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';
import {
  annualReportXlsx,
  MASTER_13_COLUMNS,
  masterReportCsv,
  masterReportXlsx
} from '@vyaj/reports';
import {downloadBytes, downloadText} from '../utils/download.js';

interface ReportsViewProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
}

export function ReportsView({ledger, month, mask}: ReportsViewProps) {
  const [tab, setTab] = useState<'master' | 'annual'>('master');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [year, setYear] = useState(month.slice(0, 4));

  useEffect(() => {
    setYear(month.slice(0, 4));
  }, [month]);

  const master = useMemo(() => ledger.masterMonthlyReport(month), [ledger, month]);
  const annual = useMemo(() => {
    try {
      return ledger.annualSummary(year);
    } catch {
      return null;
    }
  }, [ledger, year]);

  function handlePrintA4(mode: 'portrait' | 'landscape') {
    setOrientation(mode);
    document.body.classList.remove('print-portrait', 'print-landscape');
    document.body.classList.add(mode === 'portrait' ? 'print-portrait' : 'print-landscape');
    window.setTimeout(() => window.print(), 60);
  }

  return (
    <section className="stack">
      <div className="card no-print">
        <div className="topbar">
          <h2>मास्टर रिपोर्ट्स — A4 PDF व अचूक Excel (.xlsx)</h2>
          <div className="actions">
            <button type="button" aria-pressed={tab === 'master'} onClick={() => setTab('master')}>
              १३-कॉलम मास्टर मासिक रिपोर्ट
            </button>
            <button type="button" aria-pressed={tab === 'annual'} onClick={() => setTab('annual')}>
              वार्षिक १२-महिने अहवाल
            </button>
          </div>
        </div>

        {tab === 'master' ? (
          <div className="actions">
            <button type="button" className="primary" onClick={() => handlePrintA4('portrait')}>
              🖨️ A4 Portrait प्रिंट / PDF
            </button>
            <button type="button" onClick={() => handlePrintA4('landscape')}>
              🖨️ A4 Landscape प्रिंट / PDF
            </button>
            <button
              type="button"
              onClick={() =>
                downloadBytes(
                  masterReportXlsx(master),
                  `vyaj-master-${month}.xlsx`,
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                )
              }
            >
              📊 Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => downloadText(masterReportCsv(master), `vyaj-master-${month}.csv`, 'text/csv;charset=utf-8')}
            >
              📄 Safe CSV
            </button>
          </div>
        ) : (
          <div className="actions">
            <input
              style={{width: 110}}
              value={year}
              maxLength={4}
              onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
              aria-label="वर्ष"
            />
            {annual && (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  downloadBytes(
                    annualReportXlsx(annual),
                    `vyaj-annual-${year}.xlsx`,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                  )
                }
              >
                📊 वार्षिक Excel (.xlsx)
              </button>
            )}
          </div>
        )}
      </div>

      {tab === 'master' && (
        <div className={`card print-sheet ${orientation}`}>
          <div className="topbar">
            <div>
              <h3 style={{margin: 0}}>{master.businessName} — मास्टर मासिक अहवाल ({master.month})</h3>
              <div className="muted">
                Cutoff: {master.asOfDate} · Trial Balance: {master.trialBalanced ? '✅ BALANCED' : '⚠️ CHECK'} · एकूण खाती: {master.rows.length}
              </div>
            </div>
          </div>

          <div className="table-scroll">
            <table className="report-table">
              <thead>
                <tr>
                  {MASTER_13_COLUMNS.map(col => <th key={col}>{col}</th>)}
                </tr>
              </thead>
              <tbody>
                {master.rows.length === 0 ? (
                  <tr><td colSpan={13} className="muted">या महिन्यापर्यंत कोणतीही खाती नाहीत.</td></tr>
                ) : (
                  master.rows.map(r => (
                    <tr key={`${r.accountType}_${r.accountId}`}>
                      <td>{r.customerName}</td>
                      <td>{r.mobile}</td>
                      <td>{r.guarantor}</td>
                      <td>{mask(formatPaise(r.originalPrincipal))}</td>
                      <td>{mask(formatPaise(r.currentPrincipal))}</td>
                      <td>{r.rateDisplay}</td>
                      <td>{mask(formatPaise(r.interestPaidInMonth))}</td>
                      <td>{mask(formatPaise(r.pastDue))}</td>
                      <td>{mask(formatPaise(r.totalDue))}</td>
                      <td>{r.promiseDisplay}</td>
                      <td>{mask(formatPaise(r.wallet))}</td>
                      <td>{mask(formatPaise(r.udhaariOutstanding))}</td>
                      <td>{mask(formatPaise(r.cashbookNet))}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>एकूण बेरीज (Grand Total)</td>
                  <td>{mask(formatPaise(master.totals.originalPrincipal))}</td>
                  <td>{mask(formatPaise(master.totals.currentPrincipal))}</td>
                  <td>-</td>
                  <td>{mask(formatPaise(master.totals.interestPaidInMonth))}</td>
                  <td>{mask(formatPaise(master.totals.pastDue))}</td>
                  <td>{mask(formatPaise(master.totals.totalDue))}</td>
                  <td>-</td>
                  <td>{mask(formatPaise(master.totals.wallet))}</td>
                  <td>{mask(formatPaise(master.totals.udhaariOutstanding))}</td>
                  <td>{mask(formatPaise(master.totals.scopedCashbookNet))}</td>
                </tr>
                <tr>
                  <td colSpan={12}>खातेबाह्य कॅशबुक निव्वळ (Unallocated Cashbook)</td>
                  <td>{mask(formatPaise(master.totals.unallocatedCashbookNet))}</td>
                </tr>
                <tr>
                  <td colSpan={12}>एकूण रोख + बँक जर्नल निव्वळ (Journal Net Liquid)</td>
                  <td>{mask(formatPaise(master.totals.journalLiquidNet))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {tab === 'annual' && annual && (
        <div className="card print-sheet">
          <h3>वार्षिक हिशोब सारांश ({annual.year})</h3>
          <div className="table-scroll">
            <table className="report-table">
              <thead>
                <tr>
                  <th>महिना</th>
                  <th>व्याज आकारणी</th>
                  <th>व्याज वसुली</th>
                  <th>इतर उत्पन्न</th>
                  <th>खर्च</th>
                  <th>एकूण आवक</th>
                  <th>एकूण जावक</th>
                  <th>निव्वळ रोख/बँक</th>
                </tr>
              </thead>
              <tbody>
                {annual.rows.map(r => (
                  <tr key={r.month}>
                    <td>{r.month}</td>
                    <td>{mask(formatPaise(r.interestAssessed))}</td>
                    <td>{mask(formatPaise(r.interestCollected))}</td>
                    <td>{mask(formatPaise(r.otherIncome))}</td>
                    <td>{mask(formatPaise(r.expense))}</td>
                    <td>{mask(formatPaise(r.liquidIn))}</td>
                    <td>{mask(formatPaise(r.liquidOut))}</td>
                    <td>{mask(formatPaise(r.netLiquid))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>एकूण ({annual.year})</td>
                  <td>{mask(formatPaise(annual.totals.interestAssessed))}</td>
                  <td>{mask(formatPaise(annual.totals.interestCollected))}</td>
                  <td>{mask(formatPaise(annual.totals.otherIncome))}</td>
                  <td>{mask(formatPaise(annual.totals.expense))}</td>
                  <td>{mask(formatPaise(annual.totals.liquidIn))}</td>
                  <td>{mask(formatPaise(annual.totals.liquidOut))}</td>
                  <td>{mask(formatPaise(annual.totals.netLiquid))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
