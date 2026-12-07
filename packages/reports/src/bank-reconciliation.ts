// Indian Bank & UPI CSV Statement Parser + Exact BigInt Bank Reconciliation.
// Supports SBI, HDFC, ICICI, Axis, Kotak, PhonePe/GPay UPI exports & 4-column CSV.
// Zero floating-point arithmetic. Extracts 12-digit UTRs & flags duplicates.

import {calendarDay, money} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';

const MAX_CSV_CHARS = 2 * 1024 * 1024;
const MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
});

export interface ParsedBankRow {
  readonly date: string;
  readonly reference: string;
  readonly utr: string | null;
  readonly direction: 'in' | 'out';
  readonly amount: bigint;
  readonly narration: string;
}

export interface ParsedBankStatement {
  readonly format: 'indian-bank-split-csv' | 'indian-upi-direction-csv';
  readonly rows: readonly ParsedBankRow[];
  readonly duplicateUtrs: readonly ParsedBankRow[];
  readonly skippedRows: number;
}

export interface BankReconciliationResult {
  readonly from: string;
  readonly to: string;
  readonly statementIn: bigint;
  readonly statementOut: bigint;
  readonly ledgerBankOpening: bigint;
  readonly ledgerBankClosing: bigint;
  readonly matched: readonly Readonly<{statement: ParsedBankRow; ledgerId: string}>[];
  readonly ambiguous: readonly Readonly<{statement: readonly ParsedBankRow[]; ledgerIds: readonly string[]}>[];
  readonly statementOnly: readonly ParsedBankRow[];
  readonly ledgerOnly: readonly Readonly<{id: string; date: string; direction: 'in' | 'out'; amount: bigint}>[];
  readonly duplicateUtrs: readonly ParsedBankRow[];
  readonly exactMatch: boolean;
}

export function parseRupeesFlex(raw: string): bigint | null {
  let t = raw.trim();
  if (!t || t === '-' || t === '--' || /^0(?:\.0{1,2})?$/.test(t)) return 0n;
  let neg = false;
  if (t.startsWith('(') && t.endsWith(')')) {
    neg = true;
    t = t.slice(1, -1).trim();
  }
  t = t
    .replace(/^(?:INR|RS\.?|₹)\s*/i, '')
    .replace(/,/g, '')
    .replace(/\s+/g, '')
    .replace(/(?:CR|DR)$/i, '');
  if (t.startsWith('-')) {
    neg = !neg;
    t = t.slice(1);
  } else if (t.startsWith('+')) {
    t = t.slice(1);
  }
  if (!/^(?:0|[0-9]{1,20})(?:\.[0-9]{1,2})?$/.test(t)) return null;
  const [whole = '0', frac = ''] = t.split('.');
  const paise = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
  return money(neg ? -paise : paise);
}

function makeIsoDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === iso ? iso : null;
}

export function parseIndianDate(raw: string): string | null {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?$/i, '');
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return makeIsoDate(parseInt(m[1]!, 10), parseInt(m[2]!, 10), parseInt(m[3]!, 10));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + parseInt(m[3]!, 10) : parseInt(m[3]!, 10);
    return makeIsoDate(y, parseInt(m[2]!, 10), parseInt(m[1]!, 10));
  }
  m = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,4})[\s-]+(\d{2}|\d{4})$/);
  if (m) {
    const mon = MONTHS[m[2]!.toLowerCase()];
    if (!mon) return null;
    const y = m[3]!.length === 2 ? 2000 + parseInt(m[3]!, 10) : parseInt(m[3]!, 10);
    return makeIsoDate(y, mon, parseInt(m[1]!, 10));
  }
  return null;
}

