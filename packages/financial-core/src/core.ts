// Pure deterministic BigInt paise financial engine. Zero floating-point arithmetic.

const MONEY_LIMIT = 10n ** 24n - 1n;
const RATE_LIMIT = 10n ** 10n;

export type Period = 'monthly' | 'daily' | 'yearly';
export type PaymentMedium = 'cash' | 'bank' | 'upi';

export function money(value: bigint): bigint {
  if (typeof value !== 'bigint' || value < -MONEY_LIMIT || value > MONEY_LIMIT) {
    throw new RangeError('MONEY_RANGE');
  }
  return value;
}

export function parseRupees(text: string): bigint {
  if (typeof text !== 'string' || !/^-?(?:0|[1-9][0-9]{0,21})(?:\.[0-9]{1,2})?$/.test(text.trim())) {
    throw new RangeError('MONEY_FORMAT');
  }
  const clean = text.trim();
  const negative = clean.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? clean.slice(1) : clean).split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return money(negative ? -value : value);
}

export function formatPaise(value: bigint): string {
  const checked = money(value);
  const sign = checked < 0n ? '-' : '';
  const abs = checked < 0n ? -checked : checked;
  const rupees = abs / 100n;
  const paise = (abs % 100n).toString().padStart(2, '0');
  const raw = rupees.toString();
  // Indian comma grouping (XX,XX,XXX)
  const grouped = raw.length <= 3
    ? raw
    : raw.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + raw.slice(-3);
  return `${sign}${grouped}.${paise}`;
}

export function encodePaise(value: bigint): string {
  return money(value).toString();
}

export function decodePaise(text: string): bigint {
  if (typeof text !== 'string' || !/^(?:0|-?[1-9][0-9]{0,23})$/.test(text)) {
    throw new RangeError('PAISE_FORMAT');
  }
  return money(BigInt(text));
}

export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (typeof numerator !== 'bigint' || typeof denominator !== 'bigint' || denominator <= 0n) {
    throw new RangeError('DIVISION');
  }
  const abs = numerator < 0n ? -numerator : numerator;
  const rounded = (2n * abs + denominator) / (2n * denominator);
  return numerator < 0n ? -rounded : rounded;
}

// 1% = 10000 units (up to 4 decimal places).
export function parseRate(text: string): bigint {
  if (typeof text !== 'string' || !/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,4})?$/.test(text.trim())) {
    throw new RangeError('RATE_FORMAT');
  }
  const [whole = '0', fraction = ''] = text.trim().split('.');
  const rate = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
  if (rate > RATE_LIMIT) throw new RangeError('RATE_RANGE');
  return rate;
}

export function simpleInterest(principal: bigint, rate: bigint, period: Period, count: number): bigint {
  if (
    money(principal) < 0n ||
    typeof rate !== 'bigint' ||
    rate < 0n ||
    rate > RATE_LIMIT ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > 110000
  ) {
    throw new RangeError('INTEREST_INPUT');
  }
  if (period !== 'monthly' && period !== 'daily' && period !== 'yearly') {
    throw new RangeError('PERIOD');
  }
  const denom = period === 'yearly' ? 365000000n : 1000000n;
  return money(roundHalfUp(principal * rate * BigInt(count), denom));
}

export function calendarDay(iso: string): number {
  if (typeof iso !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(iso)) {
    throw new RangeError('DATE_FORMAT');
  }
  const y = parseInt(iso.slice(0, 4), 10);
  const m = parseInt(iso.slice(5, 7), 10);
  const d = parseInt(iso.slice(8, 10), 10);
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) {
    throw new RangeError('DATE_RANGE');
  }
  const ms = Date.UTC(y, m - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== iso) {
    throw new RangeError('DATE_RANGE');
  }
  return Math.trunc(ms / 86400000);
}

export function daysBetween(start: string, end: string): number {
  const diff = calendarDay(end) - calendarDay(start);
  if (diff < 0) throw new RangeError('DATE_ORDER');
  return diff;
}

export function daysInMonth(ym: string): number {
  if (typeof ym !== 'string' || !/^[0-9]{4}-[0-9]{2}$/.test(ym)) throw new RangeError('MONTH_FORMAT');
  calendarDay(`${ym}-01`);
  const y = parseInt(ym.slice(0, 4), 10);
  const m = parseInt(ym.slice(5, 7), 10);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function assertIdentifier(value: string, max = 128): string {
  if (typeof value !== 'string' || value.length > max || !/^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(value)) {
    throw new RangeError('IDENTIFIER');
  }
  return value;
}

export type Posting = Readonly<{account: string; debit: bigint; credit: bigint}>;
export type Entry = Readonly<{id: string; date: string; postings: readonly Posting[]}>;

function checkedEntry(input: Entry): Entry {
  const id = assertIdentifier(input.id);
  calendarDay(input.date);
  if (!Array.isArray(input.postings) || input.postings.length < 2 || input.postings.length > 32) {
    throw new RangeError('POSTING_COUNT');
  }
  const seen = new Set<string>();
  let debit = 0n;
  let credit = 0n;
  const postings = Array.from(input.postings, (p: Posting) => {
    const account = assertIdentifier(p.account);
    const d = money(p.debit);
    const c = money(p.credit);
    if (seen.has(account) || d < 0n || c < 0n || (d === 0n) === (c === 0n)) {
      throw new RangeError('POSTING_INVALID');
    }
    seen.add(account);
    debit += d;
    credit += c;
    return Object.freeze({account, debit: d, credit: c});
  }).sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : 0));

  if (money(debit) !== money(credit)) throw new RangeError('UNBALANCED');
  return Object.freeze({id, date: input.date, postings: Object.freeze(postings)});
}

function entrySignature(e: Entry): string {
  return JSON.stringify([e.date, e.postings.map(p => [p.account, encodePaise(p.debit), encodePaise(p.credit)])]);
}

export class Journal {
  #entries = new Map<string, Entry>();
  #closed = new Set<string>();
  #balances = new Map<string, bigint>();
  #revision = 0n;

  get revision(): bigint { return this.#revision; }

  entries(): readonly Entry[] {
    return Object.freeze([...this.#entries.values()]);
  }

  balance(account: string): bigint {
    return this.#balances.get(assertIdentifier(account)) ?? 0n;
  }

  isClosed(ym: string): boolean {
    return this.#closed.has(ym);
  }

  #checkRevision(expected: bigint): void {
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
  }

  closeMonth(ym: string, expected: bigint): void {
    daysInMonth(ym);
    this.#checkRevision(expected);
    if (!this.#closed.has(ym)) {
      this.#closed.add(ym);
      this.#revision++;
    }
  }

  append(input: Entry, expected: bigint): 'posted' | 'duplicate' {
    const entry = checkedEntry(input);
    const prev = this.#entries.get(entry.id);
    if (prev) {
      if (entrySignature(prev) !== entrySignature(entry)) throw new Error('TX_ID_CONFLICT');
      return 'duplicate';
    }
    this.#checkRevision(expected);
    if (this.#closed.has(entry.date.slice(0, 7))) throw new Error('MONTH_CLOSED');

    const nextBalances = entry.postings.map(
      p => [p.account, money(this.balance(p.account) + p.debit - p.credit)] as const
    );
    for (const [account, value] of nextBalances) this.#balances.set(account, value);
    this.#entries.set(entry.id, entry);
    this.#revision++;
    return 'posted';
  }
}
