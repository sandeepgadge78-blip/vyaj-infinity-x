import {assertIdentifier, calendarDay, daysInMonth, Journal, money, type PaymentMedium} from './core.js';

export type AllocationBucket = 'pastDue' | 'currentInterest' | 'lateFee' | 'principal' | 'advanceWallet';
export type AllocationOrder = readonly AllocationBucket[];

export const DEFAULT_ALLOCATION_ORDER: AllocationOrder = Object.freeze([
  'lateFee',
  'pastDue',
  'currentInterest',
  'principal',
  'advanceWallet'
]);

export type PaymentAllocationSplit = Readonly<{
  lateFee: bigint;
  pastDue: bigint;
  currentInterest: bigint;
  principal: bigint;
  advanceWallet: bigint;
}>;

export function allocatePaymentAmount(
  amount: bigint,
  dues: Readonly<{lateFee: bigint; pastDue: bigint; currentInterest: bigint; principal: bigint}>,
  order: AllocationOrder = DEFAULT_ALLOCATION_ORDER
): PaymentAllocationSplit {
  let rem = money(amount);
  if (rem <= 0n) throw new RangeError('AMOUNT');
  const out = {lateFee: 0n, pastDue: 0n, currentInterest: 0n, principal: 0n, advanceWallet: 0n};
  for (const bucket of order) {
    if (rem === 0n) break;
    if (bucket === 'advanceWallet') {
      out.advanceWallet = rem;
      rem = 0n;
      continue;
    }
    const owed = money(dues[bucket]);
    if (owed < 0n) throw new RangeError('NEGATIVE_DUE');
    const take = rem < owed ? rem : owed;
    out[bucket] = take;
    rem -= take;
  }
  if (rem > 0n) out.advanceWallet = money(out.advanceWallet + rem);
  return Object.freeze(out);
}

export class LoanCollectionAccount {
  readonly #id: string;
  readonly #journal = new Journal();
  readonly #compoundEnabled: boolean;
  #principal = 0n;
  #originalPrincipal = 0n;
  #duesByMonth = new Map<string, bigint>();
  #compoundedMonths = new Set<string>();
  #wallet = 0n;
  #lateFeeDue = 0n;
  #revision = 0n;
  #lastDate: string | null = null;
  #lockedThrough: string | null = null;
  #txIds = new Set<string>();

  constructor(accountId: string, compoundEnabled = false) {
    this.#id = assertIdentifier(accountId, 100);
    this.#compoundEnabled = compoundEnabled;
  }

