import {assertIdentifier, daysInMonth, encodePaise, money, simpleInterest, type Period} from './core.js';

export type InterestMethod = 'flat' | 'reducing';

export type Terms = Readonly<{
  rate: bigint;
  period: Period;
  method: InterestMethod;
  flatBase: bigint | null;
  fixedMonthly: bigint | null;
}>;

export type PrincipalChange = Readonly<
  | {id: string; month: string; kind: 'add' | 'reduce'; amount: bigint}
  | {id: string; month: string; kind: 'terms'; terms: Terms}
>;

export type MonthView = Readonly<{
  month: string;
  original: bigint;
  principal: bigint;
  base: bigint;
  terms: Terms;
  interest: bigint;
  days: number;
  locked: boolean;
}>;

function nonnegative(value: bigint): bigint {
  if (money(value) < 0n) throw new RangeError('NEGATIVE_AMOUNT');
  return value;
}

function checkedTerms(t: Terms): Terms {
  simpleInterest(0n, t.rate, t.period, 0);
  if (t.method !== 'flat' && t.method !== 'reducing') throw new RangeError('METHOD');
  if (t.method === 'flat') {
    if (t.flatBase === null) throw new RangeError('FLAT_BASE_REQUIRED');
    nonnegative(t.flatBase);
  } else if (t.flatBase !== null) {
    throw new RangeError('FLAT_BASE_UNEXPECTED');
  }
  if (t.fixedMonthly !== null && nonnegative(t.fixedMonthly) === 0n) {
    throw new RangeError('FIXED_POSITIVE_OR_NULL');
  }
  return Object.freeze({...t});
}

function checkedChange(c: PrincipalChange): PrincipalChange {
  const id = assertIdentifier(c.id);
  daysInMonth(c.month);
  if (c.kind === 'terms') {
    return Object.freeze({id, month: c.month, kind: 'terms', terms: checkedTerms(c.terms)});
  }
  if (c.kind !== 'add' && c.kind !== 'reduce') throw new RangeError('CHANGE_KIND');
  const amount = nonnegative(c.amount);
  if (amount === 0n) throw new RangeError('ZERO_CHANGE');
  return Object.freeze({id, month: c.month, kind: c.kind, amount});
}

function changeSignature(c: PrincipalChange): string {
  if (c.kind !== 'terms') return JSON.stringify([c.month, c.kind, encodePaise(c.amount)]);
  const t = c.terms;
  return JSON.stringify([c.month, c.kind, t.rate.toString(), t.period, t.method, t.flatBase?.toString() ?? null, t.fixedMonthly?.toString() ?? null]);
}

function validateWorstCase(principal: bigint, t: Terms): void {
  if (t.fixedMonthly === null) {
    simpleInterest(t.method === 'flat' ? t.flatBase! : principal, t.rate, t.period, t.period === 'monthly' ? 1 : 31);
  }
}

export class PrincipalTimeline {
  readonly #original: bigint;
  readonly #start: string;
  readonly #initial: Terms;
  #changes: PrincipalChange[] = [];
  #byId = new Map<string, PrincipalChange>();
  #revision = 0n;
  #lockedThrough: string | null = null;

  constructor(original: bigint, startMonth: string, terms: Terms) {
    daysInMonth(startMonth);
    this.#original = nonnegative(original);
    this.#start = startMonth;
    this.#initial = checkedTerms(terms);
    validateWorstCase(this.#original, this.#initial);
  }

  get original(): bigint { return this.#original; }
  get startMonth(): string { return this.#start; }
  get revision(): bigint { return this.#revision; }
  get lockedThrough(): string | null { return this.#lockedThrough; }

  changes(): readonly PrincipalChange[] {
    return Object.freeze([...this.#changes]);
  }

  lockThrough(ym: string, expected: bigint): void {
    daysInMonth(ym);
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (ym < this.#start) throw new RangeError('LOCK_BEFORE_START');
    if (this.#lockedThrough !== null && ym < this.#lockedThrough) throw new Error('LOCK_REWIND');
    if (this.#lockedThrough !== ym) {
      this.#lockedThrough = ym;
      this.#revision++;
    }
  }

  view(ym: string): MonthView {
    const days = daysInMonth(ym);
    if (ym < this.#start) throw new RangeError('BEFORE_START');
    let principal = this.#original;
    let terms = this.#initial;
    for (const c of this.#changes) {
      if (c.month > ym) break;
      if (c.kind === 'terms') terms = c.terms;
      else principal = nonnegative(principal + (c.kind === 'add' ? c.amount : -c.amount));
    }
    const base = terms.method === 'flat' ? terms.flatBase! : principal;
    const interest = terms.fixedMonthly ?? simpleInterest(base, terms.rate, terms.period, terms.period === 'monthly' ? 1 : days);
    return Object.freeze({
      month: ym,
      original: this.#original,
      principal,
      base,
      terms,
      interest,
      days,
      locked: this.#lockedThrough !== null && ym <= this.#lockedThrough
    });
  }

  append(input: PrincipalChange, expected: bigint): 'posted' | 'duplicate' {
    const c = checkedChange(input);
    const prev = this.#byId.get(c.id);
    if (prev) {
      if (changeSignature(prev) !== changeSignature(c)) throw new Error('CHANGE_ID_CONFLICT');
      return 'duplicate';
    }
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (c.month < this.#start) throw new RangeError('BEFORE_START');
    if (this.#lockedThrough !== null && c.month <= this.#lockedThrough) throw new Error('MONTH_LOCKED');
    const last = this.#changes.at(-1);
    if (last && c.month < last.month) throw new Error('CHRONOLOGY');

    const current = this.view(c.month);
    const nextPrincipal = c.kind === 'terms'
      ? current.principal
      : nonnegative(current.principal + (c.kind === 'add' ? c.amount : -c.amount));
    const nextTerms = c.kind === 'terms' ? c.terms : current.terms;
    validateWorstCase(nextPrincipal, nextTerms);

    this.#changes.push(c);
    this.#byId.set(c.id, c);
    this.#revision++;
    return 'posted';
  }
}
