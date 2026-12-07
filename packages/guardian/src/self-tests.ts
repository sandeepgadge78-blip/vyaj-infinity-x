// In-App Live Deterministic Financial Self-Test Suite (12 BigInt checks, 0 side effects).

import {
  calendarDay,
  daysInMonth,
  emi,
  Journal,
  lateFee,
  LoanCollectionAccount,
  parseRate,
  parseRupees,
  PrincipalTimeline,
  settlementQuote,
  simpleInterest,
  UdhaariLedger
} from '@vyaj/financial-core';

export interface SelfTestItem {
  readonly name: string;
  readonly ok: boolean;
  readonly actual: string;
  readonly expected: string;
}

export interface SelfTestSuiteResult {
  readonly allPassed: boolean;
  readonly passed: number;
  readonly total: number;
  readonly results: readonly SelfTestItem[];
}

export function runInAppFinancialSelfTests(): SelfTestSuiteResult {
  const results: SelfTestItem[] = [];
  const check = (name: string, actual: unknown, expected: unknown) => {
    results.push(Object.freeze({name, ok: actual === expected, actual: String(actual), expected: String(expected)}));
  };

  // 1. Half-Up Rounding (₹1,050 @ 1.13% = ₹11.87 = 1187 paise)
  check('BigInt Half-Up Rounding (₹1,050 @ 1.13%)', simpleInterest(parseRupees('1050'), parseRate('1.13'), 'monthly', 1), 1187n);
  // 2. Zero Float Drift (0.10 + 0.20 = 30n)
  check('Zero Float Drift (₹0.10 + ₹0.20)', parseRupees('0.10') + parseRupees('0.20'), 30n);
  // 3. Leap & Non-Leap February
  check('Leap Year Feb 2024 = 29 days', daysInMonth('2024-02'), 29);
  check('Non-Leap Year Feb 2026 = 28 days', daysInMonth('2026-02'), 28);
  // 4. Reject invalid calendar date
  let invalidDateRejected = false;
  try { calendarDay('2026-02-30'); } catch { invalidDateRejected = true; }
  check('Reject Invalid Date (2026-02-30)', invalidDateRejected, true);
  // 5. Yearly Actual/365 (₹1,00,000 @ 12% for 73 days = ₹2,400)
  check('Yearly Actual/365 (73 days)', simpleInterest(parseRupees('100000'), parseRate('12'), 'yearly', 73), 240000n);
  // 6. Flat & Reducing EMI zero end balance
  const red = emi(parseRupees('100000'), parseRate('2'), 12, 'reducing');
  const flat = emi(parseRupees('100000'), parseRate('2'), 12, 'flat');
  check('Reducing EMI End Balance = 0n', red.schedule.at(-1)?.balance, 0n);
  check('Flat EMI End Balance = 0n', flat.schedule.at(-1)?.balance, 0n);
  // 7. Historical Lock preserves old month
  const tl = new PrincipalTimeline(parseRupees('50000'), '2026-01', {rate: parseRate('2'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null});
  tl.lockThrough('2026-05', 0n);
  tl.append({id: 'c1', month: '2026-06', kind: 'add', amount: parseRupees('10000')}, 1n);
  check('Historical Lock Preserves May (₹1,000)', tl.view('2026-05').interest, 100000n);
  // 8. Late Fee clamps Feb 31 -> Feb 28
  check('Late Fee Clamps 31 -> Feb 28', lateFee('2026-02', 31, '2026-03-03', 1000n, false, false).daysLate, 3);
  // 9. Pro-Rata Foreclosure Quote
  const q = settlementQuote({
    month: tl.view('2026-06'),
    startDate: '2026-06-01',
    asOf: '2026-06-15',
    paidCurrent: 0n,
    pastDue: 0n,
    lateFee: 0n,
    wallet: 0n,
    proration: 'assessed-month'
  });
  check('Pro-Rata 15/30 Days = ₹600', q.proRata.interest, 60000n);
  // 10. Double-Entry Journal & Advance Wallet Overdraft Guard + Udhaari Non-Cash Convert
  const j = new Journal();
  let unbalancedRejected = false;
  try { j.append({id: 'bad', date: '2026-01-01', postings: [{account: 'cash', debit: 100n, credit: 0n}, {account: 'capital', debit: 0n, credit: 99n}]}, 0n); } catch { unbalancedRejected = true; }
  const acc = new LoanCollectionAccount('T1', true);
  acc.disburse('d1', '2026-01-01', 10000n, 'cash', 0n);
  let walletGuardOk = false;
  try { acc.applyWalletToInterest('w1', '2026-01-02', 500n, 1n); } catch { walletGuardOk = true; }
  const u = new UdhaariLedger();
  u.post({id: 'u1', account: 'U1', date: '2026-01-01', kind: 'open', amount: 5000n, medium: 'cash'}, 0n);
  u.post({id: 'u2', account: 'U1', date: '2026-01-02', kind: 'convert', destination: 'L1', amount: 5000n}, 1n);
  check('Journal + Wallet Guard + Udhaari Convert', unbalancedRejected && walletGuardOk && u.convertedBalance('L1') === 5000n, true);

  const passed = results.filter(r => r.ok).length;
  return Object.freeze({allPassed: passed === results.length, passed, total: results.length, results: Object.freeze(results)});
}