  get id(): string { return this.#id; }
  get revision(): bigint { return this.#revision; }
  get originalPrincipal(): bigint { return this.#originalPrincipal; }
  get principal(): bigint { return this.#principal; }
  get wallet(): bigint { return this.#wallet; }
  get lateFeeDue(): bigint { return this.#lateFeeDue; }
  get totalInterestDue(): bigint {
    let total = 0n;
    for (const v of this.#duesByMonth.values()) total = money(total + v);
    return total;
  }

  entries() { return this.#journal.entries(); }
  balance(account: string) { return this.#journal.balance(account); }

  #guard(id: string, date: string, expected: bigint): void {
    assertIdentifier(id);
    calendarDay(date);
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (this.#txIds.has(id)) throw new Error('DUPLICATE_TX');
    if (this.#lockedThrough !== null && date.slice(0, 7) <= this.#lockedThrough) throw new Error('MONTH_LOCKED');
    if (this.#lastDate !== null && date < this.#lastDate) throw new Error('CHRONOLOGY');
  }

  disburse(txId: string, date: string, amount: bigint, medium: PaymentMedium, expected: bigint): void {
    this.#guard(txId, date, expected);
    if (this.#originalPrincipal !== 0n) throw new Error('ALREADY_DISBURSED');
    if (money(amount) <= 0n) throw new RangeError('AMOUNT');
    const fund = medium === 'cash' ? 'cash' : 'bank';
    this.#journal.append(
      {id: txId, date, postings: [{account: `loan:${this.#id}:principal`, debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}]},
      this.#journal.revision
    );
    this.#originalPrincipal = amount;
    this.#principal = amount;
    this.#lastDate = date;
    this.#txIds.add(txId);
    this.#revision++;
  }

  assessMonth(txId: string, date: string, ym: string, interest: bigint, expected: bigint): void {
    this.#guard(txId, date, expected);
    daysInMonth(ym);
    if (this.#duesByMonth.has(ym)) throw new Error('ALREADY_ASSESSED');
    if (money(interest) < 0n) throw new RangeError('INTEREST');
    if (interest > 0n) {
      this.#journal.append(
        {id: txId, date, postings: [{account: `loan:${this.#id}:interest`, debit: interest, credit: 0n}, {account: 'income:interest', debit: 0n, credit: interest}]},
        this.#journal.revision
      );
    }
    this.#duesByMonth.set(ym, interest);
    this.#lastDate = date;
    this.#txIds.add(txId);
    this.#revision++;
  }

  // Non-cash capitalization of prior unpaid interest (opt-in only, once per month).
  compoundPriorDues(txId: string, date: string, currentMonth: string, expected: bigint): bigint {
    this.#guard(txId, date, expected);
    daysInMonth(currentMonth);
    if (!this.#compoundEnabled) throw new Error('COMPOUND_DISABLED');
    if (this.#compoundedMonths.has(currentMonth)) throw new Error('ALREADY_COMPOUNDED');
    let capitalize = 0n;
    for (const [ym, due] of this.#duesByMonth.entries()) {
      if (ym < currentMonth && due > 0n) {
        capitalize = money(capitalize + due);
        this.#duesByMonth.set(ym, 0n);
      }
    }
    if (capitalize === 0n) throw new Error('NOTHING_TO_COMPOUND');
    this.#journal.append(
      {id: txId, date, postings: [{account: `loan:${this.#id}:principal`, debit: capitalize, credit: 0n}, {account: `loan:${this.#id}:interest`, debit: 0n, credit: capitalize}]},
      this.#journal.revision
    );
    this.#principal = money(this.#principal + capitalize);
    this.#compoundedMonths.add(currentMonth);
    this.#lastDate = date;
    this.#txIds.add(txId);
    this.#revision++;
    return capitalize;
  }

  collectPayment(
    txId: string,
    date: string,
    amount: bigint,
    medium: PaymentMedium,
    order: AllocationOrder,
    expected: bigint
  ): PaymentAllocationSplit {
    this.#guard(txId, date, expected);
    const currentYm = date.slice(0, 7);
    const currentInterest = this.#duesByMonth.get(currentYm) ?? 0n;
    let pastDue = 0n;
    for (const [ym, due] of this.#duesByMonth.entries()) {
      if (ym < currentYm) pastDue = money(pastDue + due);
    }
    const split = allocatePaymentAmount(
      amount,
      {lateFee: this.#lateFeeDue, pastDue, currentInterest, principal: this.#principal},
      order
    );

    const fund = medium === 'cash' ? 'cash' : 'bank';
    const postings: {account: string; debit: bigint; credit: bigint}[] = [{account: fund, debit: amount, credit: 0n}];
    const totalIntPaid = money(split.pastDue + split.currentInterest);
    if (totalIntPaid > 0n) postings.push({account: `loan:${this.#id}:interest`, debit: 0n, credit: totalIntPaid});
    if (split.lateFee > 0n) postings.push({account: `loan:${this.#id}:latefee`, debit: 0n, credit: split.lateFee});
    if (split.principal > 0n) postings.push({account: `loan:${this.#id}:principal`, debit: 0n, credit: split.principal});
    if (split.advanceWallet > 0n) postings.push({account: `loan:${this.#id}:wallet`, debit: 0n, credit: split.advanceWallet});

    this.#journal.append({id: txId, date, postings}, this.#journal.revision);

    // Reduce oldest past-due months first
    let remPast = split.pastDue;
    for (const ym of [...this.#duesByMonth.keys()].sort()) {
      if (ym >= currentYm || remPast === 0n) break;
      const d = this.#duesByMonth.get(ym) ?? 0n;
      const take = remPast < d ? remPast : d;
      this.#duesByMonth.set(ym, d - take);
      remPast -= take;
    }
    if (split.currentInterest > 0n) {
      this.#duesByMonth.set(currentYm, currentInterest - split.currentInterest);
    }
    this.#lateFeeDue = money(this.#lateFeeDue - split.lateFee);
    this.#principal = money(this.#principal - split.principal);
    this.#wallet = money(this.#wallet + split.advanceWallet);
    this.#lastDate = date;
    this.#txIds.add(txId);
    this.#revision++;
    return split;
  }

  // Non-cash application of advance wallet balance towards due interest (never double-counts cash).
  applyWalletToInterest(txId: string, date: string, amount: bigint, expected: bigint): void {
    this.#guard(txId, date, expected);
    if (money(amount) <= 0n || amount > this.#wallet || amount > this.totalInterestDue) {
      throw new RangeError('WALLET_APPLY_INVALID');
    }
    this.#journal.append(
      {id: txId, date, postings: [{account: `loan:${this.#id}:wallet`, debit: amount, credit: 0n}, {account: `loan:${this.#id}:interest`, debit: 0n, credit: amount}]},
      this.#journal.revision
    );
    let rem = amount;
    for (const ym of [...this.#duesByMonth.keys()].sort()) {
      if (rem === 0n) break;
      const d = this.#duesByMonth.get(ym) ?? 0n;
      const take = rem < d ? rem : d;
      this.#duesByMonth.set(ym, d - take);
      rem -= take;
    }
    this.#wallet = money(this.#wallet - amount);
    this.#lastDate = date;
    this.#txIds.add(txId);
    this.#revision++;
  }

  lockThrough(ym: string, expected: bigint): void {
    daysInMonth(ym);
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (this.#lockedThrough !== null && ym < this.#lockedThrough) throw new Error('LOCK_REWIND');
    this.#lockedThrough = ym;
    this.#revision++;
  }
}
