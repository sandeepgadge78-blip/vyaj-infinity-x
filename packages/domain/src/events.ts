// Immutable canonical business event schemas and BigInt-safe wire serialization.
// Never uses floating-point numbers for money or rates.

import {
  assertIdentifier,
  calendarDay,
  daysInMonth,
  decodePaise,
  encodePaise,
  type AllocationOrder,
  type InterestMethod,
  type PaymentMedium,
  type Period,
  type Terms
} from '@vyaj/financial-core';

export type ProfileRole = 'customer' | 'guarantor';
export type JobType = '' | 'govt' | 'private' | 'business' | 'other';
export type AccountStatus = 'active' | 'closed' | 'recycled' | 'converted';
export type PromiseStatus = 'pending' | 'completed' | 'cancelled';
export type CashbookClassification =
  | 'expense'
  | 'income'
  | 'capital_in'
  | 'capital_out'
  | 'opening_balance'
  | 'transfer_cash_to_bank'
  | 'transfer_bank_to_cash';

export interface BusinessProfileSettings {
  readonly name: string;
  readonly ownerName?: string;
  readonly address: string;
  readonly upiId: string;
  readonly selfWaNumber: string;
  readonly defaultRate?: string;
  readonly autoCashbookLink?: boolean;
}

export interface ProfileFields {
  readonly name: string;
  readonly mobile: string;
  readonly jobType: JobType;
  readonly companyDept: string;
  readonly retirementDate: string;
  readonly note: string;
  readonly guarantorText: string;
  readonly extraGuarantorsText: string;
}

export type BusinessEvent =
  | Readonly<{
      kind: 'profile.create';
      id: string;
      date: string;
      profileId: string;
      role: ProfileRole;
      fields: ProfileFields;
    }>
  | Readonly<{
      kind: 'profile.update';
      id: string;
      date: string;
      profileId: string;
      fields: ProfileFields;
    }>
  | Readonly<{
      kind: 'guarantor.link' | 'guarantor.unlink';
      id: string;
      date: string;
      customerId: string;
      guarantorId: string;
      accountId: string | null;
    }>
  | Readonly<{
      kind: 'loan.open';
      id: string;
      date: string;
      accountId: string;
      customerId: string;
      label: string;
      principal: bigint;
      terms: Terms;
      medium: PaymentMedium;
      compoundEnabled: boolean;
      interestDay?: number;
      lateFeePerDay?: bigint;
    }>
  | Readonly<{
      kind: 'loan.principal_change';
      id: string;
      date: string;
      accountId: string;
      effectiveMonth: string;
      changeKind: 'add' | 'reduce';
      amount: bigint;
      medium: PaymentMedium;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.terms_change';
      id: string;
      date: string;
      accountId: string;
      effectiveMonth: string;
      terms: Terms;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.assess';
      id: string;
      date: string;
      accountId: string;
      month: string;
    }>
  | Readonly<{
      kind: 'loan.payment';
      id: string;
      date: string;
      accountId: string;
      amount: bigint;
      medium: PaymentMedium;
      allocationOrder: AllocationOrder;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.wallet_apply';
      id: string;
      date: string;
      accountId: string;
      amount: bigint;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.compound';
      id: string;
      date: string;
      accountId: string;
      month: string;
    }>
  | Readonly<{
      kind: 'loan.status';
      id: string;
      date: string;
      accountId: string;
      action: 'close' | 'reopen' | 'recycle' | 'restore';
      note: string;
    }>
  | Readonly<{
      kind: 'udhaari.open';
      id: string;
      date: string;
      accountId: string;
      customerId: string;
      label: string;
      amount: bigint;
      medium: PaymentMedium;
      note: string;
    }>
  | Readonly<{
      kind: 'udhaari.topup' | 'udhaari.repay';
      id: string;
      date: string;
      accountId: string;
      amount: bigint;
      medium: PaymentMedium;
      note: string;
    }>
  | Readonly<{
      kind: 'udhaari.convert';
      id: string;
      date: string;
      accountId: string;
      destinationLoanId: string;
      destinationLabel: string;
      amount: bigint;
      partial: boolean;
      terms: Terms;
      compoundEnabled: boolean;
    }>
  | Readonly<{
      kind: 'promise.create';
      id: string;
      date: string;
      promiseId: string;
      customerId: string;
      accountId: string | null;
      dueDate: string;
      expectedAmount: bigint;
      note: string;
    }>
  | Readonly<{
      kind: 'promise.reschedule';
      id: string;
      date: string;
      promiseId: string;
      dueDate: string;
      note: string;
    }>
  | Readonly<{
      kind: 'promise.status';
      id: string;
      date: string;
      promiseId: string;
      status: PromiseStatus;
      note: string;
    }>
  | Readonly<{
      kind: 'cashbook.entry';
      id: string;
      date: string;
      classification: CashbookClassification;
      medium: PaymentMedium;
      amount: bigint;
      category: string;
      note: string;
    }>
  | Readonly<{
      kind: 'cashbook.void';
      id: string;
      date: string;
      targetId: string;
      reason: 'entry-error-no-funds-moved';
    }>
  | Readonly<{
      kind: 'business.profile';
      id: string;
      date: string;
      profile: BusinessProfileSettings;
    }>
  | Readonly<{
      kind: 'loan.manual_due';
      id: string;
      date: string;
      accountId: string;
      month: string;
      action: 'add' | 'remove';
      amount: bigint;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.late_fee';
      id: string;
      date: string;
      accountId: string;
      action: 'assess' | 'waive';
      amount: bigint;
      note: string;
    }>
  | Readonly<{
      kind: 'loan.receipt_correct';
      id: string;
      date: string;
      accountId: string;
      targetReceiptId: string;
      newAmount: bigint;
      reason: string;
    }>
  | Readonly<{
      kind: 'loan.reset_month_payment';
      id: string;
      date: string;
      accountId: string;
      month: string;
      reason: string;
    }>
  | Readonly<{
      kind: 'loan.settle';
      id: string;
      date: string;
      accountId: string;
      proration: 'pro-rata' | 'full-month';
      interestAccrued: bigint;
      waiver: bigint;
      walletApplied: bigint;
      cashCollected: bigint;
      medium: PaymentMedium | 'none';
      note: string;
    }>
  | Readonly<{
      kind: 'document.attach';
      id: string;
      date: string;
      docId: string;
      customerId: string;
      name: string;
      mime: 'image/jpeg' | 'image/png' | 'image/webp';
      dataBase64: string;
    }>
  | Readonly<{
      kind: 'document.remove' | 'document.restore';
      id: string;
      date: string;
      docId: string;
      customerId: string;
    }>
  | Readonly<{
      kind: 'period.lock';
      id: string;
      date: string;
      throughMonth: string;
    }>;

