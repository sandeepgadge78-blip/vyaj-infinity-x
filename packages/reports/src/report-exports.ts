import {formatPaise} from '@vyaj/financial-core';
import type {AnnualReportView, CashbookSummaryView, MasterMonthlyReport, MonthNotesView} from '@vyaj/domain';
import {buildSafeCsv, buildWorkbookBytes} from './xlsx-writer.js';

export const MASTER_13_COLUMNS: readonly string[] = Object.freeze([
  'ग्राहक नाव',
  'मोबाईल',
  'जामीनदार',
  'मूळ मुद्दल (₹)',
  'सध्याचे मुद्दल (₹)',
  'व्याज दर',
  'भरलेले व्याज (₹)',
  'मागील बाकी (₹)',
  'एकूण बाकी (₹)',
  'वायदा',
  'ॲडव्हान्स वॉलेट (₹)',
  'उधारी बाकी (₹)',
  'कॅशबुक निव्वळ (₹)'
]);

const EXACT_NOTE = 'सर्व रकमा अचूक BigInt पैशांतून text स्वरूपात जतन केल्या आहेत (zero float rounding, no formulas).';

function masterTableRows(report: MasterMonthlyReport): string[][] {
  const body = report.rows.map(r => [
    r.customerName,
    r.mobile,
    r.guarantor,
    formatPaise(r.originalPrincipal),
    formatPaise(r.currentPrincipal),
    r.rateDisplay,
    formatPaise(r.interestPaidInMonth),
    formatPaise(r.pastDue),
    formatPaise(r.totalDue),
    r.promiseDisplay,
    formatPaise(r.wallet),
    formatPaise(r.udhaariOutstanding),
    formatPaise(r.cashbookNet)
  ]);

  const t = report.totals;
  const grandTotal = [
    'एकूण बेरीज (Grand Total)',
    '',
    '',
    formatPaise(t.originalPrincipal),
    formatPaise(t.currentPrincipal),
    '',
    formatPaise(t.interestPaidInMonth),
    formatPaise(t.pastDue),
    formatPaise(t.totalDue),
    '',
    formatPaise(t.wallet),
    formatPaise(t.udhaariOutstanding),
    formatPaise(t.scopedCashbookNet)
  ];
  const unlinked = ['खातेबाह्य कॅशबुक निव्वळ', ...Array<string>(11).fill(''), formatPaise(t.unallocatedCashbookNet)];
  const journalNet = ['एकूण रोख+बँक जर्नल निव्वळ', ...Array<string>(11).fill(''), formatPaise(t.journalLiquidNet)];

  return [[...MASTER_13_COLUMNS], ...body, grandTotal, unlinked, journalNet];
}

export function masterReportCsv(report: MasterMonthlyReport): string {
  return buildSafeCsv(masterTableRows(report));
}

export function masterReportXlsx(report: MasterMonthlyReport): Uint8Array {
  return buildWorkbookBytes([
    {name: 'Master Monthly', rows: masterTableRows(report)},
    {
      name: 'Report Info',
      rows: [
        ['व्यवसाय', report.businessName],
        ['महिना', report.month],
        ['Cutoff तारीख', report.asOfDate],
        ['Trial Balance', report.trialBalanced ? 'BALANCED' : 'MISMATCH'],
        ['टीप', EXACT_NOTE]
      ]
    }
  ]);
}

export function cashbookXlsx(summary: CashbookSummaryView): Uint8Array {
  const entryRows = summary.entries.map(e => [
    e.date,
    e.id,
    e.classification,
    e.category,
    e.medium,
    formatPaise(e.amount),
    e.correctedBy ? `VOID (${e.correctedBy})` : 'ACTIVE',
    e.note
  ]);
  return buildWorkbookBytes([
    {
      name: 'Cashbook Summary',
      rows: [
        ['तपशील', 'रक्कम (₹)'],
        ['कालावधी', `${summary.from} ते ${summary.to}`],
        ['रोख आरंभी शिल्लक (Cash Opening)', formatPaise(summary.cashOpening)],
        ['रोख आवक / जावक', `+${formatPaise(summary.cashIn)} / -${formatPaise(summary.cashOut)}`],
        ['रोख अखेरची शिल्लक (Cash Closing)', formatPaise(summary.cashClosing)],
        ['बँक आरंभी शिल्लक (Bank Opening)', formatPaise(summary.bankOpening)],
        ['बँक आवक / जावक', `+${formatPaise(summary.bankIn)} / -${formatPaise(summary.bankOut)}`],
        ['बँक अखेरची शिल्लक (Bank Closing)', formatPaise(summary.bankClosing)],
        ['एकूण खर्च (Expense)', formatPaise(summary.totalExpense)],
        ['इतर उत्पन्न (Other Income)', formatPaise(summary.totalOtherIncome)],
        ['भांडवल निव्वळ (Capital Net)', formatPaise(summary.capitalNet)],
        ['Trial Balance', summary.trialBalanced ? 'BALANCED' : 'MISMATCH'],
        ['टीप', EXACT_NOTE]
      ]
    },
    {
      name: 'Cashbook Entries',
      rows: [['तारीख', 'ID', 'प्रकार', 'वर्गवारी', 'माध्यम', 'रक्कम (₹)', 'स्थिती', 'टीप'], ...entryRows]
    }
  ]);
}

export function monthActivityXlsx(view: MonthNotesView): Uint8Array {
  return buildWorkbookBytes([
    {
      name: `Month ${view.month}`,
      rows: [
        ['तारीख', 'गट', 'ग्राहक / वर्ग', 'प्रकार', 'माध्यम', 'आवक (₹)', 'जावक (₹)', 'Non-cash (₹)', 'टीप'],
        ...view.rows.map(r => [
          r.date,
          r.bucket,
          r.customerName,
          r.kindLabel,
          r.medium,
          formatPaise(r.incoming),
          formatPaise(r.outgoing),
          formatPaise(r.noncash),
          r.note
        ]),
        ['एकूण', '', '', '', '', formatPaise(view.totalIncoming), formatPaise(view.totalOutgoing), formatPaise(view.totalNoncash), `Net: ${formatPaise(view.netLiquid)}`]
      ]
    }
  ]);
}

export function annualReportXlsx(report: AnnualReportView): Uint8Array {
  return buildWorkbookBytes([
    {
      name: `Annual ${report.year}`,
      rows: [
        ['महिना', 'व्याज आकारणी (₹)', 'व्याज वसुली (₹)', 'इतर उत्पन्न (₹)', 'खर्च (₹)', 'एकूण आवक (₹)', 'एकूण जावक (₹)', 'निव्वळ रोख/बँक (₹)'],
        ...report.rows.map(r => [
          r.month,
          formatPaise(r.interestAssessed),
          formatPaise(r.interestCollected),
          formatPaise(r.otherIncome),
          formatPaise(r.expense),
          formatPaise(r.liquidIn),
          formatPaise(r.liquidOut),
          formatPaise(r.netLiquid)
        ]),
        [
          'एकूण वर्ष',
          formatPaise(report.totals.interestAssessed),
          formatPaise(report.totals.interestCollected),
          formatPaise(report.totals.otherIncome),
          formatPaise(report.totals.expense),
          formatPaise(report.totals.liquidIn),
          formatPaise(report.totals.liquidOut),
          formatPaise(report.totals.netLiquid)
        ]
      ]
    }
  ]);
}
