// Read-Only Legacy v16 / Format-3 Encrypted Archive (.enc.json) Reviewer & Shared Crypto Decoder.
// Exact pinned legacy crypto: PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM + SHA-256 verifier.
// NEVER invents missing balances or treats missing records as zero.

import {money, parseRupees} from '@vyaj/financial-core';

const MAX_FILE_BYTES = 16 * 1024 * 1024;
const LEGACY_PBKDF2_ITERS = 150_000;
const utf8 = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal: true});

export interface LegacyV16Envelope {
  readonly v?: number;
  readonly version?: number;
  readonly format?: number;
  readonly ownerUid?: string;
  readonly owner?: string;
  readonly salt: string;
  readonly iv: string;
  readonly ct: string;
  readonly sha256?: string;
}

export interface DecryptedLegacyArchive {
  readonly fileFingerprint: string;
  readonly envelopeVersion: number;
  readonly ownerMatched: boolean;
  readonly partial: boolean;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface LegacyReviewReport {
  readonly fileFingerprint: string;
  readonly envelopeVersion: number;
  readonly partial: boolean;
  readonly ownerMatched: boolean;
  readonly counts: Readonly<{
    borrowers: number;
    udhaari: number;
    cashbook: number;
    promises: number;
    documents: number;
  }>;
  readonly recordedSumsPaise: Readonly<{
    borrowerPrincipal: bigint;
    borrowerOriginalPrincipal: bigint;
    udhaariOutstanding: bigint;
  }>;
  readonly missingOriginalPrincipalCount: number;
  readonly warnings: readonly string[];
  readonly importPermitted: false;
}

const toHex = (bytes: Uint8Array): string => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.trim();
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', copy)));
}

async function deriveLegacyKey(passkey: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = utf8.encode(passkey);
  try {
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    const saltCopy = new Uint8Array(salt.byteLength);
    saltCopy.set(salt);
    return await crypto.subtle.deriveKey(
      {name: 'PBKDF2', hash: 'SHA-256', salt: saltCopy, iterations: LEGACY_PBKDF2_ITERS},
      base,
      {name: 'AES-GCM', length: 256},
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    raw.fill(0);
  }
}

export function parseLegacyMoneyField(value: unknown): bigint | null {
  if (typeof value === 'bigint') return money(value);
  if (typeof value === 'string') {
    const clean = value.trim().replace(/,/g, '');
    if (/^-?(?:0|[1-9][0-9]{0,18})(?:\.[0-9]{1,2})?$/.test(clean)) {
      return parseRupees(clean);
    }
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return parseRupees(value.toFixed(2));
  }
  return null;
}

export async function decryptLegacyV16Payload(
  rawText: string,
  passkey: string,
  expectedOwnerUid: string
): Promise<DecryptedLegacyArchive> {
  if (typeof rawText !== 'string' || rawText.length === 0 || rawText.length > MAX_FILE_BYTES) {
    throw new RangeError('LEGACY_FILE_SIZE');
  }
  if (!passkey.trim()) throw new RangeError('LEGACY_PASSKEY_REQUIRED');
  if (!expectedOwnerUid.trim()) throw new RangeError('LEGACY_OWNER_REQUIRED');

  const rawBytes = utf8.encode(rawText);
  const fileFingerprint = await sha256Hex(rawBytes);

  const env = JSON.parse(rawText) as LegacyV16Envelope;
  const ver = env.v ?? env.version ?? 0;
  if (ver !== 16 && ver !== 3) {
    throw new Error('LEGACY_UNSUPPORTED_VERSION');
  }
  if (typeof env.salt !== 'string' || typeof env.iv !== 'string' || typeof env.ct !== 'string') {
    throw new Error('LEGACY_ENVELOPE_SHAPE');
  }

  const envOwner = env.ownerUid ?? env.owner;
  if (envOwner && envOwner !== expectedOwnerUid.trim()) {
    throw new Error('LEGACY_OWNER_MISMATCH');
  }

  const salt = decodeBase64(env.salt);
  const iv = decodeBase64(env.iv);
  const ct = decodeBase64(env.ct);
  if (salt.byteLength < 8 || iv.byteLength !== 12 || ct.byteLength < 18) {
    throw new Error('LEGACY_CRYPTO_PARAMS');
  }

  const key = await deriveLegacyKey(passkey, salt);
  let plainBytes: Uint8Array;
  try {
    const ivCopy = new Uint8Array(iv.byteLength);
    ivCopy.set(iv);
    const ctCopy = new Uint8Array(ct.byteLength);
    ctCopy.set(ct);
    plainBytes = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: ivCopy, tagLength: 128}, key, ctCopy));
  } catch {
    throw new Error('LEGACY_DECRYPT_FAILED');
  }

  try {
    if (env.sha256) {
      const actualSha = await sha256Hex(plainBytes);
      if (actualSha !== env.sha256.toLowerCase()) throw new Error('LEGACY_SHA_MISMATCH');
    }

    const payload = JSON.parse(dec.decode(plainBytes)) as Record<string, unknown>;
    const payloadOwner = typeof payload['ownerUid'] === 'string'
      ? payload['ownerUid']
      : typeof payload['uid'] === 'string'
        ? payload['uid']
        : envOwner ?? '';
    if (payloadOwner && payloadOwner !== expectedOwnerUid.trim()) {
      throw new Error('LEGACY_OWNER_MISMATCH');
    }

    const partial = Boolean(payload['partial'] === true || payload['kind'] === 'partial-cache');
    return Object.freeze({
      fileFingerprint,
      envelopeVersion: ver,
      ownerMatched: payloadOwner === expectedOwnerUid.trim(),
      partial,
      payload: Object.freeze(payload)
    });
  } finally {
    plainBytes.fill(0);
  }
}