export function todayIstIso(nowMs = Date.now()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return fmt.format(new Date(nowMs));
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const day = calendarDay(iso);
  return new Date((day + deltaDays) * 86400000).toISOString().slice(0, 10);
}

export function newStableId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${assertIdentifier(prefix, 24)}_${hex}`;
}

export function sanitizeMobile(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length > 15) throw new RangeError('MOBILE_TOO_LONG');
  return digits;
}

export function normalizeProfileFields(input: ProfileFields): ProfileFields {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new RangeError('PROFILE_NAME_REQUIRED');
  const mobile = sanitizeMobile(input.mobile);
  const jobTypes: readonly JobType[] = ['', 'govt', 'private', 'business', 'other'];
  if (!jobTypes.includes(input.jobType)) throw new RangeError('JOB_TYPE');
  const retirementDate = input.retirementDate.trim();
  if (retirementDate !== '') calendarDay(retirementDate);
  return Object.freeze({
    name,
    mobile,
    jobType: input.jobType,
    companyDept: input.companyDept.trim().slice(0, 120),
    retirementDate,
    note: input.note.trim().slice(0, 500),
    guarantorText: input.guarantorText.trim().slice(0, 120),
    extraGuarantorsText: input.extraGuarantorsText.trim().slice(0, 240)
  });
}

// BigInt-safe canonical JSON wire codec (uses {$bi:"..."} tagged objects, never JS Number).
function serializeValue(val: unknown): unknown {
  if (typeof val === 'bigint') return {$bi: encodePaise(val)};
  if (Array.isArray(val)) return val.map(serializeValue);
  if (val !== null && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      out[key] = serializeValue((val as Record<string, unknown>)[key]);
    }
    return out;
  }
  return val;
}

function deserializeValue(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(deserializeValue);
  if (val !== null && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 1 && keys[0] === '$bi' && typeof obj['$bi'] === 'string') {
      return decodePaise(obj['$bi']);
    }
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        throw new RangeError('EVENT_WIRE_FORBIDDEN_KEY');
      }
      out[k] = deserializeValue(obj[k]);
    }
    return out;
  }
  return val;
}

export function encodeBusinessEvent(event: BusinessEvent): string {
  assertIdentifier(event.id, 128);
  calendarDay(event.date);
  if (event.kind === 'loan.assess') daysInMonth(event.month);
  if (event.kind === 'loan.compound') daysInMonth(event.month);
  if (event.kind === 'loan.principal_change' || event.kind === 'loan.terms_change') {
    daysInMonth(event.effectiveMonth);
  }
  if (event.kind === 'loan.manual_due' || event.kind === 'loan.reset_month_payment') daysInMonth(event.month);
  if (event.kind === 'period.lock') daysInMonth(event.throughMonth);
  return JSON.stringify(serializeValue(event));
}

export function decodeBusinessEvent(wire: string): BusinessEvent {
  if (typeof wire !== 'string' || wire.length < 2 || wire.length > 131072) {
    throw new RangeError('EVENT_WIRE_SIZE');
  }
  const parsed = deserializeValue(JSON.parse(wire)) as BusinessEvent;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.kind !== 'string' || typeof parsed.id !== 'string') {
    throw new RangeError('EVENT_WIRE_SHAPE');
  }
  assertIdentifier(parsed.id, 128);
  calendarDay(parsed.date);
  return parsed;
}

export function isValidPeriod(v: string): v is Period {
  return v === 'monthly' || v === 'daily' || v === 'yearly';
}

export function isValidMethod(v: string): v is InterestMethod {
  return v === 'flat' || v === 'reducing';
}
