import {describe, expect, it} from 'vitest';
import {
  DEFAULT_ALLOCATION_ORDER,
  emi,
  formatPaise,
  Journal,
  lateFee,
  LoanCollectionAccount,
  ManualAccountingBook,
  parseRate,
  parseRupees,
  PrincipalTimeline,
  settlementQuote,
  simpleInterest,
  UdhaariLedger
} from '@vyaj/financial-core';

describe('Financial Core (Exact BigInt Paise)', () => {
  it('computes exact rupee parsing, Indian formatting, and simple interest without floats', () => {
    const p = parseRupees('65000');
    const r = parseRate('10');
    expect(p).toBe(6500000n);
    expect(simpleInterest(p, r, 'monthly', 1)).toBe(650000n);
    expect(formatPaise(123456789n)).toBe('12,34,567.89');
  });

  it('preserves original principal and historical locked months on PrincipalTimeline', () => {
    const tl = new PrincipalTimeline(parseRupees('65000'), '2026-01', {
      rate: parseRate('10'),
      period: 'monthly',
      method: 'reducing',
      flatBase: null,
      fixedMonthly: null
    });
    tl.lockThrough('2026-02', 0n);
    tl.append({id: 'red1', month: '2026-03', kind: 'reduce', amount: parseRupees('20000')}, 1n);

    expect(tl.original).toBe(6500000n);
    expect(tl.view('2026-02').interest).toBe(650000n);
    expect(tl.view('2026-03').principal).toBe(4500000n);
    expect(tl.view('2026-03').interest).toBe(450000n);
    expect(() => tl.append({id: 'bad', month: '2026-02', kind: 'add', amount: 100n}, tl.revision)).toThrow('MONTH_LOCKED');
  });

  it('enforces Journal double-entry balance and idempotency over 1000 transactions', () => {
    const j = new Journal();
    for (let i = 1; i <= 1000; i++) {
      const res = j.append(
        {id: `tx_${i}`, date: '2026-12-01', postings: [{account: 'cash', debit: 100n, credit: 0n}, {account: 'capital', debit: 0n, credit: 100n}]},
        j.revision
      );
      expect(res).toBe('posted');
    }
    expect(j.balance('cash')).toBe(100000n);
    expect(j.append(
      {id: 'tx_1', date: '2026-12-01', postings: [{account: 'cash', debit: 100n, credit: 0n}, {account: 'capital', debit: 0n, credit: 100n}]},
      j.revision
    )).toBe('duplicate');
  });

  it('handles LoanCollectionAccount allocation, non-cash wallet apply, and opt-in compound', () => {
    const acc = new LoanCollectionAccount('L1', true);
    acc.disburse('d1', '2026-01-01', parseRupees('10000'), 'cash', 0n);
    acc.assessMonth('a1', '2026-01-01', '2026-01', parseRupees('1000'), 1n);
    const cap = acc.compoundPriorDues('c1', '2026-02-01', '2026-02', 2n);
    expect(cap).toBe(100000n);
    expect(acc.principal).toBe(1100000n);
    acc.assessMonth('a2', '2026-02-01', '2026-02', parseRupees('1100'), 3n);
    const split = acc.collectPayment('p1', '2026-02-05', parseRupees('1500'), 'upi', ['currentInterest', 'advanceWallet'], 4n);
    expect(split.currentInterest).toBe(110000n);
    expect(split.advanceWallet).toBe(40000n);
    expect(acc.wallet).toBe(40000n);
    acc.assessMonth('a3', '2026-03-01', '2026-03', parseRupees('1100'), 5n);
    acc.applyWalletToInterest('w1', '2026-03-02', 40000n, 6n);
    expect(acc.wallet).toBe(0n);
    expect(acc.totalInterestDue).toBe(70000n);
    // Cash/bank never double-counted on wallet apply
    expect(acc.balance('bank')).toBe(150000n);
    expect(DEFAULT_ALLOCATION_ORDER.length).toBe(5);
  });

  it('supports Udhaari topup after payoff and partial/full non-cash conversion', () => {
    const u = new UdhaariLedger();
    u.post({id: 'u1', account: 'U1', date: '2026-01-01', kind: 'open', amount: parseRupees('5000'), medium: 'cash'}, 0n);
    u.post({id: 'u2', account: 'U1', date: '2026-01-10', kind: 'repay', amount: parseRupees('5000'), medium: 'upi'}, 1n);
    expect(u.view('U1')?.status).toBe('paid');
    u.post({id: 'u3', account: 'U1', date: '2026-01-15', kind: 'topup', amount: parseRupees('4000'), medium: 'cash'}, 2n);
    expect(u.view('U1')?.original).toBe(500000n);
    u.post({id: 'u4', account: 'U1', date: '2026-01-20', kind: 'convert', amount: parseRupees('1500'), destination: 'LN1', partial: true}, 3n);
    expect(u.view('U1')?.outstanding).toBe(250000n);
    expect(u.convertedBalance('LN1')).toBe(150000n);
  });

  it('calculates exact LateFee, Flat/Reducing EMI, Pro-Rata Settlement, and Trial Balance', () => {
    const fee = lateFee('2026-02', 31, '2026-03-05', 5000n, false, false);
    expect(fee.dueDate).toBe('2026-02-28');
    expect(fee.daysLate).toBe(5);
    expect(fee.fee).toBe(25000n);

    const flat = emi(parseRupees('12000'), parseRate('2'), 12, 'flat');
    expect(flat.totalPayable).toBe(parseRupees('14880'));
    const red = emi(parseRupees('100000'), parseRate('1.5'), 12, 'reducing');
    expect(red.schedule.at(-1)?.balance).toBe(0n);

    const tl = new PrincipalTimeline(parseRupees('100000'), '2026-04', {
      rate: parseRate('3'),
      period: 'monthly',
      method: 'reducing',
      flatBase: null,
      fixedMonthly: null
    });
    const q = settlementQuote({
      month: tl.view('2026-04'),
      startDate: '2026-04-01',
      asOf: '2026-04-15',
      paidCurrent: 0n,
      pastDue: 0n,
      lateFee: 0n,
      wallet: parseRupees('500'),
      proration: 'assessed-month'
    });
    expect(q.proRata.interest).toBe(parseRupees('1500'));
    expect(q.proRata.payable).toBe(parseRupees('101000'));

    const book = new ManualAccountingBook([
      {id: 'cash', kind: 'asset', liquid: true},
      {id: 'capital', kind: 'equity', liquid: false}
    ]);
    book.post({id: 'm1', date: '2026-01-01', postings: [{account: 'cash', debit: 50000n, credit: 0n}, {account: 'capital', debit: 0n, credit: 50000n}]}, 0n);
    const rep = book.report('2026-01-01', '2026-12-31');
    expect(rep.trialDebit).toBe(rep.trialCredit);
    expect(rep.netLiquid).toBe(50000n);
  });
});
