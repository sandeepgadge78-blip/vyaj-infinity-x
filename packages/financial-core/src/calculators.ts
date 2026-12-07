import {calendarDay, daysInMonth, money, roundHalfUp, simpleInterest} from './core.js';
import type {MonthView} from './terms.js';

export type LateFeeResult = Readonly<{dueDate: string | null; daysLate: number; fee: bigint}>;

export function lateFee(
  ym: string,
  dueDay: number,
  asOf: string,
  feePerDay: bigint,
  paid: boolean,
  closed: boolean
): LateFeeResult {
  const dim = daysInMonth(ym);
  const now = calendarDay(asOf);
  if (!Number.isInteger(dueDay) || dueDay < 0 || dueDay > 31 || money(feePerDay) < 0n) {
    throw new RangeError('FEE_INPUT');
  }
  if (dueDay === 0) return Object.freeze({dueDate: null, daysLate: 0, fee: 0n});
  const clamped = Math.min(dim, dueDay);
  const dueDate = `${ym}-${String(clamped).padStart(2, '0')}`;
  const daysLate = paid || closed || feePerDay === 0n ? 0 : Math.max(0, now - calendarDay(dueDate));
  return Object.freeze({dueDate, daysLate, fee: money(feePerDay * BigInt(daysLate))});
}

export type EmiRow = Readonly<{month: number; payment: bigint; principal: bigint; interest: bigint; balance: bigint}>;
export type EmiSchedule = Readonly<{nominal: bigint; totalInterest: bigint; totalPayable: bigint; schedule: readonly EmiRow[]}>;

export function emi(principal: bigint, rate: bigint, months: number, method: 'flat' | 'reducing'): EmiSchedule {
  if (money(principal) <= 0n || !Number.isInteger(months) || months < 1 || months > 360 || (method !== 'flat' && method !== 'reducing')) {
    throw new RangeError('EMI_INPUT');
  }
  simpleInterest(0n, rate, 'monthly', 0);
  const n = BigInt(months);
  const den = 1000000n;
  const rows: EmiRow[] = [];
  let balance = principal;
  let totalInterest = 0n;
  let totalPayable = 0n;
  let nominal = 0n;

  const pushRow = (month: number, p: bigint, i: bigint) => {
    if (p < 0n || i < 0n || p > balance) throw new Error('EMI_INVARIANT');
    balance -= p;
    const payment = money(p + i);
    totalInterest = money(totalInterest + i);
    totalPayable = money(totalPayable + payment);
    rows.push(Object.freeze({month, payment, principal: p, interest: i, balance}));
  };

  if (method === 'flat' || rate === 0n) {
    const interest = simpleInterest(principal, rate, 'monthly', months);
    const total = money(principal + interest);
    nominal = roundHalfUp(total, n);
    let paid = 0n;
    let pPaid = 0n;
    for (let month = 1; month <= months; month++) {
      const cum = roundHalfUp(total * BigInt(month), n);
      const p = roundHalfUp(cum * principal, total);
      pushRow(month, p - pPaid, cum - paid - (p - pPaid));
      paid = cum;
      pPaid = p;
    }
  } else {
    const a = (den + rate) ** n;
    const b = den ** n;
    nominal = money(roundHalfUp(principal * rate * a, den * (a - b)));
    for (let month = 1; month <= months && balance > 0n; month++) {
      const i = simpleInterest(balance, rate, 'monthly', 1);
      const scheduled = nominal - i;
      if (scheduled < 0n) throw new Error('NEGATIVE_AMORTIZATION');
      pushRow(month, month === months || scheduled >= balance ? balance : scheduled, i);
    }
  }

  if (balance !== 0n || totalPayable !== principal + totalInterest) throw new Error('EMI_INVARIANT');
  return Object.freeze({nominal, totalInterest, totalPayable, schedule: Object.freeze(rows)});
}

export type SettlementQuoteInput = Readonly<{
  month: MonthView;
  startDate: string;
  asOf: string;
  paidCurrent: bigint;
  pastDue: bigint;
  lateFee: bigint;
  wallet: bigint;
  waiver?: bigint;
  proration: 'assessed-month' | 'rate-days';
}>;

export function settlementQuote(input: SettlementQuoteInput) {
  const {month: m, startDate, asOf, proration} = input;
  const start = calendarDay(startDate);
  const end = calendarDay(asOf);
  if (end < start) throw new RangeError('DATE_ORDER');
  if (startDate.slice(0, 7) !== m.month || asOf.slice(0, 7) !== m.month) throw new RangeError('MONTH_MISMATCH');

  const elapsedDays = end - start + 1;
  const paid = money(input.paidCurrent);
  const past = money(input.pastDue);
  const fee = money(input.lateFee);
  const wallet = money(input.wallet);
  const waiver = money(input.waiver ?? 0n);
  if (paid < 0n || past < 0n || fee < 0n || wallet < 0n || waiver < 0n) throw new RangeError('NEGATIVE');

  const proRataInterest = proration === 'assessed-month'
    ? money(roundHalfUp(m.interest * BigInt(elapsedDays), BigInt(m.days)))
    : simpleInterest(m.base, m.terms.rate, m.terms.period, elapsedDays);

  const build = (interest: bigint) => {
    const pending = interest > paid ? interest - paid : 0n;
    const excessPaid = paid > interest ? paid - interest : 0n;
    const grossBeforeWaiver = money(m.principal + past + fee + pending);
    const appliedWaiver = waiver > grossBeforeWaiver ? grossBeforeWaiver : waiver;
    const gross = money(grossBeforeWaiver - appliedWaiver);
    const walletApplied = wallet < gross ? wallet : gross;
    return Object.freeze({
      interest,
      pendingInterest: pending,
      excessPaid,
      waiver: appliedWaiver,
      gross,
      walletApplied,
      payable: money(gross - walletApplied),
      walletRemaining: money(wallet - walletApplied)
    });
  };

  return Object.freeze({
    month: m.month,
    elapsedDays,
    monthDays: m.days,
    fullMonth: build(m.interest),
    proRata: build(proRataInterest)
  });
}
