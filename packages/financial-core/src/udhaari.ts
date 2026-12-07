import {assertIdentifier, calendarDay, daysInMonth, Journal, money, type PaymentMedium} from './core.js';

export type UdhaariCommand = Readonly<
  {id: string; account: string; date: string; amount: bigint} & (
    | {kind: 'open' | 'topup' | 'repay'; medium: PaymentMedium}
    | {kind: 'convert'; destination: string; partial?: boolean}
  )
>;

export type UdhaariView = Readonly<{
  original: bigint;
  given: bigint;
  repaid: bigint;
  converted: bigint;
  destinations: readonly string[];
  outstanding: bigint;
  status: 'pending' | 'partial' | 'paid' | 'converted';
}>;

function checked(c: UdhaariCommand): UdhaariCommand {
  const id = assertIdentifier(c.id, 128);
  const account = assertIdentifier(c.account, 100);
  calendarDay(c.date);
  const amount = money(c.amount);
  if (amount <= 0n) throw new RangeError('AMOUNT');
  if (c.kind === 'convert') {
    return Object.freeze({id, account, date: c.date, amount, kind: 'convert', destination: assertIdentifier(c.destination, 100), partial: Boolean(c.partial)});
  }
  if (c.kind !== 'open' && c.kind !== 'topup' && c.kind !== 'repay') throw new RangeError('KIND');
  if (c.medium !== 'cash' && c.medium !== 'bank' && c.medium !== 'upi') throw new RangeError('MEDIUM');
  return Object.freeze({id, account, date: c.date, amount, kind: c.kind, medium: c.medium});
}

const cmdSig = (c: UdhaariCommand) => JSON.stringify(c, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

export class UdhaariLedger {
  readonly #journal = new Journal();
  #accounts = new Map<string, UdhaariView>();
  #commands = new Map<string, UdhaariCommand>();
  #destinations = new Set<string>();
  #lastDate: string | null = null;
  #locked: string | null = null;
  #revision = 0n;

  get revision(): bigint { return this.#revision; }
  get netCash(): bigint { return this.#journal.balance('cash'); }
  get netBank(): bigint { return this.#journal.balance('bank'); }

  entries() { return this.#journal.entries(); }
  view(account: string): UdhaariView | undefined { return this.#accounts.get(assertIdentifier(account, 100)); }
  convertedBalance(destination: string): bigint { return this.#journal.balance('loan:' + assertIdentifier(destination, 100)); }

  lockThrough(ym: string, expected: bigint): void {
    daysInMonth(ym);
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (this.#locked !== null && ym < this.#locked) throw new Error('LOCK_REWIND');
    if (this.#locked !== ym) {
      this.#locked = ym;
      this.#revision++;
    }
  }

  post(input: UdhaariCommand, expected: bigint): 'posted' | 'duplicate' {
    const c = checked(input);
    const prev = this.#commands.get(c.id);
    if (prev) {
      if (cmdSig(prev) !== cmdSig(c)) throw new Error('TX_ID_CONFLICT');
      return 'duplicate';
    }
    if (expected !== this.#revision) throw new Error('VERSION_CONFLICT');
    if (this.#locked !== null && c.date.slice(0, 7) <= this.#locked) throw new Error('MONTH_LOCKED');
    if (this.#lastDate !== null && c.date < this.#lastDate) throw new Error('CHRONOLOGY');

    const old = this.#accounts.get(c.account);
    const asset = 'udhaari:' + c.account;
    let original = old?.original ?? 0n;
    let given = old?.given ?? 0n;
    let repaid = old?.repaid ?? 0n;
    let converted = old?.converted ?? 0n;
    const destinations = old ? [...old.destinations] : [];
    let debit = '';
    let credit = '';

    if (c.kind === 'open') {
      if (old) throw new Error('ACCOUNT_EXISTS');
      original = c.amount;
      given = c.amount;
      debit = asset;
      credit = c.medium === 'cash' ? 'cash' : 'bank';
    } else {
      if (!old) throw new Error('ACCOUNT_MISSING');
      if (old.status === 'converted') throw new Error('ACCOUNT_CONVERTED');
      if (c.kind === 'convert') {
        if (this.#destinations.has(c.destination)) throw new Error('DESTINATION_USED');
        if (c.amount > old.outstanding) throw new Error('CONVERT_EXCESS');
        if (!c.partial && c.amount !== old.outstanding) throw new Error('FULL_CONVERSION_REQUIRED');
        converted = money(converted + c.amount);
        destinations.push(c.destination);
        debit = 'loan:' + c.destination;
        credit = asset;
      } else if (c.kind === 'repay') {
        if (c.amount > old.outstanding) throw new Error('REPAY_EXCESS');
        repaid = money(repaid + c.amount);
        debit = c.medium === 'cash' ? 'cash' : 'bank';
        credit = asset;
      } else {
        // Top-up allowed even after full payoff while retaining original amount.
        given = money(given + c.amount);
        debit = asset;
        credit = c.medium === 'cash' ? 'cash' : 'bank';
      }
    }

    const outstanding = money(given - repaid - converted);
    const status: UdhaariView['status'] =
      outstanding === 0n && converted > 0n && repaid === 0n
        ? 'converted'
        : outstanding === 0n && destinations.length > 0 && c.kind === 'convert'
          ? 'converted'
          : outstanding === 0n
            ? 'paid'
            : repaid > 0n || converted > 0n
              ? 'partial'
              : 'pending';

    const next: UdhaariView = Object.freeze({
      original,
      given,
      repaid,
      converted,
      destinations: Object.freeze(destinations),
      outstanding,
      status
    });

    this.#journal.append(
      {id: c.id, date: c.date, postings: [{account: debit, debit: c.amount, credit: 0n}, {account: credit, debit: 0n, credit: c.amount}]},
      this.#journal.revision
    );
    this.#accounts.set(c.account, next);
    this.#commands.set(c.id, c);
    if (c.kind === 'convert') this.#destinations.add(c.destination);
    this.#lastDate = c.date;
    this.#revision++;
    return 'posted';
  }
}
