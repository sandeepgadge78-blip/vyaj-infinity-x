// Unified Event-Sourced BusinessLedger (Phase 2).
// Combines Customer/Guarantor Directory, Loans (PrincipalTimeline + Collections),
// Udhaari (with topup after payoff + partial/full non-cash conversion), Promises,
// Day Ledger, and balanced double-entry Journal in one atomic owner-scoped stream.

import {
  allocatePaymentAmount,
  assertIdentifier,
  calendarDay,
  daysInMonth,
  Journal,
  money,
  PrincipalTimeline,
  type Entry,
  type PaymentAllocationSplit,
  type PaymentMedium,
  type Terms
} from '@vyaj/financial-core';
import {
  decodeBusinessEvent,
  encodeBusinessEvent,
  normalizeProfileFields,
  shiftIsoDate,
  type AccountStatus,
  type BusinessEvent,
  type BusinessProfileSettings,
  type CashbookClassification,
  type JobType,
  type ProfileFields,
  type ProfileRole,
  type PromiseStatus
} from './events.js';
import {matchesSmartQuery} from './search.js';

export interface ProfileRecord extends ProfileFields {
  readonly id: string;
  readonly role: ProfileRole;
  readonly createdDate: string;
  readonly updatedDate: string;
}

export interface ReceiptRecord {
  readonly id: string;
  readonly date: string;
  readonly accountId: string;
  readonly kind:
    | 'payment'
    | 'wallet_apply'
    | 'compound'
    | 'disbursement'
    | 'principal_add'
    | 'principal_reduce'
    | 'assess'
    | 'manual_due'
    | 'late_fee'
    | 'receipt_correct'
    | 'payment_reset'
    | 'settlement'
    | 'udhaari_open'
    | 'udhaari_topup'
    | 'udhaari_repay'
    | 'udhaari_convert';
  readonly amount: bigint;
  readonly medium: PaymentMedium | 'noncash';
  readonly split: PaymentAllocationSplit | null;
  readonly note: string;
  readonly reversed?: boolean;
  readonly targetReceiptId?: string;
}

export interface DocumentRecord {
  readonly docId: string;
  readonly customerId: string;
  readonly name: string;
  readonly mime: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly dataBase64: string;
  readonly uploadedDate: string;
  readonly removed: boolean;
}

export interface AuditLogRow {
  readonly id: string;
  readonly date: string;
  readonly kind: BusinessEvent['kind'];
  readonly labelMr: string;
  readonly detail: string;
}

export interface RecycledItemView {
  readonly kind: 'loan' | 'document';
  readonly id: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly label: string;
  readonly status: string;
}

export interface LoanAccountView {
  readonly id: string;
  readonly customerId: string;
  readonly label: string;
  readonly startDate: string;
  readonly originalPrincipal: bigint;
  readonly currentPrincipal: bigint;
  readonly currentInterestRate: Terms;
  readonly monthlyInterestEstimate: bigint;
  readonly totalInterestDue: bigint;
  readonly pastDueInterest: bigint;
  readonly currentMonthDue: bigint;
  readonly currentMonthAssessed: boolean;
  readonly lateFeeDue: bigint;
  readonly interestDay: number;
  readonly lateFeePerDay: bigint;
  readonly wallet: bigint;
  readonly compoundEnabled: boolean;
  readonly status: AccountStatus;
  readonly sourceUdhaariId: string | null;
  readonly receipts: readonly ReceiptRecord[];
}

export interface UdhaariAccountView {
  readonly id: string;
  readonly customerId: string;
  readonly label: string;
  readonly openDate: string;
  readonly original: bigint;
  readonly given: bigint;
  readonly repaid: bigint;
  readonly converted: bigint;
  readonly outstanding: bigint;
  readonly destinations: readonly string[];
  readonly status: 'pending' | 'partial' | 'paid' | 'converted';
  readonly note: string;
  readonly receipts: readonly ReceiptRecord[];
}

export interface PromiseRecord {
  readonly id: string;
  readonly customerId: string;
  readonly accountId: string | null;
  readonly createdDate: string;
  readonly dueDate: string;
  readonly expectedAmount: bigint;
  readonly status: PromiseStatus;
  readonly note: string;
}

export interface Customer360View {
  readonly profile: ProfileRecord;
  readonly linkedGuarantors: readonly ProfileRecord[];
  readonly loans: readonly LoanAccountView[];
  readonly udhaaris: readonly UdhaariAccountView[];
  readonly promises: readonly PromiseRecord[];
  readonly totalLoanPrincipal: bigint;
  readonly totalInterestDue: bigint;
  readonly totalWallet: bigint;
  readonly totalUdhaariOutstanding: bigint;
}

export interface DayLedgerRow {
  readonly id: string;
  readonly date: string;
  readonly customerId: string | null;
  readonly customerName: string;
  readonly accountId: string | null;
  readonly kind: ReceiptRecord['kind'] | 'cashbook' | 'cashbook_void';
  readonly medium: PaymentMedium | 'noncash';
  readonly incoming: bigint;
  readonly outgoing: bigint;
  readonly noncash: bigint;
  readonly note: string;
}

export interface CashbookRecord {
  readonly id: string;
  readonly date: string;
  readonly classification: CashbookClassification;
  readonly medium: PaymentMedium;
  readonly amount: bigint;
  readonly category: string;
  readonly note: string;
  readonly correctedBy: string | null;
}

export interface CashbookSummaryView {
  readonly from: string;
  readonly to: string;
  readonly cashOpening: bigint;
  readonly cashIn: bigint;
  readonly cashOut: bigint;
  readonly cashClosing: bigint;
  readonly bankOpening: bigint;
  readonly bankIn: bigint;
  readonly bankOut: bigint;
  readonly bankClosing: bigint;
  readonly totalExpense: bigint;
  readonly totalOtherIncome: bigint;
  readonly capitalNet: bigint;
  readonly transferVolume: bigint;
  readonly trialDebit: bigint;
  readonly trialCredit: bigint;
  readonly trialBalanced: boolean;
  readonly entries: readonly CashbookRecord[];
}

export interface MonthNotesRow {
  readonly id: string;
  readonly date: string;
  readonly bucket: 'newAccounts' | 'principalAndCompound' | 'interestAndPayments' | 'udhaari' | 'cashbook';
  readonly customerName: string;
  readonly accountId: string | null;
  readonly kindLabel: string;
  readonly medium: PaymentMedium | 'noncash';
  readonly amount: bigint;
  readonly incoming: bigint;
  readonly outgoing: bigint;
  readonly noncash: bigint;
  readonly note: string;
}

export interface MonthNotesView {
  readonly month: string;
  readonly locked: boolean;
  readonly counts: Readonly<Record<MonthNotesRow['bucket'], number>>;
  readonly totalIncoming: bigint;
  readonly totalOutgoing: bigint;
  readonly totalNoncash: bigint;
  readonly netLiquid: bigint;
  readonly rows: readonly MonthNotesRow[];
}

export interface MasterReportRow {
  readonly customerId: string;
  readonly accountId: string;
  readonly accountType: 'loan' | 'udhaari';
  readonly customerName: string;
  readonly mobile: string;
  readonly guarantor: string;
  readonly originalPrincipal: bigint;
  readonly currentPrincipal: bigint;
  readonly rateDisplay: string;
  readonly interestPaidInMonth: bigint;
  readonly pastDue: bigint;
  readonly totalDue: bigint;
  readonly promiseDisplay: string;
  readonly wallet: bigint;
  readonly udhaariOutstanding: bigint;
  readonly cashbookNet: bigint;
}

export interface MasterMonthlyReport {
  readonly month: string;
  readonly asOfDate: string;
  readonly businessName: string;
  readonly rows: readonly MasterReportRow[];
  readonly totals: Readonly<{
    originalPrincipal: bigint;
    currentPrincipal: bigint;
    interestPaidInMonth: bigint;
    pastDue: bigint;
    totalDue: bigint;
    wallet: bigint;
    udhaariOutstanding: bigint;
    scopedCashbookNet: bigint;
    unallocatedCashbookNet: bigint;
    journalLiquidNet: bigint;
  }>;
  readonly trialBalanced: boolean;
}

export interface AnnualMonthRow {
  readonly month: string;
  readonly interestAssessed: bigint;
  readonly interestCollected: bigint;
  readonly otherIncome: bigint;
  readonly expense: bigint;
  readonly liquidIn: bigint;
  readonly liquidOut: bigint;
  readonly netLiquid: bigint;
}

export interface AnnualReportView {
  readonly year: string;
  readonly rows: readonly AnnualMonthRow[];
  readonly totals: Readonly<{
    interestAssessed: bigint;
    interestCollected: bigint;
    otherIncome: bigint;
    expense: bigint;
    liquidIn: bigint;
    liquidOut: bigint;
    netLiquid: bigint;
  }>;
}

interface InternalLoan {
  readonly id: string;
  readonly customerId: string;
  readonly label: string;
  readonly startDate: string;
  readonly timeline: PrincipalTimeline;
  readonly compoundEnabled: boolean;
  readonly sourceUdhaariId: string | null;
  principal: bigint;
  wallet: bigint;
  lateFeeDue: bigint;
  interestDay: number;
  lateFeePerDay: bigint;
  status: AccountStatus;
  duesByMonth: Map<string, bigint>;
  compoundedMonths: Set<string>;
  receipts: ReceiptRecord[];
}

interface InternalUdhaari {
  readonly id: string;
  readonly customerId: string;
  readonly label: string;
  readonly openDate: string;
  readonly original: bigint;
  given: bigint;
  repaid: bigint;
  converted: bigint;
  destinations: string[];
  note: string;
  receipts: ReceiptRecord[];
}