export function extractUtr(narration = '', refCol = ''): string | null {
  const txt = `${refCol} ${narration}`.trim();
  let m = txt.match(/(?:UPI|IMPS|UTR|REF|RRN)[/:\s-]{1,4}(?:CR|DR|P2A|P2M)?[/:\s-]{0,3}(\d{12})\b/i);
  if (m) return `UTR${m[1]}`;
  m = txt.match(/\b((?:NEFT|RTGS)[A-Z0-9]{8,22})\b/i);
  if (m) return m[1]!.toUpperCase();
  m = txt.match(/\b(\d{12})\b/);
  if (m) return `UTR${m[1]}`;
  const clean = refCol.trim().replace(/[^A-Za-z0-9_.-]/g, '');
  return clean.length >= 4 && !/^0+$/.test(clean) ? clean.slice(0, 64) : null;
}

function parseCsvMatrix(text: string): string[][] {
  if (text.length > MAX_CSV_CHARS) throw new RangeError('BANK_CSV_SIZE');
  const rows: string[][] = [];
  const input = text.replace(/^\uFEFF/, '');
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(c => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some(c => c.length > 0)) rows.push(row);
  return rows;
}

interface DetectedCols {
  readonly mode: 'split' | 'dir';
  readonly date: number;
  readonly debit: number;
  readonly credit: number;
  readonly amount: number;
  readonly direction: number;
  readonly ref: number;
  readonly desc: number;
}

function detectColumns(hdr: readonly string[]): DetectedCols | null {
  const norm = hdr.map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  const at = (patterns: readonly RegExp[]) => norm.findIndex(h => patterns.some(p => p.test(h)));
  const date = at([/^(?:txn |transaction |value |posting )?date$/]);
  const debit = at([/^debit/, /withdrawal/, /^dr\b/]);
  const credit = at([/^credit/, /deposit/, /^cr\b/]);
  const amount = at([/^amount/, /txn amount/, /transaction amount/]);
  const direction = at([/^direction$/, /^type$/, /^dr cr$/, /transaction type/]);
  const ref = at([/^ref/, /chq/, /cheque/, /utr/, /txn id/, /transaction id/]);
  const desc = at([/narration/, /description/, /particular/, /remark/, /details/]);

  if (date === -1) return null;
  if (debit !== -1 && credit !== -1) {
    return {mode: 'split', date, debit, credit, amount: -1, direction: -1, ref, desc};
  }
  if (amount !== -1 && direction !== -1) {
    return {mode: 'dir', date, debit: -1, credit: -1, amount, direction, ref, desc};
  }
  return null;
}

export function parseIndianBankStatement(csvText: string): ParsedBankStatement {
  const matrix = parseCsvMatrix(csvText);
  let headerIdx = -1;
  let cols: DetectedCols | null = null;
  for (let i = 0; i < Math.min(matrix.length, 40); i++) {
    const found = detectColumns(matrix[i]!);
    if (found) {
      headerIdx = i;
      cols = found;
      break;
    }
  }
  if (!cols) throw new Error('BANK_CSV_HEADER_UNKNOWN');

  const rows: ParsedBankRow[] = [];
  const duplicateUtrs: ParsedBankRow[] = [];
  const seen = new Set<string>();
  let skippedRows = 0;

  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const r = matrix[i]!;
    const date = parseIndianDate(r[cols.date] ?? '');
    if (!date) { skippedRows++; continue; }

    let direction: 'in' | 'out';
    let amount: bigint;
    if (cols.mode === 'split') {
      const dr = parseRupeesFlex(r[cols.debit] ?? '') ?? 0n;
      const cr = parseRupeesFlex(r[cols.credit] ?? '') ?? 0n;
      if (dr > 0n && cr > 0n) { skippedRows++; continue; }
      if (cr > 0n) { direction = 'in'; amount = cr; }
      else if (dr > 0n) { direction = 'out'; amount = dr; }
      else { skippedRows++; continue; }
    } else {
      const rawDir = (r[cols.direction] ?? '').trim().toLowerCase();
      const amt = parseRupeesFlex(r[cols.amount] ?? '');
      if (amt === null || amt === 0n) { skippedRows++; continue; }
      if (['in', 'cr', 'credit', 'received', 'deposit'].includes(rawDir)) direction = 'in';
      else if (['out', 'dr', 'debit', 'paid', 'withdrawal', 'sent'].includes(rawDir)) direction = 'out';
      else { skippedRows++; continue; }
      amount = amt < 0n ? -amt : amt;
    }

    const narration = cols.desc !== -1 ? (r[cols.desc] ?? '').slice(0, 240) : '';
    const refRaw = cols.ref !== -1 ? (r[cols.ref] ?? '') : '';
    const utr = extractUtr(narration, refRaw);
    const reference = utr ?? `ROW_${date.replace(/-/g, '')}_${i}`;
    const entry: ParsedBankRow = Object.freeze({date, reference, utr, direction, amount, narration});

    if (seen.has(reference)) duplicateUtrs.push(entry);
    else {
      seen.add(reference);
      rows.push(entry);
    }
  }

  return Object.freeze({
    format: cols.mode === 'split' ? 'indian-bank-split-csv' : 'indian-upi-direction-csv',
    rows: Object.freeze(rows),
    duplicateUtrs: Object.freeze(duplicateUtrs),
    skippedRows
  });
}

