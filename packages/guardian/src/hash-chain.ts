// Deterministic SHA-256 event & double-entry journal posting hash chain.
// Read-only tamper evidence; compare head against an independently stored expected head.

import type {Entry} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';

const enc = new TextEncoder();

export interface LedgerHashProof {
  readonly version: 1;
  readonly owner: string;
  readonly stream: string;
  readonly revision: number;
  readonly journalEntries: number;
  readonly eventHead: string;
  readonly journalHead: string;
  readonly head: string;
}

const toHex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

async function sha256Json(parts: unknown): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(parts))));
}

async function foldChain(owner: string, stream: string, kind: 'events' | 'postings', items: readonly unknown[]): Promise<string> {
  let head = await sha256Json(['vyaj-ledger-chain-v1', owner, stream, kind]);
  for (let i = 0; i < items.length; i++) {
    head = await sha256Json([head, i, items[i]]);
  }
  return head;
}

function canonicalPostingRows(entries: readonly Entry[]): unknown[] {
  const seenIds = new Set<string>();
  return entries.map(e => {
    if (seenIds.has(e.id)) throw new Error('CHAIN_DUPLICATE_ENTRY');
    seenIds.add(e.id);
    let d = 0n;
    let c = 0n;
    const postings = e.postings.map(p => {
      if (p.debit < 0n || p.credit < 0n || (p.debit === 0n) === (p.credit === 0n)) {
        throw new Error('CHAIN_INVALID_POSTING');
      }
      d += p.debit;
      c += p.credit;
      return [p.account, p.debit.toString(), p.credit.toString()];
    });
    if (d !== c) throw new Error('CHAIN_UNBALANCED');
    return [e.id, e.date, postings];
  });
}

export async function computeLedgerHashProof(ledger: BusinessLedger, stream: string): Promise<LedgerHashProof> {
  const wires = ledger.snapshot();
  const entries = ledger.entries();
  const rows = canonicalPostingRows(entries);
  const [eventHead, journalHead] = await Promise.all([
    foldChain(ledger.owner, stream, 'events', wires),
    foldChain(ledger.owner, stream, 'postings', rows)
  ]);
  const head = await sha256Json(['vyaj-ledger-proof-v1', ledger.owner, stream, wires.length, rows.length, eventHead, journalHead]);
  return Object.freeze({
    version: 1,
    owner: ledger.owner,
    stream,
    revision: wires.length,
    journalEntries: rows.length,
    eventHead,
    journalHead,
    head
  });
}

export function verifyLedgerHashHead(proof: LedgerHashProof, expectedHex: string): boolean {
  const clean = expectedHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(clean)) throw new RangeError('INVALID_EXPECTED_HEAD');
  return proof.head === clean;
}