export class BusinessLedger {
  readonly #owner: string;
  readonly #journal = new Journal();
  #wires: string[] = [];
  #events: BusinessEvent[] = [];
  #byId = new Map<string, string>();
  #profiles = new Map<string, ProfileRecord>();
  #links = new Map<string, Set<string>>(); // customerId -> Set<guarantorId>
  #loans = new Map<string, InternalLoan>();
  #udhaaris = new Map<string, InternalUdhaari>();
  #promises = new Map<string, PromiseRecord>();
  #cashbook = new Map<string, CashbookRecord>();
  #documents = new Map<string, DocumentRecord>();
  #businessProfile: BusinessProfileSettings = Object.freeze({
    name: 'व्याज हिशोब वही',
    ownerName: '',
    address: '',
    upiId: '',
    selfWaNumber: '',
    defaultRate: '2',
    autoCashbookLink: false
  });
  #lockedThrough: string | null = null;
  #lastDate: string | null = null;
  #projCache = new Map<string, unknown>();

  constructor(owner: string) {
    this.#owner = assertIdentifier(owner, 128);
  }

  get owner(): string { return this.#owner; }
  get revision(): number { return this.#wires.length; }
  get lockedThrough(): string | null { return this.#lockedThrough; }

  snapshot(): readonly string[] {
    return Object.freeze([...this.#wires]);
  }

  history(): readonly BusinessEvent[] {
    return Object.freeze([...this.#events]);
  }

  entries(): readonly Entry[] {
    return this.#journal.entries();
  }

  static restore(owner: string, wires: readonly string[]): BusinessLedger {
    const ledger = new BusinessLedger(owner);
    for (const wire of wires) {
      const ev = decodeBusinessEvent(wire);
      ledger.#applySingle(ev, wire);
    }
    const check = ledger.reconcile();
    if (!check.ok) throw new Error('LEDGER_RECONCILE_FAILED');
    return ledger;
  }

  // Atomic all-or-nothing batch commit using detached candidate replay.
  commit(events: readonly BusinessEvent[], expectedRevision: number): Readonly<{posted: number; duplicates: number; revision: number; newWires: readonly string[]}> {
    if (!Array.isArray(events) || events.length === 0 || events.length > 64) {
      throw new RangeError('BATCH_SIZE');
    }
    if (expectedRevision !== this.revision) throw new Error('VERSION_CONFLICT');

    // Stage on isolated replay clone so any error leaves current ledger untouched
    const candidate = BusinessLedger.restore(this.#owner, this.#wires);
    const newWires: string[] = [];
    let posted = 0;
    let duplicates = 0;

    for (const ev of events) {
      const wire = encodeBusinessEvent(ev);
      const prev = candidate.#byId.get(ev.id);
      if (prev !== undefined) {
        if (prev !== wire) throw new Error('TX_ID_CONFLICT');
        duplicates++;
        continue;
      }
      candidate.#applySingle(ev, wire);
      newWires.push(wire);
      posted++;
    }

    const recon = candidate.reconcile();
    if (!recon.ok) throw new Error('LEDGER_RECONCILE_FAILED');

    // Apply verified wires to live instance & invalidate memoized projections
    for (const wire of newWires) {
      this.#applySingle(decodeBusinessEvent(wire), wire);
    }
    if (newWires.length > 0) this.#projCache.clear();
    return Object.freeze({posted, duplicates, revision: this.revision, newWires: Object.freeze(newWires)});
  }

  #assertOpenDate(date: string): void {
    calendarDay(date);
    if (this.#lockedThrough !== null && date.slice(0, 7) <= this.#lockedThrough) {
      throw new Error('MONTH_LOCKED');
    }
    if (this.#lastDate !== null && date < this.#lastDate) {
      throw new Error('CHRONOLOGY');
    }
  }

  #applySingle(ev: BusinessEvent, wire: string): void {
    assertIdentifier(ev.id, 128);
    calendarDay(ev.date);
    if (this.#byId.has(ev.id)) throw new Error('DUPLICATE_EVENT_ID');

    switch (ev.kind) {
      case 'profile.create': {
        const pid = assertIdentifier(ev.profileId, 100);
        if (this.#profiles.has(pid)) throw new Error('PROFILE_EXISTS');
        if (ev.role !== 'customer' && ev.role !== 'guarantor') throw new RangeError('PROFILE_ROLE');
        const fields = normalizeProfileFields(ev.fields);
        this.#profiles.set(pid, Object.freeze({id: pid, role: ev.role, ...fields, createdDate: ev.date, updatedDate: ev.date}));
        break;
      }
      case 'profile.update': {
        const old = this.#profiles.get(ev.profileId);
        if (!old) throw new Error('PROFILE_MISSING');
        const fields = normalizeProfileFields(ev.fields);
        this.#profiles.set(old.id, Object.freeze({...old, ...fields, updatedDate: ev.date}));
        break;
      }
      case 'guarantor.link': {
        const cust = this.#profiles.get(ev.customerId);
        const guar = this.#profiles.get(ev.guarantorId);
        if (!cust || cust.role !== 'customer') throw new Error('CUSTOMER_MISSING');
        if (!guar || guar.role !== 'guarantor') throw new Error('GUARANTOR_MISSING');
        const set = this.#links.get(cust.id) ?? new Set<string>();
        set.add(guar.id);
        this.#links.set(cust.id, set);
        break;
      }
      case 'guarantor.unlink': {
        this.#links.get(ev.customerId)?.delete(ev.guarantorId);
        break;
      }
      case 'loan.open': {
        this.#assertOpenDate(ev.date);
        const accId = assertIdentifier(ev.accountId, 100);
        if (this.#loans.has(accId)) throw new Error('LOAN_EXISTS');
        const cust = this.#profiles.get(ev.customerId);
        if (!cust || cust.role !== 'customer') throw new Error('CUSTOMER_MISSING');
        const principal = money(ev.principal);
        if (principal <= 0n) throw new RangeError('PRINCIPAL_POSITIVE');
        const tl = new PrincipalTimeline(principal, ev.date.slice(0, 7), ev.terms);
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        this.#journal.append(
          {id: ev.id, date: ev.date, postings: [{account: `L:${accId}:principal`, debit: principal, credit: 0n}, {account: fund, debit: 0n, credit: principal}]},
          this.#journal.revision
        );
        this.#loans.set(accId, {
          id: accId,
          customerId: cust.id,
          label: ev.label.trim().slice(0, 80) || `कर्ज ${accId}`,
          startDate: ev.date,
          timeline: tl,
          compoundEnabled: ev.compoundEnabled,
          sourceUdhaariId: null,
          principal,
          wallet: 0n,
          lateFeeDue: 0n,
          interestDay: typeof ev.interestDay === 'number' && Number.isInteger(ev.interestDay) && ev.interestDay >= 0 && ev.interestDay <= 31 ? ev.interestDay : 0,
          lateFeePerDay: ev.lateFeePerDay !== undefined && money(ev.lateFeePerDay) >= 0n ? ev.lateFeePerDay : 0n,
          status: 'active',
          duesByMonth: new Map(),
          compoundedMonths: new Set(),
          receipts: [{id: ev.id, date: ev.date, accountId: accId, kind: 'disbursement', amount: principal, medium: ev.medium, split: null, note: ev.label}]
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.principal_change': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const amount = money(ev.amount);
        if (amount <= 0n) throw new RangeError('AMOUNT');
        if (ev.changeKind === 'reduce' && amount > loan.principal) throw new Error('PRINCIPAL_EXCEEDS_BALANCE');
        loan.timeline.append({id: ev.id, month: ev.effectiveMonth, kind: ev.changeKind, amount}, loan.timeline.revision);
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        const postings = ev.changeKind === 'add'
          ? [{account: `L:${loan.id}:principal`, debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}]
          : [{account: fund, debit: amount, credit: 0n}, {account: `L:${loan.id}:principal`, debit: 0n, credit: amount}];
        this.#journal.append({id: ev.id, date: ev.date, postings}, this.#journal.revision);
        loan.principal = money(loan.principal + (ev.changeKind === 'add' ? amount : -amount));
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: ev.changeKind === 'add' ? 'principal_add' : 'principal_reduce',
          amount,
          medium: ev.medium,
          split: null,
          note: ev.note
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.terms_change': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        loan.timeline.append({id: ev.id, month: ev.effectiveMonth, kind: 'terms', terms: ev.terms}, loan.timeline.revision);
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.assess': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        daysInMonth(ev.month);
        if (loan.duesByMonth.has(ev.month)) throw new Error('ALREADY_ASSESSED');
        const mv = loan.timeline.view(ev.month);
        const interest = mv.interest;
        if (interest > 0n) {
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:interest`, debit: interest, credit: 0n}, {account: 'income:interest', debit: 0n, credit: interest}]},
            this.#journal.revision
          );
        }
        loan.duesByMonth.set(ev.month, interest);
        loan.receipts.push({id: ev.id, date: ev.date, accountId: loan.id, kind: 'assess', amount: interest, medium: 'noncash', split: null, note: `${ev.month} व्याज आकारणी`});
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.payment': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const amount = money(ev.amount);
        if (amount <= 0n) throw new RangeError('AMOUNT');
        const curYm = ev.date.slice(0, 7);
        const currentInterest = loan.duesByMonth.get(curYm) ?? 0n;
        let pastDue = 0n;
        for (const [ym, due] of loan.duesByMonth.entries()) {
          if (ym < curYm) pastDue = money(pastDue + due);
        }
        const split = allocatePaymentAmount(
          amount,
          {lateFee: loan.lateFeeDue, pastDue, currentInterest, principal: loan.principal},
          ev.allocationOrder
        );
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        const postings: {account: string; debit: bigint; credit: bigint}[] = [{account: fund, debit: amount, credit: 0n}];
        const totalInt = money(split.pastDue + split.currentInterest);
        if (split.lateFee > 0n) postings.push({account: `L:${loan.id}:latefee`, debit: 0n, credit: split.lateFee});
        if (totalInt > 0n) postings.push({account: `L:${loan.id}:interest`, debit: 0n, credit: totalInt});
        if (split.principal > 0n) postings.push({account: `L:${loan.id}:principal`, debit: 0n, credit: split.principal});
        if (split.advanceWallet > 0n) postings.push({account: `L:${loan.id}:wallet`, debit: 0n, credit: split.advanceWallet});
        this.#journal.append({id: ev.id, date: ev.date, postings}, this.#journal.revision);

        let remPast = split.pastDue;
        for (const ym of [...loan.duesByMonth.keys()].sort()) {
          if (ym >= curYm || remPast === 0n) break;
          const d = loan.duesByMonth.get(ym) ?? 0n;
          const take = remPast < d ? remPast : d;
          loan.duesByMonth.set(ym, d - take);
          remPast -= take;
        }
        if (split.currentInterest > 0n) {
          loan.duesByMonth.set(curYm, currentInterest - split.currentInterest);
        }
        if (split.principal > 0n) {
          loan.principal = money(loan.principal - split.principal);
          loan.timeline.append({id: `${ev.id}_pr`, month: curYm, kind: 'reduce', amount: split.principal}, loan.timeline.revision);
        }
        if (split.lateFee > 0n) loan.lateFeeDue = money(loan.lateFeeDue - split.lateFee);
        loan.wallet = money(loan.wallet + split.advanceWallet);
        loan.receipts.push({id: ev.id, date: ev.date, accountId: loan.id, kind: 'payment', amount, medium: ev.medium, split, note: ev.note});
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.wallet_apply': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const amount = money(ev.amount);
        const totalDue = this.#loanTotalDue(loan);
        if (amount <= 0n || amount > loan.wallet || amount > totalDue) throw new RangeError('WALLET_APPLY_INVALID');
        this.#journal.append(
          {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:wallet`, debit: amount, credit: 0n}, {account: `L:${loan.id}:interest`, debit: 0n, credit: amount}]},
          this.#journal.revision
        );
        let rem = amount;
        for (const ym of [...loan.duesByMonth.keys()].sort()) {
          if (rem === 0n) break;
          const d = loan.duesByMonth.get(ym) ?? 0n;
          const take = rem < d ? rem : d;
          loan.duesByMonth.set(ym, d - take);
          rem -= take;
        }
        loan.wallet = money(loan.wallet - amount);
        loan.receipts.push({id: ev.id, date: ev.date, accountId: loan.id, kind: 'wallet_apply', amount, medium: 'noncash', split: null, note: ev.note});
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.compound': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        if (!loan.compoundEnabled) throw new Error('COMPOUND_DISABLED');
        daysInMonth(ev.month);
        if (loan.compoundedMonths.has(ev.month)) throw new Error('ALREADY_COMPOUNDED');
        let cap = 0n;
        for (const [ym, due] of loan.duesByMonth.entries()) {
          if (ym < ev.month && due > 0n) {
            cap = money(cap + due);
            loan.duesByMonth.set(ym, 0n);
          }
        }
        if (cap === 0n) throw new Error('NOTHING_TO_COMPOUND');
        this.#journal.append(
          {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:principal`, debit: cap, credit: 0n}, {account: `L:${loan.id}:interest`, debit: 0n, credit: cap}]},
          this.#journal.revision
        );
        loan.principal = money(loan.principal + cap);
        loan.timeline.append({id: `${ev.id}_cmp`, month: ev.month, kind: 'add', amount: cap}, loan.timeline.revision);
        loan.compoundedMonths.add(ev.month);
        loan.receipts.push({id: ev.id, date: ev.date, accountId: loan.id, kind: 'compound', amount: cap, medium: 'noncash', split: null, note: `${ev.month} चक्रवाढ व्याज`});
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.status': {
        const loan = this.#loans.get(ev.accountId);
        if (!loan) throw new Error('LOAN_MISSING');
        if (ev.action === 'close' || ev.action === 'recycle') {
          if (loan.principal !== 0n || this.#loanTotalDue(loan) !== 0n || loan.lateFeeDue !== 0n || loan.wallet !== 0n) {
            throw new Error('ACCOUNT_NONZERO_BALANCE');
          }
          const hasPendingPromise = [...this.#promises.values()].some(
            p => p.accountId === loan.id && p.status === 'pending'
          );
          if (hasPendingPromise) throw new Error('PENDING_PROMISE_EXISTS');
          loan.status = ev.action === 'close' ? 'closed' : 'recycled';
        } else if (ev.action === 'reopen' || ev.action === 'restore') {
          if (loan.status === 'converted') throw new Error('ACCOUNT_CONVERTED');
          loan.status = 'active';
        }
        break;
      }
      case 'udhaari.open': {
        this.#assertOpenDate(ev.date);
        const accId = assertIdentifier(ev.accountId, 100);
        if (this.#udhaaris.has(accId)) throw new Error('UDHAARI_EXISTS');
        const cust = this.#profiles.get(ev.customerId);
        if (!cust || cust.role !== 'customer') throw new Error('CUSTOMER_MISSING');
        const amount = money(ev.amount);
        if (amount <= 0n) throw new RangeError('AMOUNT');
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        this.#journal.append(
          {id: ev.id, date: ev.date, postings: [{account: `U:${accId}`, debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}]},
          this.#journal.revision
        );
        this.#udhaaris.set(accId, {
          id: accId,
          customerId: cust.id,
          label: ev.label.trim().slice(0, 80) || `उधारी ${accId}`,
          openDate: ev.date,
          original: amount,
          given: amount,
          repaid: 0n,
          converted: 0n,
          destinations: [],
          note: ev.note.trim().slice(0, 240),
          receipts: [{id: ev.id, date: ev.date, accountId: accId, kind: 'udhaari_open', amount, medium: ev.medium, split: null, note: ev.note}]
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'udhaari.topup':
      case 'udhaari.repay': {
        this.#assertOpenDate(ev.date);
        const u = this.#udhaaris.get(ev.accountId);
        if (!u) throw new Error('UDHAARI_MISSING');
        const outstanding = money(u.given - u.repaid - u.converted);
        if (outstanding === 0n && u.converted > 0n && u.repaid === 0n) throw new Error('UDHAARI_CONVERTED');
        const amount = money(ev.amount);
        if (amount <= 0n) throw new RangeError('AMOUNT');
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        if (ev.kind === 'udhaari.repay') {
          if (amount > outstanding) throw new Error('REPAY_EXCESS');
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: fund, debit: amount, credit: 0n}, {account: `U:${u.id}`, debit: 0n, credit: amount}]},
            this.#journal.revision
          );
          u.repaid = money(u.repaid + amount);
          u.receipts.push({id: ev.id, date: ev.date, accountId: u.id, kind: 'udhaari_repay', amount, medium: ev.medium, split: null, note: ev.note});
        } else {
          // Top-up allowed even after full payoff while preserving original amount!
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: `U:${u.id}`, debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}]},
            this.#journal.revision
          );
          u.given = money(u.given + amount);
          u.receipts.push({id: ev.id, date: ev.date, accountId: u.id, kind: 'udhaari_topup', amount, medium: ev.medium, split: null, note: ev.note});
        }
        this.#lastDate = ev.date;
        break;
      }
      case 'udhaari.convert': {
        this.#assertOpenDate(ev.date);
        const u = this.#udhaaris.get(ev.accountId);
        if (!u) throw new Error('UDHAARI_MISSING');
        const destId = assertIdentifier(ev.destinationLoanId, 100);
        if (this.#loans.has(destId)) throw new Error('LOAN_EXISTS');
        const outstanding = money(u.given - u.repaid - u.converted);
        const amount = money(ev.amount);
        if (amount <= 0n || amount > outstanding) throw new Error('CONVERT_AMOUNT_INVALID');
        if (!ev.partial && amount !== outstanding) throw new Error('FULL_CONVERSION_REQUIRED');
        const hasPendingPromise = [...this.#promises.values()].some(
          p => p.accountId === u.id && p.status === 'pending'
        );
        if (!ev.partial && hasPendingPromise) throw new Error('PENDING_PROMISE_EXISTS');

        const tl = new PrincipalTimeline(amount, ev.date.slice(0, 7), ev.terms);
        // Single atomic non-cash double-entry transfer: Debit new loan principal, Credit Udhaari
        this.#journal.append(
          {id: ev.id, date: ev.date, postings: [{account: `L:${destId}:principal`, debit: amount, credit: 0n}, {account: `U:${u.id}`, debit: 0n, credit: amount}]},
          this.#journal.revision
        );
        u.converted = money(u.converted + amount);
        u.destinations.push(destId);
        const convReceipt: ReceiptRecord = {
          id: ev.id,
          date: ev.date,
          accountId: u.id,
          kind: 'udhaari_convert',
          amount,
          medium: 'noncash',
          split: null,
          note: `उधारी -> कर्ज (${destId})`
        };
        u.receipts.push(convReceipt);
        this.#loans.set(destId, {
          id: destId,
          customerId: u.customerId,
          label: ev.destinationLabel.trim().slice(0, 80) || `रूपांतरित कर्ज ${destId}`,
          startDate: ev.date,
          timeline: tl,
          compoundEnabled: ev.compoundEnabled,
          sourceUdhaariId: u.id,
          principal: amount,
          wallet: 0n,
          lateFeeDue: 0n,
          interestDay: 0,
          lateFeePerDay: 0n,
          status: 'active',
          duesByMonth: new Map(),
          compoundedMonths: new Set(),
          receipts: [{...convReceipt, accountId: destId}]
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'promise.create': {
        const pid = assertIdentifier(ev.promiseId, 100);
        if (this.#promises.has(pid)) throw new Error('PROMISE_EXISTS');
        if (!this.#profiles.has(ev.customerId)) throw new Error('CUSTOMER_MISSING');
        calendarDay(ev.dueDate);
        if (money(ev.expectedAmount) < 0n) throw new RangeError('AMOUNT');
        this.#promises.set(pid, Object.freeze({
          id: pid,
          customerId: ev.customerId,
          accountId: ev.accountId,
          createdDate: ev.date,
          dueDate: ev.dueDate,
          expectedAmount: ev.expectedAmount,
          status: 'pending',
          note: ev.note.trim().slice(0, 240)
        }));
        break;
      }
      case 'promise.reschedule': {
        const old = this.#promises.get(ev.promiseId);
        if (!old) throw new Error('PROMISE_MISSING');
        calendarDay(ev.dueDate);
        this.#promises.set(old.id, Object.freeze({...old, dueDate: ev.dueDate, status: 'pending', note: ev.note.trim().slice(0, 240) || old.note}));
        break;
      }
      case 'promise.status': {
        const old = this.#promises.get(ev.promiseId);
        if (!old) throw new Error('PROMISE_MISSING');
        this.#promises.set(old.id, Object.freeze({...old, status: ev.status, note: ev.note.trim().slice(0, 240) || old.note}));
        break;
      }
      case 'cashbook.entry': {
        this.#assertOpenDate(ev.date);
        const amount = money(ev.amount);
        if (amount <= 0n) throw new RangeError('AMOUNT');
        const category = ev.category.trim().slice(0, 60) || ev.classification;
        const note = ev.note.trim().slice(0, 240);
        const fund = ev.medium === 'cash' ? 'cash' : 'bank';
        let postings: {account: string; debit: bigint; credit: bigint}[];
        switch (ev.classification) {
          case 'expense':
            postings = [{account: 'expense:general', debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}];
            break;
          case 'income':
            postings = [{account: fund, debit: amount, credit: 0n}, {account: 'income:other', debit: 0n, credit: amount}];
            break;
          case 'capital_in':
            postings = [{account: fund, debit: amount, credit: 0n}, {account: 'equity:capital', debit: 0n, credit: amount}];
            break;
          case 'capital_out':
            postings = [{account: 'equity:capital', debit: amount, credit: 0n}, {account: fund, debit: 0n, credit: amount}];
            break;
          case 'opening_balance':
            postings = [{account: fund, debit: amount, credit: 0n}, {account: 'equity:opening', debit: 0n, credit: amount}];
            break;
          case 'transfer_cash_to_bank':
            postings = [{account: 'bank', debit: amount, credit: 0n}, {account: 'cash', debit: 0n, credit: amount}];
            break;
          case 'transfer_bank_to_cash':
            postings = [{account: 'cash', debit: amount, credit: 0n}, {account: 'bank', debit: 0n, credit: amount}];
            break;
          default:
            throw new RangeError('CASHBOOK_CLASSIFICATION');
        }
        this.#journal.append({id: ev.id, date: ev.date, postings}, this.#journal.revision);
        this.#cashbook.set(ev.id, Object.freeze({
          id: ev.id,
          date: ev.date,
          classification: ev.classification,
          medium: ev.medium,
          amount,
          category,
          note,
          correctedBy: null
        }));
        this.#lastDate = ev.date;
        break;
      }
      case 'cashbook.void': {
        this.#assertOpenDate(ev.date);
        if (ev.reason !== 'entry-error-no-funds-moved') throw new RangeError('VOID_REASON');
        const target = this.#cashbook.get(ev.targetId);
        if (!target) throw new Error('CASHBOOK_TARGET_MISSING');
        if (target.correctedBy !== null) throw new Error('ALREADY_CORRECTED');
        if (target.date !== ev.date) throw new Error('SAME_DAY_VOID_ONLY');
        const origEntry = this.#journal.entries().find(e => e.id === target.id);
        if (!origEntry) throw new Error('JOURNAL_TARGET_MISSING');
        this.#journal.append(
          {
            id: ev.id,
            date: ev.date,
            postings: origEntry.postings.map(p => ({account: p.account, debit: p.credit, credit: p.debit}))
          },
          this.#journal.revision
        );
        this.#cashbook.set(target.id, Object.freeze({...target, correctedBy: ev.id}));
        this.#lastDate = ev.date;
        break;
      }
      case 'business.profile': {
        this.#businessProfile = Object.freeze({
          name: ev.profile.name.trim().slice(0, 120) || 'व्याज हिशोब वही',
          ownerName: (ev.profile.ownerName ?? '').trim().slice(0, 120),
          address: ev.profile.address.trim().slice(0, 240),
          upiId: ev.profile.upiId.trim().slice(0, 120),
          selfWaNumber: ev.profile.selfWaNumber.replace(/[^0-9]/g, '').slice(0, 15),
          defaultRate: (ev.profile.defaultRate ?? '2').trim().slice(0, 12) || '2',
          autoCashbookLink: Boolean(ev.profile.autoCashbookLink)
        });
        break;
      }
      case 'loan.manual_due': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        daysInMonth(ev.month);
        const amt = money(ev.amount);
        if (amt <= 0n) throw new RangeError('AMOUNT');
        const curDue = loan.duesByMonth.get(ev.month) ?? 0n;
        if (ev.action === 'add') {
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:interest`, debit: amt, credit: 0n}, {account: 'income:interest', debit: 0n, credit: amt}]},
            this.#journal.revision
          );
          loan.duesByMonth.set(ev.month, money(curDue + amt));
        } else {
          if (amt > curDue) throw new Error('MANUAL_DUE_REMOVE_EXCESS');
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: 'income:interest', debit: amt, credit: 0n}, {account: `L:${loan.id}:interest`, debit: 0n, credit: amt}]},
            this.#journal.revision
          );
          loan.duesByMonth.set(ev.month, money(curDue - amt));
        }
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: 'manual_due',
          amount: amt,
          medium: 'noncash',
          split: null,
          note: `${ev.month} मॅन्युअल बाकी (${ev.action === 'add' ? '+' : '-'}) ${ev.note}`.trim()
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.late_fee': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const amt = money(ev.amount);
        if (amt <= 0n) throw new RangeError('AMOUNT');
        if (ev.action === 'assess') {
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:latefee`, debit: amt, credit: 0n}, {account: 'income:latefee', debit: 0n, credit: amt}]},
            this.#journal.revision
          );
          loan.lateFeeDue = money(loan.lateFeeDue + amt);
        } else {
          if (amt > loan.lateFeeDue) throw new Error('LATE_FEE_WAIVE_EXCESS');
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: 'income:latefee', debit: amt, credit: 0n}, {account: `L:${loan.id}:latefee`, debit: 0n, credit: amt}]},
            this.#journal.revision
          );
          loan.lateFeeDue = money(loan.lateFeeDue - amt);
        }
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: 'late_fee',
          amount: amt,
          medium: 'noncash',
          split: null,
          note: `${ev.action === 'assess' ? 'विलंब दंड आकारणी' : 'विलंब दंड माफी (Waiver)'} ${ev.note}`.trim()
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.receipt_correct': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const reason = ev.reason.trim().slice(0, 200);
        if (!reason) throw new RangeError('CORRECTION_REASON_REQUIRED');
        const orig = loan.receipts.find(r => r.id === ev.targetReceiptId && r.kind === 'payment');
        if (!orig || orig.reversed || orig.medium === 'noncash') throw new Error('RECEIPT_NOT_CORRECTABLE');
        if (this.#lockedThrough !== null && orig.date.slice(0, 7) <= this.#lockedThrough) throw new Error('MONTH_LOCKED');
        const newAmt = money(ev.newAmount);
        if (newAmt < 0n) throw new RangeError('AMOUNT');
        // Effective previous amount accounts for prior corrections targeting the same receipt
        let prevAmt = orig.amount;
        for (const r of loan.receipts) {
          if (r.kind === 'receipt_correct' && r.targetReceiptId === orig.id) {
            prevAmt = money(prevAmt + r.amount);
          }
        }
        const delta = money(newAmt - prevAmt);
        if (delta === 0n) throw new Error('CORRECTION_ZERO_DELTA');
        const fund = orig.medium === 'cash' ? 'cash' : 'bank';
        const curYm = ev.date.slice(0, 7);
        if (delta > 0n) {
          const totalDue = this.#loanTotalDue(loan);
          const toInt = delta < totalDue ? delta : totalDue;
          const toWallet = money(delta - toInt);
          const postings: {account: string; debit: bigint; credit: bigint}[] = [{account: fund, debit: delta, credit: 0n}];
          if (toInt > 0n) postings.push({account: `L:${loan.id}:interest`, debit: 0n, credit: toInt});
          if (toWallet > 0n) postings.push({account: `L:${loan.id}:wallet`, debit: 0n, credit: toWallet});
          this.#journal.append({id: ev.id, date: ev.date, postings}, this.#journal.revision);
          let rem = toInt;
          for (const ym of [...loan.duesByMonth.keys()].sort()) {
            if (rem === 0n) break;
            const d = loan.duesByMonth.get(ym) ?? 0n;
            const take = rem < d ? rem : d;
            loan.duesByMonth.set(ym, money(d - take));
            rem = money(rem - take);
          }
          loan.wallet = money(loan.wallet + toWallet);
        } else {
          const refundAmt = -delta;
          this.#journal.append(
            {id: ev.id, date: ev.date, postings: [{account: `L:${loan.id}:interest`, debit: refundAmt, credit: 0n}, {account: fund, debit: 0n, credit: refundAmt}]},
            this.#journal.revision
          );
          loan.duesByMonth.set(curYm, money((loan.duesByMonth.get(curYm) ?? 0n) + refundAmt));
        }
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: 'receipt_correct',
          amount: delta,
          medium: orig.medium,
          split: null,
          targetReceiptId: orig.id,
          note: `पावती दुरुस्ती (${orig.id}): ${reason}`
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.reset_month_payment': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        daysInMonth(ev.month);
        if (this.#lockedThrough !== null && ev.month <= this.#lockedThrough) throw new Error('MONTH_LOCKED');
        const reason = ev.reason.trim().slice(0, 200) || 'महिन्याची जमा रीसेट';
        const targets = loan.receipts.filter(
          r => r.date.slice(0, 7) === ev.month && (r.kind === 'payment' || r.kind === 'wallet_apply') && !r.reversed
        );
        if (targets.length === 0) throw new Error('NO_PAYMENTS_TO_RESET');

        let idx = 0;
        for (const r of targets) {
          idx++;
          const origEntry = this.#journal.entries().find(e => e.id === r.id);
          if (!origEntry) throw new Error('JOURNAL_ENTRY_MISSING');
          // Post exact inverse double-entry
          this.#journal.append(
            {
              id: `${ev.id}_${idx}`,
              date: ev.date,
              postings: origEntry.postings.map(p => ({account: p.account, debit: p.credit, credit: p.debit}))
            },
            this.#journal.revision
          );
          if (r.kind === 'wallet_apply') {
            loan.wallet = money(loan.wallet + r.amount);
            loan.duesByMonth.set(ev.month, money((loan.duesByMonth.get(ev.month) ?? 0n) + r.amount));
          } else if (r.split) {
            const intRestored = money(r.split.pastDue + r.split.currentInterest);
            if (intRestored > 0n) {
              loan.duesByMonth.set(ev.month, money((loan.duesByMonth.get(ev.month) ?? 0n) + intRestored));
            }
            if (r.split.lateFee > 0n) loan.lateFeeDue = money(loan.lateFeeDue + r.split.lateFee);
            if (r.split.principal > 0n) {
              loan.principal = money(loan.principal + r.split.principal);
              loan.timeline.append({id: `${ev.id}_pr_${idx}`, month: ev.month, kind: 'add', amount: r.split.principal}, loan.timeline.revision);
            }
            if (r.split.advanceWallet > 0n) {
              if (r.split.advanceWallet > loan.wallet) throw new Error('WALLET_ALREADY_CONSUMED');
              loan.wallet = money(loan.wallet - r.split.advanceWallet);
            }
          }
          // Mark original receipt as reversed while preserving immutable audit history
          const rPos = loan.receipts.indexOf(r);
          if (rPos !== -1) loan.receipts[rPos] = Object.freeze({...r, reversed: true});
        }
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: 'payment_reset',
          amount: targets.reduce((s, x) => money(s + x.amount), 0n),
          medium: 'noncash',
          split: null,
          note: `${ev.month} रीसेट (${targets.length} नोंदी): ${reason}`
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'loan.settle': {
        this.#assertOpenDate(ev.date);
        const loan = this.#loans.get(ev.accountId);
        if (!loan || loan.status !== 'active') throw new Error('LOAN_NOT_ACTIVE');
        const hasPendingPromise = [...this.#promises.values()].some(
          p => p.accountId === loan.id && p.status === 'pending'
        );
        if (hasPendingPromise) throw new Error('PENDING_PROMISE_EXISTS');

        const extraInt = money(ev.interestAccrued);
        const waiver = money(ev.waiver);
        const walletUsed = money(ev.walletApplied);
        const cashPaid = money(ev.cashCollected);
        if (extraInt < 0n || waiver < 0n || walletUsed < 0n || cashPaid < 0n) throw new RangeError('AMOUNT');
        if (walletUsed > loan.wallet) throw new Error('WALLET_INSUFFICIENT');
        if (walletUsed !== loan.wallet) throw new Error('CLEAR_FULL_WALLET_ON_SETTLE');
        if (cashPaid > 0n && ev.medium === 'none') throw new RangeError('SETTLE_MEDIUM_REQUIRED');

        const existingDue = this.#loanTotalDue(loan);
        const totalInterest = money(existingDue + extraInt);
        const gross = money(loan.principal + totalInterest + loan.lateFeeDue);
        if (gross <= 0n) throw new Error('NOTHING_TO_SETTLE');
        if (money(waiver + walletUsed + cashPaid) !== gross) throw new Error('SETTLEMENT_UNBALANCED');

        // Step 1: Post any closing accrued interest so interest receivable reflects exact total
        if (extraInt > 0n) {
          this.#journal.append(
            {id: `${ev.id}_accr`, date: ev.date, postings: [{account: `L:${loan.id}:interest`, debit: extraInt, credit: 0n}, {account: 'income:interest', debit: 0n, credit: extraInt}]},
            this.#journal.revision
          );
        }

        // Step 2: Single atomic balanced settlement journal entry zeroing principal, interest, lateFee & wallet
        const postings: {account: string; debit: bigint; credit: bigint}[] = [];
        if (cashPaid > 0n) {
          const fund = ev.medium === 'cash' ? 'cash' : 'bank';
          postings.push({account: fund, debit: cashPaid, credit: 0n});
        }
        if (walletUsed > 0n) postings.push({account: `L:${loan.id}:wallet`, debit: walletUsed, credit: 0n});
        if (waiver > 0n) postings.push({account: 'expense:waiver', debit: waiver, credit: 0n});
        if (loan.principal > 0n) postings.push({account: `L:${loan.id}:principal`, debit: 0n, credit: loan.principal});
        if (totalInterest > 0n) postings.push({account: `L:${loan.id}:interest`, debit: 0n, credit: totalInterest});
        if (loan.lateFeeDue > 0n) postings.push({account: `L:${loan.id}:latefee`, debit: 0n, credit: loan.lateFeeDue});

        this.#journal.append({id: ev.id, date: ev.date, postings}, this.#journal.revision);

        loan.principal = 0n;
        loan.wallet = 0n;
        loan.lateFeeDue = 0n;
        for (const ym of loan.duesByMonth.keys()) loan.duesByMonth.set(ym, 0n);
        loan.status = 'closed';
        loan.receipts.push({
          id: ev.id,
          date: ev.date,
          accountId: loan.id,
          kind: 'settlement',
          amount: cashPaid,
          medium: cashPaid > 0n ? (ev.medium as PaymentMedium) : 'noncash',
          split: null,
          note: `खाते बंद सेटलमेंट (${ev.proration})${waiver > 0n ? ` · Waiver ₹${waiver / 100n}` : ''}: ${ev.note}`.trim()
        });
        this.#lastDate = ev.date;
        break;
      }
      case 'document.attach': {
        const docId = assertIdentifier(ev.docId, 100);
        if (this.#documents.has(docId)) throw new Error('DOC_EXISTS');
        if (!this.#profiles.has(ev.customerId)) throw new Error('CUSTOMER_MISSING');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(ev.mime)) throw new RangeError('DOC_MIME');
        if (!ev.dataBase64 || ev.dataBase64.length > 96_000 || !/^[A-Za-z0-9+/=]+$/.test(ev.dataBase64)) {
          throw new RangeError('DOC_SIZE_OR_BASE64');
        }
        this.#documents.set(docId, Object.freeze({
          docId,
          customerId: ev.customerId,
          name: ev.name.trim().slice(0, 80) || 'कागदपत्र',
          mime: ev.mime,
          dataBase64: ev.dataBase64,
          uploadedDate: ev.date,
          removed: false
        }));
        break;
      }
      case 'document.remove':
      case 'document.restore': {
        const old = this.#documents.get(ev.docId);
        if (!old || old.customerId !== ev.customerId) throw new Error('DOC_MISSING');
        this.#documents.set(old.docId, Object.freeze({...old, removed: ev.kind === 'document.remove'}));
        break;
      }
      case 'period.lock': {
        daysInMonth(ev.throughMonth);
        if (this.#lockedThrough !== null && ev.throughMonth < this.#lockedThrough) throw new Error('LOCK_REWIND');
        this.#lockedThrough = ev.throughMonth;
        for (const loan of this.#loans.values()) {
          if (ev.throughMonth >= loan.timeline.startMonth) {
            loan.timeline.lockThrough(ev.throughMonth, loan.timeline.revision);
          }
        }
        this.#journal.closeMonth(ev.throughMonth, this.#journal.revision);
        break;
      }
    }

    this.#wires.push(wire);
    this.#events.push(ev);
    this.#byId.set(ev.id, wire);
  }

  #loanTotalDue(loan: InternalLoan): bigint {
    let sum = 0n;
    for (const v of loan.duesByMonth.values()) sum = money(sum + v);
    return sum;
  }

  #toLoanView(loan: InternalLoan, month: string): LoanAccountView {
    const viewMonth = month >= loan.timeline.startMonth ? month : loan.timeline.startMonth;
    const mv = loan.timeline.view(viewMonth);
    let pastDue = 0n;
    let totalDue = 0n;
    for (const [ym, d] of loan.duesByMonth.entries()) {
      totalDue = money(totalDue + d);
      if (ym < month) pastDue = money(pastDue + d);
    }
    return Object.freeze({
      id: loan.id,
      customerId: loan.customerId,
      label: loan.label,
      startDate: loan.startDate,
      originalPrincipal: loan.timeline.original,
      currentPrincipal: loan.principal,
      currentInterestRate: mv.terms,
      monthlyInterestEstimate: mv.interest,
      totalInterestDue: totalDue,
      pastDueInterest: pastDue,
      currentMonthDue: loan.duesByMonth.get(month) ?? 0n,
      currentMonthAssessed: loan.duesByMonth.has(month),
      lateFeeDue: loan.lateFeeDue,
      interestDay: loan.interestDay,
      lateFeePerDay: loan.lateFeePerDay,
      wallet: loan.wallet,
      compoundEnabled: loan.compoundEnabled,
      status: loan.status,
      sourceUdhaariId: loan.sourceUdhaariId,
      receipts: Object.freeze([...loan.receipts])
    });
  }

  #toUdhaariView(u: InternalUdhaari): UdhaariAccountView {
    const outstanding = money(u.given - u.repaid - u.converted);
    const status: UdhaariAccountView['status'] =
      outstanding === 0n && u.converted > 0n && u.repaid === 0n
        ? 'converted'
        : outstanding === 0n
          ? 'paid'
          : u.repaid > 0n || u.converted > 0n
            ? 'partial'
            : 'pending';
    return Object.freeze({
      id: u.id,
      customerId: u.customerId,
      label: u.label,
      openDate: u.openDate,
      original: u.original,
      given: u.given,
      repaid: u.repaid,
      converted: u.converted,
      outstanding,
      destinations: Object.freeze([...u.destinations]),
      status,
      note: u.note,
      receipts: Object.freeze([...u.receipts])
    });
  }

  // Independent journal-to-subledger integrity verification.
  reconcile(): Readonly<{ok: boolean; checkedAccounts: number; trialDebit: bigint; trialCredit: bigint; mismatches: readonly string[]}> {
    const mismatches: string[] = [];
    for (const loan of this.#loans.values()) {
      if (this.#journal.balance(`L:${loan.id}:principal`) !== loan.principal) mismatches.push(`L:${loan.id}:principal`);
      if (this.#journal.balance(`L:${loan.id}:interest`) !== this.#loanTotalDue(loan)) mismatches.push(`L:${loan.id}:interest`);
      if (this.#journal.balance(`L:${loan.id}:latefee`) !== loan.lateFeeDue) mismatches.push(`L:${loan.id}:latefee`);
      if (this.#journal.balance(`L:${loan.id}:wallet`) !== -loan.wallet) mismatches.push(`L:${loan.id}:wallet`);
    }
    for (const u of this.#udhaaris.values()) {
      const out = money(u.given - u.repaid - u.converted);
      if (this.#journal.balance(`U:${u.id}`) !== out) mismatches.push(`U:${u.id}`);
    }
    let trialDebit = 0n;
    let trialCredit = 0n;
    for (const entry of this.#journal.entries()) {
      for (const p of entry.postings) {
        trialDebit = money(trialDebit + p.debit);
        trialCredit = money(trialCredit + p.credit);
      }
    }
    if (trialDebit !== trialCredit) mismatches.push('TRIAL_BALANCE');
    return Object.freeze({
      ok: mismatches.length === 0,
      checkedAccounts: this.#loans.size + this.#udhaaris.size,
      trialDebit,
      trialCredit,
      mismatches: Object.freeze(mismatches)
    });
  }

  viewAt(asOfDate: string): BusinessLedger {
    calendarDay(asOfDate);
    const prefix: string[] = [];
    for (let i = 0; i < this.#events.length; i++) {
      if (this.#events[i]!.date <= asOfDate) prefix.push(this.#wires[i]!);
    }
    return BusinessLedger.restore(this.#owner, prefix);
  }

  listProfiles(filters: {role?: ProfileRole | 'all'; query?: string; jobType?: JobType | 'all'} = {}): readonly ProfileRecord[] {
    const role = filters.role ?? 'all';
    const jobType = filters.jobType ?? 'all';
    const query = filters.query ?? '';
    return Object.freeze(
      [...this.#profiles.values()]
        .filter(p => (role === 'all' || p.role === role) && (jobType === 'all' || p.jobType === jobType))
        .filter(p => matchesSmartQuery(query, [p.name, p.mobile, p.companyDept, p.note, p.guarantorText, p.extraGuarantorsText]))
        .sort((a, b) => a.name.localeCompare(b.name, 'mr') || a.id.localeCompare(b.id))
    );
  }

  getCustomer360(customerId: string, month: string): Customer360View | null {
    const profile = this.#profiles.get(customerId);
    if (!profile) return null;
    const guarantorIds = [...(this.#links.get(customerId) ?? [])];
    const linkedGuarantors = guarantorIds.map(id => this.#profiles.get(id)).filter((p): p is ProfileRecord => Boolean(p));
    const loans = [...this.#loans.values()].filter(l => l.customerId === customerId).map(l => this.#toLoanView(l, month));
    const udhaaris = [...this.#udhaaris.values()].filter(u => u.customerId === customerId).map(u => this.#toUdhaariView(u));
    const promises = [...this.#promises.values()]
      .filter(p => p.customerId === customerId)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    let totalLoanPrincipal = 0n;
    let totalInterestDue = 0n;
    let totalWallet = 0n;
    for (const l of loans) {
      totalLoanPrincipal = money(totalLoanPrincipal + l.currentPrincipal);
      totalInterestDue = money(totalInterestDue + l.totalInterestDue);
      totalWallet = money(totalWallet + l.wallet);
    }
    let totalUdhaariOutstanding = 0n;
    for (const u of udhaaris) totalUdhaariOutstanding = money(totalUdhaariOutstanding + u.outstanding);

    return Object.freeze({
      profile,
      linkedGuarantors: Object.freeze(linkedGuarantors),
      loans: Object.freeze(loans),
      udhaaris: Object.freeze(udhaaris),
      promises: Object.freeze(promises),
      totalLoanPrincipal,
      totalInterestDue,
      totalWallet,
      totalUdhaariOutstanding
    });
  }

  #cached<T>(key: string, compute: () => T): T {
    const full = `${this.revision}|${key}`;
    if (this.#projCache.has(full)) return this.#projCache.get(full) as T;
    if (this.#projCache.size > 64) this.#projCache.clear();
    const val = compute();
    this.#projCache.set(full, val);
    return val;
  }

  listAllLoans(month: string): readonly (LoanAccountView & {readonly customerName: string; readonly customerMobile: string})[] {
    return this.#cached(`loans:${month}`, () =>
      Object.freeze(
        [...this.#loans.values()].map(l => {
          const cust = this.#profiles.get(l.customerId);
          return Object.freeze({
            ...this.#toLoanView(l, month),
            customerName: cust?.name ?? l.customerId,
            customerMobile: cust?.mobile ?? ''
          });
        })
      )
    );
  }

  listAllUdhaaris(): readonly (UdhaariAccountView & {readonly customerName: string; readonly customerMobile: string})[] {
    return Object.freeze(
      [...this.#udhaaris.values()].map(u => {
        const cust = this.#profiles.get(u.customerId);
        return Object.freeze({
          ...this.#toUdhaariView(u),
          customerName: cust?.name ?? u.customerId,
          customerMobile: cust?.mobile ?? ''
        });
      })
    );
  }

  dashboardSummary(asOfDate: string, month: string) {
    calendarDay(asOfDate);
    return this.#cached(`dash:${asOfDate}:${month}`, () => {
    const tomorrow = shiftIsoDate(asOfDate, 1);
    let totalLoanPrincipal = 0n;
    let totalInterestDue = 0n;
    let totalWallet = 0n;
    let activeLoans = 0;
    for (const l of this.#loans.values()) {
      if (l.status === 'active') activeLoans++;
      totalLoanPrincipal = money(totalLoanPrincipal + l.principal);
      totalInterestDue = money(totalInterestDue + this.#loanTotalDue(l));
      totalWallet = money(totalWallet + l.wallet);
    }
    let totalUdhaariOutstanding = 0n;
    let activeUdhaaris = 0;
    for (const u of this.#udhaaris.values()) {
      const out = money(u.given - u.repaid - u.converted);
      if (out > 0n) activeUdhaaris++;
      totalUdhaariOutstanding = money(totalUdhaariOutstanding + out);
    }

    const pendingPromises = [...this.#promises.values()].filter(p => p.status === 'pending');
    const overduePromises = pendingPromises.filter(p => p.dueDate < asOfDate);
    const todayPromises = pendingPromises.filter(p => p.dueDate === asOfDate);
    const tomorrowPromises = pendingPromises.filter(p => p.dueDate === tomorrow);

    return Object.freeze({
      asOfDate,
      month,
      revision: this.revision,
      customersCount: [...this.#profiles.values()].filter(p => p.role === 'customer').length,
      guarantorsCount: [...this.#profiles.values()].filter(p => p.role === 'guarantor').length,
      activeLoans,
      activeUdhaaris,
      totalLoanPrincipal,
      totalInterestDue,
      totalWallet,
      totalUdhaariOutstanding,
      cashNet: this.#journal.balance('cash'),
      bankNet: this.#journal.balance('bank'),
      overdueCount: overduePromises.length,
      todayCount: todayPromises.length,
      tomorrowCount: tomorrowPromises.length,
      alerts: Object.freeze([...overduePromises, ...todayPromises, ...tomorrowPromises].map(p => ({
        ...p,
        customerName: this.#profiles.get(p.customerId)?.name ?? p.customerId
      })))
    });
    });
  }

  dayLedger(date: string) {
    calendarDay(date);
    const rows: DayLedgerRow[] = [];
    let incoming = 0n;
    let outgoing = 0n;
    let noncash = 0n;

    const pushReceipts = (customerId: string, receipts: readonly ReceiptRecord[]) => {
      const customerName = this.#profiles.get(customerId)?.name ?? customerId;
      for (const r of receipts) {
        if (r.date !== date) continue;
        let inc = 0n;
        let out = 0n;
        let nc = 0n;
        if (r.medium === 'noncash') {
          nc = r.amount;
        } else if (r.kind === 'payment' || r.kind === 'principal_reduce' || r.kind === 'udhaari_repay' || r.kind === 'settlement') {
          inc = r.amount;
        } else {
          out = r.amount;
        }
        incoming = money(incoming + inc);
        outgoing = money(outgoing + out);
        noncash = money(noncash + nc);
        rows.push(Object.freeze({
          id: r.id,
          date: r.date,
          customerId,
          customerName,
          accountId: r.accountId,
          kind: r.kind,
          medium: r.medium,
          incoming: inc,
          outgoing: out,
          noncash: nc,
          note: r.note
        }));
      }
    };

    const seenConvertIds = new Set<string>();
    for (const l of this.#loans.values()) {
      pushReceipts(l.customerId, l.receipts.filter(r => r.kind !== 'udhaari_convert'));
    }
    for (const u of this.#udhaaris.values()) {
      pushReceipts(u.customerId, u.receipts.filter(r => {
        if (r.kind === 'udhaari_convert') {
          if (seenConvertIds.has(r.id)) return false;
          seenConvertIds.add(r.id);
        }
        return true;
      }));
    }

    for (const cb of this.#cashbook.values()) {
      if (cb.date !== date) continue;
      const isTransfer = cb.classification === 'transfer_cash_to_bank' || cb.classification === 'transfer_bank_to_cash';
      const isIn = cb.classification === 'income' || cb.classification === 'capital_in' || cb.classification === 'opening_balance';
      const isVoided = cb.correctedBy !== null;
      const inc = !isVoided && !isTransfer && isIn ? cb.amount : 0n;
      const out = !isVoided && !isTransfer && !isIn ? cb.amount : 0n;
      const nc = isTransfer || isVoided ? cb.amount : 0n;
      incoming = money(incoming + inc);
      outgoing = money(outgoing + out);
      noncash = money(noncash + nc);
      rows.push(Object.freeze({
        id: cb.id,
        date: cb.date,
        customerId: null,
        customerName: `कॅशबुक (${cb.category})`,
        accountId: null,
        kind: isVoided ? 'cashbook_void' : 'cashbook',
        medium: isTransfer ? 'noncash' : cb.medium,
        incoming: inc,
        outgoing: out,
        noncash: nc,
        note: isVoided ? `${cb.note} [रद्द/Void]` : cb.note
      }));
    }

    return Object.freeze({
      date,
      incoming,
      outgoing,
      net: money(incoming - outgoing),
      noncash,
      rows: Object.freeze(rows)
    });
  }

  businessProfile(): BusinessProfileSettings {
    return this.#businessProfile;
  }

  cashbookSummary(from: string, to: string): CashbookSummaryView {
    const startDay = calendarDay(from);
    const endDay = calendarDay(to);
    if (endDay < startDay) throw new RangeError('DATE_RANGE');

    let cashOpening = 0n;
    let cashIn = 0n;
    let cashOut = 0n;
    let bankOpening = 0n;
    let bankIn = 0n;
    let bankOut = 0n;
    let trialDebit = 0n;
    let trialCredit = 0n;

    for (const e of this.#journal.entries()) {
      const d = calendarDay(e.date);
      for (const p of e.postings) {
        trialDebit = money(trialDebit + p.debit);
        trialCredit = money(trialCredit + p.credit);
        if (p.account === 'cash') {
          if (d < startDay) cashOpening = money(cashOpening + p.debit - p.credit);
          else if (d <= endDay) {
            cashIn = money(cashIn + p.debit);
            cashOut = money(cashOut + p.credit);
          }
        } else if (p.account === 'bank') {
          if (d < startDay) bankOpening = money(bankOpening + p.debit - p.credit);
          else if (d <= endDay) {
            bankIn = money(bankIn + p.debit);
            bankOut = money(bankOut + p.credit);
          }
        }
      }
    }

    let totalExpense = 0n;
    let totalOtherIncome = 0n;
    let capitalNet = 0n;
    let transferVolume = 0n;
    const entries: CashbookRecord[] = [];

    for (const cb of this.#cashbook.values()) {
      if (cb.date < from || cb.date > to) continue;
      entries.push(cb);
      if (cb.correctedBy !== null) continue;
      if (cb.classification === 'expense') totalExpense = money(totalExpense + cb.amount);
      else if (cb.classification === 'income') totalOtherIncome = money(totalOtherIncome + cb.amount);
      else if (cb.classification === 'capital_in' || cb.classification === 'opening_balance') capitalNet = money(capitalNet + cb.amount);
      else if (cb.classification === 'capital_out') capitalNet = money(capitalNet - cb.amount);
      else transferVolume = money(transferVolume + cb.amount);
    }

    return Object.freeze({
      from,
      to,
      cashOpening,
      cashIn,
      cashOut,
      cashClosing: money(cashOpening + cashIn - cashOut),
      bankOpening,
      bankIn,
      bankOut,
      bankClosing: money(bankOpening + bankIn - bankOut),
      totalExpense,
      totalOtherIncome,
      capitalNet,
      transferVolume,
      trialDebit,
      trialCredit,
      trialBalanced: trialDebit === trialCredit,
      entries: Object.freeze(entries.reverse())
    });
  }

  // Returns raw bank postings for bank statement reconciliation (excludes voided cashbook pairs).
  bankPostingsInRange(from: string, to: string): readonly Readonly<{id: string; date: string; direction: 'in' | 'out'; amount: bigint}>[] {
    calendarDay(from);
    calendarDay(to);
    const voidedIds = new Set<string>();
    for (const cb of this.#cashbook.values()) {
      if (cb.correctedBy !== null) {
        voidedIds.add(cb.id);
        voidedIds.add(cb.correctedBy);
      }
    }
    const out: Readonly<{id: string; date: string; direction: 'in' | 'out'; amount: bigint}>[] = [];
    for (const e of this.#journal.entries()) {
      if (e.date < from || e.date > to || voidedIds.has(e.id)) continue;
      for (const p of e.postings) {
        if (p.account !== 'bank') continue;
        if (p.debit > 0n) out.push(Object.freeze({id: e.id, date: e.date, direction: 'in', amount: p.debit}));
        if (p.credit > 0n) out.push(Object.freeze({id: e.id, date: e.date, direction: 'out', amount: p.credit}));
      }
    }
    return Object.freeze(out);
  }

  monthNotesView(month: string): MonthNotesView {
    daysInMonth(month);
    const rows: MonthNotesRow[] = [];
    const counts: Record<MonthNotesRow['bucket'], number> = {
      newAccounts: 0,
      principalAndCompound: 0,
      interestAndPayments: 0,
      udhaari: 0,
      cashbook: 0
    };
    let totalIncoming = 0n;
    let totalOutgoing = 0n;
    let totalNoncash = 0n;

    const add = (row: MonthNotesRow) => {
      counts[row.bucket]++;
      totalIncoming = money(totalIncoming + row.incoming);
      totalOutgoing = money(totalOutgoing + row.outgoing);
      totalNoncash = money(totalNoncash + row.noncash);
      rows.push(Object.freeze(row));
    };

    const seenConvert = new Set<string>();
    for (const loan of this.#loans.values()) {
      const custName = this.#profiles.get(loan.customerId)?.name ?? loan.customerId;
      for (const r of loan.receipts) {
        if (r.date.slice(0, 7) !== month) continue;
        if (r.kind === 'udhaari_convert') continue;
        if (r.kind === 'disbursement') {
          add({id: r.id, date: r.date, bucket: 'newAccounts', customerName: custName, accountId: loan.id, kindLabel: 'नवीन कर्ज', medium: r.medium, amount: r.amount, incoming: 0n, outgoing: r.amount, noncash: 0n, note: r.note});
        } else if (r.kind === 'principal_add') {
          add({id: r.id, date: r.date, bucket: 'principalAndCompound', customerName: custName, accountId: loan.id, kindLabel: 'मुद्दल वाढ', medium: r.medium, amount: r.amount, incoming: 0n, outgoing: r.amount, noncash: 0n, note: r.note});
        } else if (r.kind === 'principal_reduce') {
          add({id: r.id, date: r.date, bucket: 'principalAndCompound', customerName: custName, accountId: loan.id, kindLabel: 'मुद्दल परतफेड', medium: r.medium, amount: r.amount, incoming: r.amount, outgoing: 0n, noncash: 0n, note: r.note});
        } else if (r.kind === 'compound') {
          add({id: r.id, date: r.date, bucket: 'principalAndCompound', customerName: custName, accountId: loan.id, kindLabel: 'चक्रवाढ व्याज', medium: 'noncash', amount: r.amount, incoming: 0n, outgoing: 0n, noncash: r.amount, note: r.note});
        } else if (r.kind === 'payment') {
          add({id: r.id, date: r.date, bucket: 'interestAndPayments', customerName: custName, accountId: loan.id, kindLabel: 'व्याज / वसुली', medium: r.medium, amount: r.amount, incoming: r.amount, outgoing: 0n, noncash: 0n, note: r.note});
        } else if (r.kind === 'wallet_apply' || r.kind === 'assess') {
          add({id: r.id, date: r.date, bucket: 'interestAndPayments', customerName: custName, accountId: loan.id, kindLabel: r.kind === 'assess' ? 'व्याज आकारणी' : 'वॉलेट समायोजन', medium: 'noncash', amount: r.amount, incoming: 0n, outgoing: 0n, noncash: r.amount, note: r.note});
        }
      }
    }

    for (const u of this.#udhaaris.values()) {
      const custName = this.#profiles.get(u.customerId)?.name ?? u.customerId;
      for (const r of u.receipts) {
        if (r.date.slice(0, 7) !== month) continue;
        if (r.kind === 'udhaari_convert') {
          if (seenConvert.has(r.id)) continue;
          seenConvert.add(r.id);
          add({id: r.id, date: r.date, bucket: 'udhaari', customerName: custName, accountId: u.id, kindLabel: 'उधारी -> कर्ज', medium: 'noncash', amount: r.amount, incoming: 0n, outgoing: 0n, noncash: r.amount, note: r.note});
        } else if (r.kind === 'udhaari_repay') {
          add({id: r.id, date: r.date, bucket: 'udhaari', customerName: custName, accountId: u.id, kindLabel: 'उधारी परतफेड', medium: r.medium, amount: r.amount, incoming: r.amount, outgoing: 0n, noncash: 0n, note: r.note});
        } else {
          add({id: r.id, date: r.date, bucket: 'udhaari', customerName: custName, accountId: u.id, kindLabel: r.kind === 'udhaari_open' ? 'नवीन उधारी' : 'अतिरिक्त उधारी', medium: r.medium, amount: r.amount, incoming: 0n, outgoing: r.amount, noncash: 0n, note: r.note});
        }
      }
    }

    for (const cb of this.#cashbook.values()) {
      if (cb.date.slice(0, 7) !== month || cb.correctedBy !== null) continue;
      const isTransfer = cb.classification === 'transfer_cash_to_bank' || cb.classification === 'transfer_bank_to_cash';
      const isIn = cb.classification === 'income' || cb.classification === 'capital_in' || cb.classification === 'opening_balance';
      add({
        id: cb.id,
        date: cb.date,
        bucket: 'cashbook',
        customerName: cb.category,
        accountId: null,
        kindLabel: cb.classification,
        medium: isTransfer ? 'noncash' : cb.medium,
        amount: cb.amount,
        incoming: !isTransfer && isIn ? cb.amount : 0n,
        outgoing: !isTransfer && !isIn ? cb.amount : 0n,
        noncash: isTransfer ? cb.amount : 0n,
        note: cb.note
      });
    }

    rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return Object.freeze({
      month,
      locked: this.#lockedThrough !== null && month <= this.#lockedThrough,
      counts: Object.freeze(counts),
      totalIncoming,
      totalOutgoing,
      totalNoncash,
      netLiquid: money(totalIncoming - totalOutgoing),
      rows: Object.freeze(rows)
    });
  }

  // 13-Column Master Monthly Report (canonical historical cutoff at month end).
  masterMonthlyReport(month: string): MasterMonthlyReport {
    const dim = daysInMonth(month);
    return this.#cached(`master:${month}`, () => {
    const asOfDate = `${month}-${String(dim).padStart(2, '0')}`;
    const snap = this.viewAt(asOfDate);
    const rows: MasterReportRow[] = [];

    let tOrig = 0n;
    let tCur = 0n;
    let tPaid = 0n;
    let tPast = 0n;
    let tDue = 0n;
    let tWallet = 0n;
    let tUdhaari = 0n;
    let tScopedNet = 0n;

    const guarantorNameOf = (customerId: string): string => {
      const linked = [...(snap.#links.get(customerId) ?? [])]
        .map(gid => snap.#profiles.get(gid)?.name)
        .filter((x): x is string => Boolean(x));
      if (linked.length > 0) return linked.join(', ');
      return snap.#profiles.get(customerId)?.guarantorText ?? '';
    };

    const nextPromiseOf = (customerId: string, accountId: string): string => {
      const p = [...snap.#promises.values()]
        .filter(x => x.customerId === customerId && x.status === 'pending' && (x.accountId === accountId || x.accountId === null))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      return p ? p.dueDate : '-';
    };

    for (const loan of snap.#loans.values()) {
      const cust = snap.#profiles.get(loan.customerId);
      const view = snap.#toLoanView(loan, month);
      let paidInMonth = 0n;
      let cashNet = 0n;
      for (const r of loan.receipts) {
        if (r.date.slice(0, 7) === month && r.kind === 'payment' && r.split) {
          paidInMonth = money(paidInMonth + r.split.pastDue + r.split.currentInterest);
        }
        if (r.medium !== 'noncash') {
          if (r.kind === 'payment' || r.kind === 'principal_reduce') cashNet = money(cashNet + r.amount);
          else if (r.kind === 'disbursement' || r.kind === 'principal_add') cashNet = money(cashNet - r.amount);
        }
      }
      const rateWhole = view.currentInterestRate.rate / 10000n;
      const rateFrac = Number(view.currentInterestRate.rate % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
      const rateStr = `${rateWhole}${rateFrac ? '.' + rateFrac : ''}% (${view.currentInterestRate.method === 'flat' ? 'F' : 'R'})`;

      tOrig = money(tOrig + view.originalPrincipal);
      tCur = money(tCur + view.currentPrincipal);
      tPaid = money(tPaid + paidInMonth);
      tPast = money(tPast + view.pastDueInterest);
      tDue = money(tDue + view.totalInterestDue);
      tWallet = money(tWallet + view.wallet);
      tScopedNet = money(tScopedNet + cashNet);

      rows.push(Object.freeze({
        customerId: loan.customerId,
        accountId: loan.id,
        accountType: 'loan',
        customerName: cust?.name ?? loan.customerId,
        mobile: cust?.mobile ?? '',
        guarantor: guarantorNameOf(loan.customerId),
        originalPrincipal: view.originalPrincipal,
        currentPrincipal: view.currentPrincipal,
        rateDisplay: rateStr,
        interestPaidInMonth: paidInMonth,
        pastDue: view.pastDueInterest,
        totalDue: view.totalInterestDue,
        promiseDisplay: nextPromiseOf(loan.customerId, loan.id),
        wallet: view.wallet,
        udhaariOutstanding: 0n,
        cashbookNet: cashNet
      }));
    }

    for (const u of snap.#udhaaris.values()) {
      const cust = snap.#profiles.get(u.customerId);
      const view = snap.#toUdhaariView(u);
      let cashNet = 0n;
      for (const r of u.receipts) {
        if (r.medium !== 'noncash') {
          if (r.kind === 'udhaari_repay') cashNet = money(cashNet + r.amount);
          else if (r.kind === 'udhaari_open' || r.kind === 'udhaari_topup') cashNet = money(cashNet - r.amount);
        }
      }
      tUdhaari = money(tUdhaari + view.outstanding);
      tScopedNet = money(tScopedNet + cashNet);
      rows.push(Object.freeze({
        customerId: u.customerId,
        accountId: u.id,
        accountType: 'udhaari',
        customerName: `${cust?.name ?? u.customerId} (उधारी)`,
        mobile: cust?.mobile ?? '',
        guarantor: guarantorNameOf(u.customerId),
        originalPrincipal: view.original,
        currentPrincipal: 0n,
        rateDisplay: 'उधारी (0%)',
        interestPaidInMonth: 0n,
        pastDue: 0n,
        totalDue: 0n,
        promiseDisplay: nextPromiseOf(u.customerId, u.id),
        wallet: 0n,
        udhaariOutstanding: view.outstanding,
        cashbookNet: cashNet
      }));
    }

    rows.sort((a, b) => a.customerName.localeCompare(b.customerName, 'mr') || a.accountId.localeCompare(b.accountId));
    const journalLiquidNet = money(snap.#journal.balance('cash') + snap.#journal.balance('bank'));
    const unallocatedCashbookNet = money(journalLiquidNet - tScopedNet);

    return Object.freeze({
      month,
      asOfDate,
      businessName: snap.#businessProfile.name,
      rows: Object.freeze(rows),
      totals: Object.freeze({
        originalPrincipal: tOrig,
        currentPrincipal: tCur,
        interestPaidInMonth: tPaid,
        pastDue: tPast,
        totalDue: tDue,
        wallet: tWallet,
        udhaariOutstanding: tUdhaari,
        scopedCashbookNet: tScopedNet,
        unallocatedCashbookNet,
        journalLiquidNet
      }),
      trialBalanced: snap.reconcile().ok
    });
    });
  }

  annualSummary(year: string): AnnualReportView {
    if (!/^[0-9]{4}$/.test(year)) throw new RangeError('YEAR_FORMAT');
    const rows: AnnualMonthRow[] = [];
    let tAssessed = 0n;
    let tCollected = 0n;
    let tOtherInc = 0n;
    let tExpense = 0n;
    let tIn = 0n;
    let tOut = 0n;

    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${String(m).padStart(2, '0')}`;
      const dim = daysInMonth(ym);
      const from = `${ym}-01`;
      const to = `${ym}-${String(dim).padStart(2, '0')}`;
      let assessed = 0n;
      let collected = 0n;
      for (const l of this.#loans.values()) {
        for (const r of l.receipts) {
          if (r.date.slice(0, 7) !== ym) continue;
          if (r.kind === 'assess') assessed = money(assessed + r.amount);
          if (r.kind === 'payment' && r.split) {
            collected = money(collected + r.split.pastDue + r.split.currentInterest);
          }
        }
      }
      const cb = this.cashbookSummary(from, to);
      const liquidIn = money(cb.cashIn + cb.bankIn);
      const liquidOut = money(cb.cashOut + cb.bankOut);
      const netLiquid = money(liquidIn - liquidOut);
      tAssessed = money(tAssessed + assessed);
      tCollected = money(tCollected + collected);
      tOtherInc = money(tOtherInc + cb.totalOtherIncome);
      tExpense = money(tExpense + cb.totalExpense);
      tIn = money(tIn + liquidIn);
      tOut = money(tOut + liquidOut);

      rows.push(Object.freeze({
        month: ym,
        interestAssessed: assessed,
        interestCollected: collected,
        otherIncome: cb.totalOtherIncome,
        expense: cb.totalExpense,
        liquidIn,
        liquidOut,
        netLiquid
      }));
    }

    return Object.freeze({
      year,
      rows: Object.freeze(rows),
      totals: Object.freeze({
        interestAssessed: tAssessed,
        interestCollected: tCollected,
        otherIncome: tOtherInc,
        expense: tExpense,
        liquidIn: tIn,
        liquidOut: tOut,
        netLiquid: money(tIn - tOut)
      })
    });
  }

  listDocuments(customerId: string, includeRemoved = false): readonly DocumentRecord[] {
    return Object.freeze(
      [...this.#documents.values()].filter(d => d.customerId === customerId && (includeRemoved || !d.removed))
    );
  }

  listRecycledItems(): readonly RecycledItemView[] {
    const out: RecycledItemView[] = [];
    for (const l of this.#loans.values()) {
      if (l.status === 'recycled' || l.status === 'closed') {
        out.push(Object.freeze({
          kind: 'loan',
          id: l.id,
          customerId: l.customerId,
          customerName: this.#profiles.get(l.customerId)?.name ?? l.customerId,
          label: l.label,
          status: l.status
        }));
      }
    }
    for (const d of this.#documents.values()) {
      if (d.removed) {
        out.push(Object.freeze({
          kind: 'document',
          id: d.docId,
          customerId: d.customerId,
          customerName: this.#profiles.get(d.customerId)?.name ?? d.customerId,
          label: d.name,
          status: 'removed'
        }));
      }
    }
    return Object.freeze(out);
  }

  listAuditLogs(limit = 120): readonly AuditLogRow[] {
    const labels: Record<BusinessEvent['kind'], string> = {
      'profile.create': 'नवीन प्रोफाइल',
      'profile.update': 'प्रोफाइल बदल',
      'guarantor.link': 'जामीनदार जोडला',
      'guarantor.unlink': 'जामीनदार वेगळा',
      'loan.open': 'नवीन कर्ज खाते',
      'loan.principal_change': 'मुद्दल बदल',
      'loan.terms_change': 'व्याज दर / अटी बदल',
      'loan.assess': 'मासिक व्याज आकारणी',
      'loan.payment': 'व्याज / मुद्दल वसुली',
      'loan.wallet_apply': 'वॉलेट समायोजन (Non-cash)',
      'loan.compound': 'चक्रवाढ व्याज (Non-cash)',
      'loan.status': 'खाते स्थिती बदल',
      'loan.manual_due': 'मॅन्युअल बाकी बदल',
      'loan.late_fee': 'विलंब दंड / माफी',
      'loan.receipt_correct': 'पावती दुरुस्ती',
      'loan.reset_month_payment': 'महिना वसुली रीसेट',
      'loan.settle': 'खाते बंद सेटलमेंट',
      'udhaari.open': 'नवीन उधारी',
      'udhaari.topup': 'अतिरिक्त उधारी (Top-up)',
      'udhaari.repay': 'उधारी परतफेड',
      'udhaari.convert': 'उधारी -> कर्ज रूपांतरण',
      'promise.create': 'नवीन वायदा',
      'promise.reschedule': 'वायदा बदल',
      'promise.status': 'वायदा स्थिती',
      'cashbook.entry': 'कॅशबुक नोंद',
      'cashbook.void': 'कॅशबुक रद्द (Void)',
      'business.profile': 'व्यवसाय प्रोफाइल अपडेट',
      'document.attach': 'कागदपत्र जोडले',
      'document.remove': 'कागदपत्र Recycle Bin',
      'document.restore': 'कागदपत्र Restore',
      'period.lock': 'महिना लॉक (Period Lock)'
    };
    return Object.freeze(
      this.#events
        .slice()
        .reverse()
        .slice(0, limit)
        .map(ev => {
          const detailParts: string[] = [];
          if ('accountId' in ev && ev.accountId) detailParts.push(`खाते: ${ev.accountId}`);
          if ('profileId' in ev && ev.profileId) detailParts.push(`ID: ${ev.profileId}`);
          if ('throughMonth' in ev) detailParts.push(`महिना: ${ev.throughMonth}`);
          if ('note' in ev && ev.note) detailParts.push(ev.note);
          if ('reason' in ev && ev.reason) detailParts.push(ev.reason);
          return Object.freeze({
            id: ev.id,
            date: ev.date,
            kind: ev.kind,
            labelMr: labels[ev.kind],
            detail: detailParts.join(' · ') || ev.id
          });
        })
    );
  }

  // Dual-Ring Split Dashboard Breakdown & 1-Click Drilldown Categories (BigInt exact)
  dashboardSplitBreakdown(month: string) {
    daysInMonth(month);
    return this.#cached(`split:${month}`, () => {
    let expectedInterest = 0n;
    let collectedInterest = 0n;
    let currentPending = 0n;
    let pastPending = 0n;
    let lateFeeTotal = 0n;

    const fullPaid: (LoanAccountView & {customerName: string})[] = [];
    const partial: (LoanAccountView & {customerName: string})[] = [];
    const unpaid: (LoanAccountView & {customerName: string})[] = [];
    const zeroInterest: (LoanAccountView & {customerName: string})[] = [];
    const withPastDue: (LoanAccountView & {customerName: string})[] = [];

    for (const loan of this.#loans.values()) {
      if (loan.status !== 'active') continue;
      const view = this.#toLoanView(loan, month);
      const item = Object.freeze({...view, customerName: this.#profiles.get(loan.customerId)?.name ?? loan.customerId});

      let paidInMonth = 0n;
      for (const r of loan.receipts) {
        if (r.date.slice(0, 7) === month && r.kind === 'payment' && !r.reversed && r.split) {
          paidInMonth = money(paidInMonth + r.split.currentInterest + r.split.pastDue);
        }
      }

      expectedInterest = money(expectedInterest + view.monthlyInterestEstimate);
      collectedInterest = money(collectedInterest + paidInMonth);
      currentPending = money(currentPending + view.currentMonthDue);
      pastPending = money(pastPending + view.pastDueInterest);
      lateFeeTotal = money(lateFeeTotal + view.lateFeeDue);

      if (view.pastDueInterest > 0n) withPastDue.push(item);
      if (view.monthlyInterestEstimate === 0n) {
        zeroInterest.push(item);
      } else if (view.currentMonthAssessed && view.currentMonthDue === 0n) {
        fullPaid.push(item);
      } else if (paidInMonth > 0n) {
        partial.push(item);
      } else {
        unpaid.push(item);
      }
    }

    const totalDue = money(currentPending + pastPending + lateFeeTotal);
    const collectionPct = expectedInterest > 0n
      ? Math.min(100, Number((collectedInterest * 100n) / expectedInterest))
      : 0;
    const pastSharePct = totalDue > 0n
      ? Math.min(100, Number((pastPending * 100n) / totalDue))
      : 0;

    return Object.freeze({
      month,
      expectedInterest,
      collectedInterest,
      currentPending,
      pastPending,
      lateFeeTotal,
      totalDue,
      collectionPct,
      pastSharePct,
      groups: Object.freeze({
        fullPaid: Object.freeze(fullPaid),
        partial: Object.freeze(partial),
        unpaid: Object.freeze(unpaid),
        zeroInterest: Object.freeze(zeroInterest),
        withPastDue: Object.freeze(withPastDue)
      })
    });
    });
  }

  // 1-Click 1st-of-Month Bulk Monthly Interest Assessment Planner
  // Strictly idempotent: deterministic ID, skips locked periods, closed loans, future-opened loans & already assessed loans.
  buildBulkAssessEvents(month: string, date: string): readonly BusinessEvent[] {
    daysInMonth(month);
    calendarDay(date);
    if (this.#lockedThrough !== null && (month <= this.#lockedThrough || date.slice(0, 7) <= this.#lockedThrough)) {
      return Object.freeze([]);
    }
    const events: BusinessEvent[] = [];
    for (const loan of this.#loans.values()) {
      if (loan.status !== 'active') continue;
      if (loan.startDate.slice(0, 7) > month) continue;
      if (loan.duesByMonth.has(month)) continue;
      events.push(Object.freeze({
        kind: 'loan.assess' as const,
        id: `bulk_as_${month}_${loan.id}`,
        date,
        accountId: loan.id,
        month
      }));
    }
    return Object.freeze(events);
  }
}