export function reconcileBankStatement(
  ledger: BusinessLedger,
  parsed: ParsedBankStatement,
  from: string,
  to: string
): BankReconciliationResult {
  if (calendarDay(to) < calendarDay(from)) throw new RangeError('DATE_RANGE');
  const cb = ledger.cashbookSummary(from, to);
  const ledgerRows = ledger.bankPostingsInRange(from, to);
  const stmtRows = parsed.rows.filter(r => r.date >= from && r.date <= to);

  let statementIn = 0n;
  let statementOut = 0n;
  const keyOf = (x: {date: string; direction: 'in' | 'out'; amount: bigint}) => `${x.date}|${x.direction}|${x.amount.toString()}`;

  const sGroups = new Map<string, ParsedBankRow[]>();
  const lGroups = new Map<string, (typeof ledgerRows)[number][]>();

  for (const r of stmtRows) {
    if (r.direction === 'in') statementIn = money(statementIn + r.amount);
    else statementOut = money(statementOut + r.amount);
    const k = keyOf(r);
    const arr = sGroups.get(k) ?? [];
    arr.push(r);
    sGroups.set(k, arr);
  }
  for (const r of ledgerRows) {
    const k = keyOf(r);
    const arr = lGroups.get(k) ?? [];
    arr.push(r);
    lGroups.set(k, arr);
  }

  const matched: {statement: ParsedBankRow; ledgerId: string}[] = [];
  const ambiguous: {statement: readonly ParsedBankRow[]; ledgerIds: readonly string[]}[] = [];
  const statementOnly: ParsedBankRow[] = [];
  const ledgerOnly: (typeof ledgerRows)[number][] = [];

  for (const k of new Set([...sGroups.keys(), ...lGroups.keys()])) {
    const s = sGroups.get(k) ?? [];
    const l = lGroups.get(k) ?? [];
    if (s.length === 1 && l.length === 1) {
      matched.push(Object.freeze({statement: s[0]!, ledgerId: l[0]!.id}));
    } else if (s.length > 0 && l.length > 0) {
      ambiguous.push(Object.freeze({statement: Object.freeze(s), ledgerIds: Object.freeze(l.map(x => x.id))}));
    } else if (s.length > 0) {
      statementOnly.push(...s);
    } else {
      ledgerOnly.push(...l);
    }
  }

  return Object.freeze({
    from,
    to,
    statementIn,
    statementOut,
    ledgerBankOpening: cb.bankOpening,
    ledgerBankClosing: cb.bankClosing,
    matched: Object.freeze(matched),
    ambiguous: Object.freeze(ambiguous),
    statementOnly: Object.freeze(statementOnly),
    ledgerOnly: Object.freeze(ledgerOnly),
    duplicateUtrs: parsed.duplicateUtrs,
    exactMatch: ambiguous.length === 0 && statementOnly.length === 0 && ledgerOnly.length === 0 && parsed.duplicateUtrs.length === 0
  });
}
