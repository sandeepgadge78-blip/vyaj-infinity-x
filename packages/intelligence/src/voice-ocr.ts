// Read-Only Marathi Voice Entry & OCR Receipt Draft Parser.
// Strictly 2-Step Confirmation: NEVER writes to financial ledger automatically.

import {money, type PaymentMedium} from '@vyaj/financial-core';
import {matchesSmartQuery, todayIstIso, type BusinessLedger} from '@vyaj/domain';
import {extractUtr, parseIndianDate, parseRupeesFlex} from '@vyaj/reports';

export interface VoiceOrOcrDraft {
  readonly source: 'voice' | 'ocr';
  readonly rawText: string;
  readonly amount: bigint | null;
  readonly medium: PaymentMedium;
  readonly date: string;
  readonly utr: string | null;
  readonly duplicateUtr: boolean;
  readonly candidates: readonly Readonly<{id: string; name: string; mobile: string}>[];
  readonly autoPostPermitted: false;
}

const DEVANAGARI_DIGITS: Readonly<Record<string, string>> = Object.freeze({
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
});

const MARATHI_WORDS: Readonly<Record<string, bigint>> = Object.freeze({
  'शंभर': 10000n,
  'पाचशे': 50000n,
  'हजार': 100000n,
  'एक हजार': 100000n,
  'दोन हजार': 200000n,
  'तीन हजार': 300000n,
  'पाच हजार': 500000n,
  'दहा हजार': 1000000n
});

function normalizeDevanagari(text: string): string {
  return text.replace(/[०-९]/g, ch => DEVANAGARI_DIGITS[ch] ?? ch);
}

function parseDraftCommon(ledger: BusinessLedger, source: 'voice' | 'ocr', rawText: string, defaultDate: string): VoiceOrOcrDraft {
  const clean = normalizeDevanagari(rawText.trim());
  const lower = clean.toLowerCase();

  let amount: bigint | null = null;
  const numMatch =
    clean.match(/(?:rs\.?|inr|₹|रु\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ??
    clean.match(/\b([0-9]{2,7}(?:\.[0-9]{1,2})?)\b/);
  if (numMatch && numMatch[1]) {
    const p = parseRupeesFlex(numMatch[1]);
    if (p !== null && p > 0n) amount = money(p);
  }
  if (amount === null) {
    for (const [phrase, val] of Object.entries(MARATHI_WORDS)) {
      if (clean.includes(phrase)) {
        amount = val;
        break;
      }
    }
  }

  let medium: PaymentMedium = 'cash';
  if (/upi|gpay|phonepe|paytm|ऑनलाईन|गुगल पे|फोनपे/.test(lower)) medium = 'upi';
  else if (/bank|neft|imps|rtgs|चेक|बँक/.test(lower)) medium = 'bank';

  let date = defaultDate;
  const dateMatch = clean.match(/\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b/);
  if (dateMatch) {
    const parsed = parseIndianDate(dateMatch[0]);
    if (parsed) date = parsed;
  }

  const utr = extractUtr(clean, '');
  let duplicateUtr = false;
  if (utr) {
    for (const ev of ledger.history()) {
      if ('note' in ev && typeof ev.note === 'string' && extractUtr(ev.note, '') === utr) {
        duplicateUtr = true;
        break;
      }
    }
  }

  const tokens = clean
// eslint-disable-next-line no-misleading-character-class
    .replace(new RegExp("[^A-Za-z\\u0900-\\u097F0-9]+", "g"), ' ')
    .split(' ')
    .filter(t => t.length >= 3 && !/^(?:rs|inr|upi|bank|cash|paid|received|रुपये|जमा|रोख|बँक|आले|दिले|हजार)$/i.test(t));

  const candidates = ledger
    .listProfiles({role: 'customer'})
    .filter(c => tokens.some(tok => matchesSmartQuery(tok, [c.name, c.mobile])))
    .slice(0, 5)
    .map(c => Object.freeze({id: c.id, name: c.name, mobile: c.mobile}));

  return Object.freeze({
    source,
    rawText: clean.slice(0, 400),
    amount,
    medium,
    date,
    utr,
    duplicateUtr,
    candidates: Object.freeze(candidates),
    autoPostPermitted: false as const
  });
}

export function parseMarathiVoiceDraft(ledger: BusinessLedger, transcript: string, defaultDate = todayIstIso()): VoiceOrOcrDraft {
  return parseDraftCommon(ledger, 'voice', transcript, defaultDate);
}

export function parseOcrReceiptText(ledger: BusinessLedger, ocrText: string, defaultDate = todayIstIso()): VoiceOrOcrDraft {
  return parseDraftCommon(ledger, 'ocr', ocrText, defaultDate);
}
