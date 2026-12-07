// Read-only offline SMS / UPI / Marathi payment draft parser.
// NEVER writes financial records automatically; proposes exact BigInt drafts for owner confirmation.

import {money, type PaymentMedium} from '@vyaj/financial-core';
import {matchesSmartQuery, todayIstIso, type BusinessLedger} from '@vyaj/domain';
import {extractUtr, parseIndianDate, parseRupeesFlex} from '@vyaj/reports';

export interface SmartSmsDraft {
  readonly lineIndex: number;
  readonly rawText: string;
  readonly date: string;
  readonly direction: 'in' | 'out' | 'unknown';
  readonly medium: PaymentMedium;
  readonly amount: bigint | null;
  readonly utr: string | null;
  readonly duplicateUtrInLedger: boolean;
  readonly candidateCustomers: readonly Readonly<{id: string; name: string; mobile: string}>[];
  readonly autoPostPermitted: false;
}

const MARATHI_DIGITS: Readonly<Record<string, string>> = Object.freeze({
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
});

function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, ch => MARATHI_DIGITS[ch] ?? ch);
}

function collectExistingUtrs(ledger: BusinessLedger): Set<string> {
  const out = new Set<string>();
  for (const ev of ledger.history()) {
    if ('note' in ev && typeof ev.note === 'string' && ev.note) {
      const u = extractUtr(ev.note, '');
      if (u) out.add(u);
    }
  }
  return out;
}

function extractAmountPaise(text: string): bigint | null {
  const norm = normalizeDigits(text);
  // Pattern 1: Rs / INR / ₹ followed by amount
  let m = norm.match(/(?:rs\.?|inr|₹|रु\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  if (m && m[1]) {
    const p = parseRupeesFlex(m[1]);
    if (p !== null && p > 0n) return money(p);
  }
  // Pattern 2: Marathi phrase like "5000 रुपये" or "1500 जमा"
  m = norm.match(/\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:रुपये|रु|जमा|आले|दिले|प्राप्त)/i);
  if (m && m[1]) {
    const p = parseRupeesFlex(m[1]);
    if (p !== null && p > 0n) return money(p);
  }
  return null;
}

function detectDirection(text: string): 'in' | 'out' | 'unknown' {
  const low = text.toLowerCase();
  if (/\b(?:credited|received|deposited|cr\b)|जमा|प्राप्त|आले/.test(low)) return 'in';
  if (/\b(?:debited|paid|sent|withdrawn|dr\b)|दिले|पाठवले|काढले/.test(low)) return 'out';
  return 'unknown';
}

function detectMedium(text: string): PaymentMedium {
  const low = text.toLowerCase();
  if (/upi|gpay|phonepe|paytm|vpa|@/.test(low)) return 'upi';
  if (/neft|imps|rtgs|a\/c|acct|bank|cheque|बँक/.test(low)) return 'bank';
  return 'cash';
}

function extractDateFromText(text: string, fallbackIso: string): string {
  const norm = normalizeDigits(text);
  const candidates = norm.match(/\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[\s-]\d{2,4})\b/gi);
  if (candidates) {
    for (const token of candidates) {
      const iso = parseIndianDate(token);
      if (iso) return iso;
    }
  }
  return fallbackIso;
}

export function parseSmartSmsBatch(ledger: BusinessLedger, batchText: string, defaultDate = todayIstIso()): readonly SmartSmsDraft[] {
  if (batchText.length > 50_000) throw new RangeError('SMS_BATCH_LIMIT');
  const lines = batchText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0)
    .slice(0, 50);

  const existingUtrs = collectExistingUtrs(ledger);
  const customers = ledger.listProfiles({role: 'customer'});

  return Object.freeze(
    lines.map((rawText, idx) => {
      const norm = normalizeDigits(rawText);
      const amount = extractAmountPaise(norm);
      const utr = extractUtr(norm, '');
      const direction = detectDirection(norm);
      const medium = detectMedium(norm);
      const date = extractDateFromText(norm, defaultDate);

      // Extract alphabetic / Marathi name tokens >= 3 chars or mobile digits for candidate matching
      const tokens = norm
// eslint-disable-next-line no-misleading-character-class
        .replace(new RegExp("[^A-Za-z\\u0900-\\u097F0-9]+", "g"), ' ')
        .split(' ')
        .filter(t => t.length >= 3 && !/^(?:rs|inr|upi|cr|dr|a\/c|bank|ref|utr|credited|debited|received|from|to|via|by|on|the|for|and|with|your|acct|imps|neft|rtgs)$/i.test(t));

      const matched = customers
        .filter(c => tokens.some(tok => matchesSmartQuery(tok, [c.name, c.mobile])))
        .slice(0, 5)
        .map(c => Object.freeze({id: c.id, name: c.name, mobile: c.mobile}));

      return Object.freeze({
        lineIndex: idx + 1,
        rawText: rawText.slice(0, 320),
        date,
        direction,
        medium,
        amount,
        utr,
        duplicateUtrInLedger: utr !== null && existingUtrs.has(utr),
        candidateCustomers: Object.freeze(matched),
        autoPostPermitted: false as const
      });
    })
  );
}
