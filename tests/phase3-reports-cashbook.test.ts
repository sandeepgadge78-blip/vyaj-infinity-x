import {describe, expect, it} from 'vitest';
import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {BusinessLedger} from '@vyaj/domain';
import {
  annualReportXlsx,
  cashbookXlsx,
  extractUtr,
  masterReportCsv,
  masterReportXlsx,
  monthActivityXlsx,
  parseIndianBankStatement,
  parseIndianDate,
  parseRupeesFlex,
  reconcileBankStatement,
  sanitizeCsvCell
} from '@vyaj/reports';

describe('Phase 3: Cashbook, Month Notes, 13-Col Master Report, Bank CSV & Zero-Dep XLSX', () => {
  it('posts expense, income, capital, neutral Cash<->Bank transfer, and same-day compensating void', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {kind: 'cashbook.entry', id: 'cb1', date: '2026-12-05', classification: 'opening_balance', medium: 'cash', amount: parseRupees('50000'), category: 'आरंभी शिल्लक', note: ''},
        {kind: 'cashbook.entry', id: 'cb2', date: '2026-12-05', classification: 'expense', medium: 'cash', amount: parseRupees('1200'), category: 'ऑफिस खर्च', note: 'वीज बिल'},
        {kind: 'cashbook.entry', id: 'cb3', date: '2026-12-05', classification: 'transfer_cash_to_bank', medium: 'cash', amount: parseRupees('10000'), category: 'बँक जमा', note: 'SBI जमा'},
        {kind: 'cashbook.entry', id: 'cb4', date: '2026-12-05', classification: 'expense', medium: 'bank', amount: parseRupees('500'), category: 'चूक', note: 'चुकून नोंद'}
      ],
      0
    );

    // Same-day void reverses cb4 atomically
    b.commit(
      [{kind: 'cashbook.void', id: 'cb4_void', date: '2026-12-05', targetId: 'cb4', reason: 'entry-error-no-funds-moved'}],
      b.revision
    );

    // Cross-day void must be rejected
    expect(() =>
      b.commit([{kind: 'cashbook.void', id: 'bad_void', date: '2026-12-06', targetId: 'cb2', reason: 'entry-error-no-funds-moved'}], b.revision)
    ).toThrow('SAME_DAY_VOID_ONLY');

    const cb = b.cashbookSummary('2026-12-01', '2026-12-31');
    expect(cb.trialBalanced).toBe(true);
    expect(cb.cashClosing).toBe(parseRupees('38800'));
    expect(cb.bankClosing).toBe(parseRupees('10000'));
    expect(cb.totalExpense).toBe(parseRupees('1200'));
    expect(cb.totalOtherIncome).toBe(0n);
    expect(cb.transferVolume).toBe(parseRupees('10000'));
    expect(b.reconcile().ok).toBe(true);
  });

  it('builds 4-tab Month Notes, 13-col Master Report with exact cutoff, Annual summary, and valid XLSX/CSV', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-11-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: '=किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: 'BMC', retirementDate: '', note: '', guarantorText: 'राजेश', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-11-01',
          accountId: 'LN1',
          customerId: 'c1',
          label: 'मुख्य कर्ज',
          principal: parseRupees('20000'),
          terms: {rate: parseRate('5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'cash',
          compoundEnabled: false
        },
        {kind: 'loan.assess', id: 'a1', date: '2026-11-01', accountId: 'LN1', month: '2026-11'},
        {kind: 'loan.payment', id: 'pay1', date: '2026-11-10', accountId: 'LN1', amount: parseRupees('1000'), medium: 'upi', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'UPI'},
        {kind: 'udhaari.open', id: 'u1', date: '2026-11-15', accountId: 'UD1', customerId: 'c1', label: 'उधारी', amount: parseRupees('3000'), medium: 'cash', note: ''},
        // Future December event must NOT leak into November Master Report
        {kind: 'loan.assess', id: 'a2', date: '2026-12-01', accountId: 'LN1', month: '2026-12'}
      ],
      0
    );

    const monthView = b.monthNotesView('2026-11');
    expect(monthView.counts.newAccounts).toBe(1);
    expect(monthView.counts.interestAndPayments).toBe(2);
    expect(monthView.counts.udhaari).toBe(1);

    const masterNov = b.masterMonthlyReport('2026-11');
    expect(masterNov.trialBalanced).toBe(true);
    expect(masterNov.rows.length).toBe(2);
    expect(masterNov.totals.currentPrincipal).toBe(parseRupees('20000'));
    expect(masterNov.totals.interestPaidInMonth).toBe(parseRupees('1000'));
    expect(masterNov.totals.totalDue).toBe(0n); // Dec assessment excluded by historical cutoff!
    expect(masterNov.totals.udhaariOutstanding).toBe(parseRupees('3000'));

    // Formula injection protection on '=किरण पाटील'
    expect(sanitizeCsvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    const csv = masterReportCsv(masterNov);
    expect(csv).toContain(`"'=किरण पाटील"`);

    // Valid OOXML ZIP signatures (PK)
    for (const bytes of [
      masterReportXlsx(masterNov),
      cashbookXlsx(b.cashbookSummary('2026-11-01', '2026-11-30')),
      monthActivityXlsx(monthView),
      annualReportXlsx(b.annualSummary('2026'))
    ]) {
      expect(bytes[0]).toBe(0x50);
      expect(bytes[1]).toBe(0x4b);
      expect(bytes[2]).toBe(0x03);
      expect(bytes[3]).toBe(0x04);
    }
  });

  it('parses Indian Bank/UPI CSV statements with BigInt paise, UTR dedup, and reconciles against ledger bank postings', () => {
    expect(parseRupeesFlex('₹ 1,25,000.50 CR')).toBe(12500050n);
    expect(parseIndianDate('06-Dec-2026')).toBe('2026-12-06');
    expect(parseIndianDate('06/12/26')).toBe('2026-12-06');
    expect(extractUtr('UPI/CR/434123456789/KIRAN/OKSBI')).toBe('UTR434123456789');

    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-12-05',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'किरण', mobile: '9999999999', jobType: 'private', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-12-05',
          accountId: 'LN1',
          customerId: 'c1',
          label: 'कर्ज',
          principal: parseRupees('10000'),
          terms: {rate: parseRate('10'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'bank',
          compoundEnabled: false
        },
        {kind: 'loan.assess', id: 'a1', date: '2026-12-05', accountId: 'LN1', month: '2026-12'},
        {kind: 'loan.payment', id: 'pay1', date: '2026-12-06', accountId: 'LN1', amount: parseRupees('1000'), medium: 'upi', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'UPI'}
      ],
      0
    );

    const sbiCsv = [
      'Account Statement - Demo Bank',
      'Txn Date,Narration,Ref No,Debit,Credit',
      '05/12/2026,IMPS/DR/434000111222/LOAN,,"10,000.00",',
      '06-Dec-2026,UPI/CR/434123456789/KIRAN,,,"1,000.00"',
      '06-Dec-2026,UPI/CR/434123456789/KIRAN,,,"1,000.00"' // duplicate UTR!
    ].join('\n');

    const parsed = parseIndianBankStatement(sbiCsv);
    expect(parsed.format).toBe('indian-bank-split-csv');
    expect(parsed.rows.length).toBe(2);
    expect(parsed.duplicateUtrs.length).toBe(1);

    const rec = reconcileBankStatement(b, parsed, '2026-01-01', '2026-12-31');
    expect(rec.matched.length).toBe(2);
    expect(rec.statementOnly.length).toBe(0);
    expect(rec.ledgerOnly.length).toBe(0);
    expect(rec.exactMatch).toBe(false); // flagged because duplicate UTR existed in CSV
  });
});