export async function reviewLegacyEncryptedArchive(
  rawText: string,
  passkey: string,
  expectedOwnerUid: string
): Promise<LegacyReviewReport> {
  const decoded = await decryptLegacyV16Payload(rawText, passkey, expectedOwnerUid);
  const {payload, fileFingerprint, envelopeVersion, partial, ownerMatched} = decoded;

  const borrowers = Array.isArray(payload['borrowers']) ? (payload['borrowers'] as Record<string, unknown>[]) : [];
  const udhaari = Array.isArray(payload['udhaari']) ? (payload['udhaari'] as Record<string, unknown>[]) : [];
  const cashbook = Array.isArray(payload['cashbook']) ? (payload['cashbook'] as Record<string, unknown>[]) : [];
  const promises = Array.isArray(payload['promises']) ? (payload['promises'] as Record<string, unknown>[]) : [];
  const documents = Array.isArray(payload['documents']) ? (payload['documents'] as Record<string, unknown>[]) : [];

  let borrowerPrincipal = 0n;
  let borrowerOriginalPrincipal = 0n;
  let missingOriginalPrincipalCount = 0;

  for (const row of borrowers) {
    const p = parseLegacyMoneyField(row['principal'] ?? row['currentPrincipal'] ?? row['amount']);
    if (p !== null) borrowerPrincipal = money(borrowerPrincipal + p);
    const orig = parseLegacyMoneyField(row['originalPrincipal']);
    if (orig !== null) borrowerOriginalPrincipal = money(borrowerOriginalPrincipal + orig);
    else missingOriginalPrincipalCount++;
  }

  let udhaariOutstanding = 0n;
  for (const row of udhaari) {
    const out = parseLegacyMoneyField(row['outstanding'] ?? row['balance'] ?? row['amount']);
    if (out !== null) udhaariOutstanding = money(udhaariOutstanding + out);
  }

  const warnings: string[] = [
    'फक्त रीड-ओन्ली तपासणी: कोणताही डेटा इम्पोर्ट किंवा बदललेला नाही.',
    'Format-3 एक्सपोर्टमध्ये audit log व प्रलंबित offline outbox नसतो — स्वतंत्र पडताळणी आवश्यक.'
  ];
  if (partial) {
    warnings.push('चेतावणी: ही PARTIAL cache प्रत आहे (documents/statements अपूर्ण असू शकतात). मायग्रेशनसाठी वापरू नका.');
  }
  if (missingOriginalPrincipalCount > 0) {
    warnings.push(`${missingOriginalPrincipalCount} नोंदींमध्ये originalPrincipal आढळले नाही (शून्य मानू नका).`);
  }

  return Object.freeze({
    fileFingerprint,
    envelopeVersion,
    partial,
    ownerMatched,
    counts: Object.freeze({
      borrowers: borrowers.length,
      udhaari: udhaari.length,
      cashbook: cashbook.length,
      promises: promises.length,
      documents: documents.length
    }),
    recordedSumsPaise: Object.freeze({
      borrowerPrincipal,
      borrowerOriginalPrincipal,
      udhaariOutstanding
    }),
    missingOriginalPrincipalCount,
    warnings: Object.freeze(warnings),
    importPermitted: false as const
  });
}

// Helper for synthetic local verification tests (creates valid v16 PBKDF2-150k AES-GCM envelope).
export async function createSyntheticLegacyV16Archive(
  payload: Record<string, unknown>,
  passkey: string,
  ownerUid: string
): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveLegacyKey(passkey, salt);
  const plain = utf8.encode(JSON.stringify({...payload, ownerUid}));
  const sha = await sha256Hex(plain);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, tagLength: 128}, key, plain));
  plain.fill(0);
  return JSON.stringify({
    v: 16,
    format: 3,
    ownerUid,
    salt: encodeBase64(salt),
    iv: encodeBase64(iv),
    ct: encodeBase64(ct),
    sha256: sha
  });
}
