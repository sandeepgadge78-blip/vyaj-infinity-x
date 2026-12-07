import {assertIdentifier, calendarDay, Journal, money, type Entry, type Posting} from './core.js';

export type AccountKind = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type AccountDef = Readonly<{id: string; kind: AccountKind; liquid: boolean}>;

export function accountingReport(accounts: readonly AccountDef[], entries: readonly Entry[], from: string, to: string) {
  const start = calendarDay(from);
  const end = calendarDay(to);
  if (end < start) throw new RangeError('DATE_RANGE');

  const catalog = new Map<string, AccountDef>();
  for (const a of accounts) {
    const id = assertIdentifier(a.id);
    if (catalog.has(id) || (a.liquid && a.kind !== 'asset')) throw new RangeError('ACCOUNT');
    catalog.set(id, Object.freeze({...a, id}));
  }

  const totals = new Map([...catalog.keys()].map(k => [k, {opening: 0n, debit: 0n, credit: 0n}]));
  const ids = new Set<string>();
  for (const e of entries) {
    const day = calendarDay(e.date);
    const id = assertIdentifier(e.id);
    if (ids.has(id)) throw new Error('DUPLICATE_ENTRY');
    ids.add(id);
    let d = 0n;
    let c = 0n;
    for (const p of e.postings as readonly Posting[]) {
      const t = totals.get(assertIdentifier(p.account));
      if (!t || money(p.debit) < 0n || money(p.credit) < 0n) throw new Error('POSTING_INVALID');
      d += p.debit;
      c += p.credit;
      if (day < start) t.opening = money(t.opening + p.debit - p.credit);
      else if (day <= end) {
        t.debit = money(t.debit + p.debit);
        t.credit = money(t.credit + p.credit);
      }
    }
    if (d !== c) throw new Error('UNBALANCED');
  }

  let trialDebit = 0n;
  let trialCredit = 0n;
  let income = 0n;
  let expense = 0n;
  let liquidIn = 0n;
  let liquidOut = 0n;

  const rows = [...catalog.entries()].map(([id, def]) => {
    const t = totals.get(id)!;
    const closing = money(t.opening + t.debit - t.credit);
    if (closing > 0n) trialDebit = money(trialDebit + closing);
    else trialCredit = money(trialCredit - closing);
    if (def.kind === 'income') income = money(income + t.credit - t.debit);
    if (def.kind === 'expense') expense = money(expense + t.debit - t.credit);
    if (def.liquid) {
      liquidIn = money(liquidIn + t.debit);
      liquidOut = money(liquidOut + t.credit);
    }
    return Object.freeze({...def, ...t, closing});
  });

  if (trialDebit !== trialCredit) throw new Error('TRIAL_IMBALANCE');
  return Object.freeze({
    from,
    to,
    rows: Object.freeze(rows),
    trialDebit,
    trialCredit,
    income,
    expense,
    accrualResult: money(income - expense),
    liquidIn,
    liquidOut,
    netLiquid: money(liquidIn - liquidOut)
  });
}

export class ManualAccountingBook {
  readonly #journal = new Journal();
  readonly #accounts: readonly AccountDef[];
  #revision = 0n;

  constructor(accounts: readonly AccountDef[]) {
    if (!accounts.length) throw new RangeError('CHART');
    this.#accounts = Object.freeze([...accounts]);
  }

  get revision(): bigint { return this.#revision; }
  entries() { return this.#journal.entries(); }

  post(entry: Entry, expected: bigint): 'posted' | 'duplicate' {
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    const res = this.#journal.append(entry, this.#journal.revision);
    if (res === 'posted') this.#revision++;
    return res;
  }

  report(from: string, to: string) {
    return accountingReport(this.#accounts, this.entries(), from, to);
  }
}
