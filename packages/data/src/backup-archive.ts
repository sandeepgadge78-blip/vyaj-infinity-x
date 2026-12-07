// VYAJBKP1 Authenticated Encrypted Backup Archive with readback verification.

const utf8 = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal: true});
const MAGIC = utf8.encode('VYAJBKP1');
const SALT_END = MAGIC.length + 16;
const HEADER_SIZE = SALT_END + 12;

export interface BackupPayload {
  readonly version: 1;
  readonly owner: string;
  readonly stream: string;
  readonly createdBusinessDate: string;
  readonly headRevision: number;
  readonly headAnchor: string;
  readonly log: readonly string[];
}

const toBuf = (u: Uint8Array): ArrayBuffer => { const b = new ArrayBuffer(u.byteLength); new Uint8Array(b).set(u); return b; };
const toHex = (b: Uint8Array): string => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array): Promise<string> => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', toBuf(bytes))));

async function deriveArchiveKey(header: Uint8Array, recoveryHex: string, owner: string, stream: string): Promise<CryptoKey> {
  const clean = recoveryHex.replace(/[\s-]+/g, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new RangeError('BACKUP_KEY_FORMAT');
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  try {
    const root = await crypto.subtle.importKey('raw', toBuf(raw), 'HKDF', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      {name: 'HKDF', hash: 'SHA-256', salt: toBuf(header.subarray(MAGIC.length, SALT_END)), info: toBuf(utf8.encode(JSON.stringify(['vyaj-backup', 1, 'archive', owner, stream])))},
      root,
      {name: 'AES-GCM', length: 256},
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    raw.fill(0);
  }
}

export async function sealBackupArchive(payload: BackupPayload, recoveryHex: string): Promise<{readonly bytes: Uint8Array; readonly fingerprint: string}> {
  const header = crypto.getRandomValues(new Uint8Array(HEADER_SIZE));
  header.set(MAGIC, 0);
  const key = await deriveArchiveKey(header, recoveryHex, payload.owner, payload.stream);
  const plain = utf8.encode(JSON.stringify(payload));
  try {
    const iv = header.subarray(SALT_END, HEADER_SIZE);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv: toBuf(iv), additionalData: toBuf(header), tagLength: 128}, key, toBuf(plain)));
    const bytes = new Uint8Array(header.length + cipher.length);
    bytes.set(header, 0);
    bytes.set(cipher, header.length);
    // Mandatory readback verification before returning archive
    const verified = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: toBuf(iv), additionalData: toBuf(header), tagLength: 128}, key, toBuf(bytes.subarray(HEADER_SIZE))));
    if (verified.length !== plain.length || !plain.every((b, i) => b === verified[i])) {
      throw new Error('BACKUP_READBACK_FAILED');
    }
    verified.fill(0);
    return Object.freeze({bytes, fingerprint: await sha256(bytes)});
  } finally {
    plain.fill(0);
  }
}

export async function openBackupArchive(bytes: Uint8Array, recoveryHex: string, owner: string, stream: string): Promise<{readonly payload: BackupPayload; readonly fingerprint: string}> {
  if (bytes.byteLength < HEADER_SIZE + 18) throw new RangeError('BACKUP_SIZE');
  const header = bytes.subarray(0, HEADER_SIZE);
  if (!MAGIC.every((b, i) => header[i] === b)) throw new Error('BACKUP_VERSION');
  const key = await deriveArchiveKey(header, recoveryHex, owner, stream);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({name: 'AES-GCM', iv: toBuf(header.subarray(SALT_END, HEADER_SIZE)), additionalData: toBuf(header), tagLength: 128}, key, toBuf(bytes.subarray(HEADER_SIZE)))
  );
  try {
    const payload = JSON.parse(dec.decode(plain)) as BackupPayload;
    if (payload.version !== 1 || payload.owner !== owner || payload.stream !== stream) throw new Error('BACKUP_BINDING');
    return Object.freeze({payload, fingerprint: await sha256(bytes)});
  } finally {
    plain.fill(0);
  }
}
