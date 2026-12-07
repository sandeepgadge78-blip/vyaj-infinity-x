// Reminder Centre (Approved IST Schedule: 3/1/0 days before promise at 10:00, 16:00, 18:00)
// + Manual WhatsApp Draft Queue (privacy-safe: excludes private notes, guarantors, and full balances).

import {calendarDay, formatPaise} from '@vyaj/financial-core';
import {shiftIsoDate, type BusinessLedger, type PromiseRecord} from '@vyaj/domain';

export const REMINDER_SLOTS_IST = Object.freeze(['10:00', '16:00', '18:00'] as const);
const OFFSETS_DAYS = Object.freeze([3, 1, 0] as const);

export interface ReminderSlot {
  readonly key: string;
  readonly promiseId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly dueDate: string;
  readonly scheduledDate: string;
  readonly scheduledTime: string;
  readonly status: 'due' | 'upcoming';
}

export interface WhatsAppDraftItem {
  readonly key: string;
  readonly type: 'promise' | 'receipt';
  readonly customerId: string;
  readonly customerName: string;
  readonly mobile: string;
  readonly referenceDate: string;
  readonly body: string;
  readonly waUrl: string;
  readonly deliveryVerified: false;
}

function checkClock(time: string): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RangeError('IST_TIME_FORMAT');
  return time;
}

export function currentIstDateTime(nowMs = Date.now()): Readonly<{date: string; time: string}> {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(new Date(nowMs))
      .map(p => [p.type, p.value])
  );
  return Object.freeze({
    date: `${parts['year']}-${parts['month']}-${parts['day']}`,
    time: `${parts['hour']}:${parts['minute']}`
  });
}

export function schedulePromiseSlots(p: PromiseRecord, customerName: string): readonly Omit<ReminderSlot, 'status'>[] {
  if (p.status !== 'pending') return Object.freeze([]);
  const out: Omit<ReminderSlot, 'status'>[] = [];
  for (const offset of OFFSETS_DAYS) {
    const scheduledDate = shiftIsoDate(p.dueDate, -offset);
    if (scheduledDate < p.createdDate) continue;
    for (const scheduledTime of REMINDER_SLOTS_IST) {
      out.push(Object.freeze({
        key: `${p.id}|${scheduledDate}|${scheduledTime}`,
        promiseId: p.id,
        customerId: p.customerId,
        customerName,
        dueDate: p.dueDate,
        scheduledDate,
        scheduledTime
      }));
    }
  }
  return Object.freeze(out);
}

export function buildReminderCentre(ledger: BusinessLedger, date: string, time: string) {
  calendarDay(date);
  checkClock(time);
  const nowKey = `${date}T${time}`;
  const customers = ledger.listProfiles({role: 'customer'});
  const nameById = new Map(customers.map(c => [c.id, c.name]));

  const allPending: PromiseRecord[] = [];
  for (const c of customers) {
    const c360 = ledger.getCustomer360(c.id, date.slice(0, 7));
    if (!c360) continue;
    for (const p of c360.promises) {
      if (p.status === 'pending') allPending.push(p);
    }
  }

  const slots: ReminderSlot[] = [];
  for (const p of allPending) {
    for (const base of schedulePromiseSlots(p, nameById.get(p.customerId) ?? p.customerId)) {
      const slotKey = `${base.scheduledDate}T${base.scheduledTime}`;
      slots.push(Object.freeze({...base, status: slotKey <= nowKey ? 'due' : 'upcoming'}));
    }
  }
  slots.sort((a, b) => `${a.scheduledDate}T${a.scheduledTime}`.localeCompare(`${b.scheduledDate}T${b.scheduledTime}`));

  const overdue = allPending
    .filter(p => p.dueDate < date)
    .map(p => Object.freeze({
      promiseId: p.id,
      customerId: p.customerId,
      customerName: nameById.get(p.customerId) ?? p.customerId,
      dueDate: p.dueDate,
      daysLate: calendarDay(date) - calendarDay(p.dueDate),
      expectedAmount: p.expectedAmount
    }));

  const day = ledger.dayLedger(date);
  return Object.freeze({
    date,
    time,
    zone: 'Asia/Kolkata',
    lockScreenTitle: 'व्याज — स्मरणपत्र',
    dueSlots: Object.freeze(slots.filter(s => s.status === 'due')),
    upcomingSlots: Object.freeze(slots.filter(s => s.status === 'upcoming')),
    overdue: Object.freeze(overdue),
    dailyClosing: Object.freeze({
      date,
      incoming: day.incoming,
      outgoing: day.outgoing,
      net: day.net,
      noncash: day.noncash,
      entriesCount: day.rows.length,
      automaticSend: false as const
    })
  });
}

export function buildManualWhatsAppQueue(ledger: BusinessLedger, date: string): readonly WhatsAppDraftItem[] {
  calendarDay(date);
  const month = date.slice(0, 7);
  const items: WhatsAppDraftItem[] = [];

  for (const c of ledger.listProfiles({role: 'customer'})) {
    if (!c.mobile || c.mobile.length < 10) continue;
    const phone10 = c.mobile.slice(-10);
    const c360 = ledger.getCustomer360(c.id, month);
    if (!c360) continue;

    // 1. Pending promises — strictly NO private notes, guarantor names, or full principal balance
    for (const p of c360.promises) {
      if (p.status !== 'pending') continue;
      const body = `नमस्कार. आपल्या ठरलेल्या वायद्याची तारीख ${p.dueDate} आहे. कृपया संपर्क साधावा.`;
      items.push(Object.freeze({
        key: `wa_prom_${p.id}`,
        type: 'promise',
        customerId: c.id,
        customerName: c.name,
        mobile: c.mobile,
        referenceDate: p.dueDate,
        body,
        waUrl: `https://wa.me/91${phone10}?text=${encodeURIComponent(body)}`,
        deliveryVerified: false as const
      }));
    }

    // 2. Recent positive receipts (last 10 per customer)
    for (const l of c360.loans) {
      for (const r of l.receipts.filter(x => x.kind === 'payment').slice(-10)) {
        const body = `नमस्कार. दिनांक ${r.date} रोजी ₹${formatPaise(r.amount)} प्राप्त झाले. व्यवहार क्रमांक: ${r.id}. माध्यम: ${r.medium}.`;
        items.push(Object.freeze({
          key: `wa_rcpt_${r.id}`,
          type: 'receipt',
          customerId: c.id,
          customerName: c.name,
          mobile: c.mobile,
          referenceDate: r.date,
          body,
          waUrl: `https://wa.me/91${phone10}?text=${encodeURIComponent(body)}`,
          deliveryVerified: false as const
        }));
      }
    }
  }

  return Object.freeze(items);
}
