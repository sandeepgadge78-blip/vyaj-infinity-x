// Production WebCrypto Key & Head Custody Vault (IndexedDB + injectable store for Node/Vitest).
// Wraps random 256-bit AES-GCM Data Key under 6-digit PIN (PBKDF2-SHA256 600k) + Recovery Key (HKDF-SHA256).
// Progressive lockout on wrong PIN (5->30s, 8->5m, 10->15m). Never erases user data on wrong PIN.

const DB_NAME_DEFAULT = 'vyaj-infinity-x-vault-v1';
const STORE_NAME = 'vault';
const PBKDF2_ITERS = 600000;
const utf8 = new TextEncoder();

export interface VaultKeySlot {
  readonly salt: string;
  readonly nonce: string;
  readonly ciphertext: string;
}

export interface ConfirmedHead {
  readonly revision: number;
  readonly anchor: string;
  readonly updatedAt: number;
}

export interface VaultMeta {
  readonly businessName: string;
  readonly upiId: string;
  readonly selfWaNumber: string;
  readonly dbName: string;
  readonly activeStream?: string;
}

export interface VaultRecord {
  readonly version: 1;
  readonly ownerId: string;
  readonly createdAt: number;
  readonly pinSlot: VaultKeySlot;
  readonly recoverySlot: VaultKeySlot;
  readonly failures: number;
  readonly blockedUntil: number;
  readonly meta: VaultMeta;
  readonly heads: Record<string, ConfirmedHead>;
}

export interface VaultStorePort {
  get(key: string): Promise<VaultRecord | null>;
  put(key: string, value: VaultRecord): Promise<void>;
  listKeys(): Promise<readonly string[]>;
  close(): void;
}

const toBuf = (u: Uint8Array): ArrayBuffer => { const b = new ArrayBuffer(u.byteLength); new Uint8Array(b).set(u); return b; };
function lockoutMsFor(failures: number): number {
  return failures < 3 ? 0 : Math.min(300_000, 5_000 * 2 ** (failures - 3));
}

export class VaultPinError extends Error {
  readonly failures: number;
  readonly retryAfterMs: number;
  constructor(code: 'PIN_INVALID' | 'PIN_LOCKED', failures: number, retryAfterMs: number) {
    super(code);
    this.failures = failures;
    this.retryAfterMs = retryAfterMs;
  }
}

const toHex = (bytes: Uint8Array): string => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

function fromHex(hex: string): Uint8Array {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) throw new RangeError('VAULT_HEX');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function checkOwner(ownerId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ownerId)) throw new RangeError('VAULT_OWNER');
  return ownerId;
}

function checkPin(pin: string): string {
  if (!/^\d{6}$/.test(pin)) throw new RangeError('VAULT_PIN_FORMAT');
  return pin;
}

function checkStream(stream: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(stream)) throw new RangeError('VAULT_STREAM');
  return stream;
}

function checkAnchor(anchor: string): string {
  if (!/^[a-f0-9]{64}$/.test(anchor)) throw new RangeError('VAULT_ANCHOR');
  return anchor;
}

export function formatRecoveryKey(hex64: string): string {
  const clean = hex64.replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (clean.length !== 64) throw new RangeError('RECOVERY_KEY_FORMAT');
  return (clean.match(/.{1,4}/g) ?? []).join('-').toUpperCase();
}

export function normalizeRecoveryKey(input: string): string {
  const clean = input.replace(/[\s-]+/g, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new RangeError('RECOVERY_KEY_FORMAT');
  return clean;
}

async function derivePinWrapKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const raw = utf8.encode(checkPin(pin));
  try {
    const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      {name: 'PBKDF2', hash: 'SHA-256', salt: toBuf(salt), iterations: PBKDF2_ITERS},
      base,
      {name: 'AES-GCM', length: 256},
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    raw.fill(0);
  }
}

async function deriveRecoveryWrapKey(recoveryHex: string, salt: Uint8Array, ownerId: string): Promise<CryptoKey> {
  const raw = fromHex(normalizeRecoveryKey(recoveryHex));
  try {
    const base = await crypto.subtle.importKey('raw', toBuf(raw), 'HKDF', false, ['deriveKey']);
    const info = utf8.encode(JSON.stringify(['vyaj-vault-recovery-v1', ownerId]));
    return await crypto.subtle.deriveKey(
      {name: 'HKDF', hash: 'SHA-256', salt: toBuf(salt), info: toBuf(info)},
      base,
      {name: 'AES-GCM', length: 256},
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    raw.fill(0);
  }
}

const slotAad = (ownerId: string, mode: 'pin' | 'recovery', saltHex: string): Uint8Array =>
  utf8.encode(JSON.stringify(['vyaj-vault-slot-v1', ownerId, mode, saltHex]));

async function sealDataKey(
  rawDataKey: Uint8Array,
  wrapKey: CryptoKey,
  ownerId: string,
  mode: 'pin' | 'recovery',
  saltHex: string
): Promise<VaultKeySlot> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      {name: 'AES-GCM', iv: nonce, additionalData: toBuf(slotAad(ownerId, mode, saltHex)), tagLength: 128},
      wrapKey,
      toBuf(rawDataKey)
    )
  );
  return Object.freeze({salt: saltHex, nonce: toHex(nonce), ciphertext: toHex(cipher)});
}

async function unsealDataKey(
  slot: VaultKeySlot,
  wrapKey: CryptoKey,
  ownerId: string,
  mode: 'pin' | 'recovery'
): Promise<Uint8Array> {
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: toBuf(fromHex(slot.nonce)), additionalData: toBuf(slotAad(ownerId, mode, slot.salt)), tagLength: 128},
      wrapKey,
      toBuf(fromHex(slot.ciphertext))
    )
  );
  if (plain.byteLength !== 32) {
    plain.fill(0);
    throw new Error('VAULT_KEY_LENGTH');
  }
  return plain;
}

const importAes = (raw: Uint8Array): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', toBuf(raw), {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);

const lockoutMs = (failures: number): number =>
  failures >= 10 ? 900_000 : failures >= 8 ? 300_000 : failures >= 5 ? 30_000 : 0;

export function createMemoryVaultStore(): VaultStorePort {
  const map = new Map<string, VaultRecord>();
  return Object.freeze({
    async get(key: string): Promise<VaultRecord | null> {
      const v = map.get(key);
      return v ? structuredClone(v) : null;
    },
    async put(key: string, value: VaultRecord): Promise<void> {
      map.set(key, structuredClone(value));
    },
    async listKeys() {
      return Object.freeze([...map.keys()]);
    },
    close() {}
  });
}

export function createIndexedDbVaultStore(dbName = DB_NAME_DEFAULT): VaultStorePort {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const openDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE_NAME)) {
            req.result.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reject(req.error ?? new Error('VAULT_DB_OPEN'));
        };
      });
    }
    return dbPromise;
  };
  return Object.freeze({
    async get(key: string) {
      const db = await openDb();
      return new Promise<VaultRecord | null>((resolve, reject) => {
        const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as VaultRecord | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('VAULT_DB_READ'));
      });
    },
    async put(key: string, value: VaultRecord) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite', {durability: 'strict'});
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('VAULT_DB_WRITE'));
        tx.onabort = () => reject(tx.error ?? new Error('VAULT_DB_ABORT'));
      });
    },
    async listKeys(): Promise<readonly string[]> {
      const db = await openDb();
      return new Promise<readonly string[]>((resolve, reject) => {
        const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAllKeys();
        req.onsuccess = () => resolve((req.result as string[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('VAULT_DB_KEYS'));
      });
    },
    close() {
      if (dbPromise) {
        dbPromise.then(d => d.close()).catch(() => {});
        dbPromise = null;
      }
    }
  });
}

export function createWebKeyVault(options: {store?: VaultStorePort; clock?: () => number} = {}) {
  const store = options.store ?? createIndexedDbVaultStore();
  const clock = options.clock ?? (() => Date.now());
  const keyOf = (ownerId: string) => `owner:${checkOwner(ownerId)}`;

  async function read(ownerId: string): Promise<VaultRecord | null> {
    const rec = await store.get(keyOf(ownerId));
    return rec && rec.version === 1 && rec.ownerId === ownerId ? rec : null;
  }

  return Object.freeze({
    async exists(ownerId: string): Promise<boolean> {
      return (await read(checkOwner(ownerId))) !== null;
    },

    async getStatus(ownerId: string) {
      const rec = await read(checkOwner(ownerId));
      if (!rec) return Object.freeze({initialized: false, failures: 0, retryAfterMs: 0, meta: null as VaultMeta | null});
      const retryAfterMs = Math.max(0, rec.blockedUntil - clock());
      return Object.freeze({
        initialized: true,
        failures: rec.failures,
        retryAfterMs,
        meta: Object.freeze({...rec.meta})
      });
    },

    async setup(input: {ownerId: string; pin: string; businessName: string; upiId?: string; selfWaNumber?: string}) {
      const owner = checkOwner(input.ownerId);
      checkPin(input.pin);
      if (await read(owner)) throw new Error('VAULT_ALREADY_EXISTS');

      const rawDataKey = crypto.getRandomValues(new Uint8Array(32));
      const rawRecovery = crypto.getRandomValues(new Uint8Array(32));
      const recoveryHex = toHex(rawRecovery);
      rawRecovery.fill(0);

      try {
        const pinSalt = crypto.getRandomValues(new Uint8Array(16));
        const recSalt = crypto.getRandomValues(new Uint8Array(16));
        const pinSlot = await sealDataKey(rawDataKey, await derivePinWrapKey(input.pin, pinSalt), owner, 'pin', toHex(pinSalt));
        const recoverySlot = await sealDataKey(rawDataKey, await deriveRecoveryWrapKey(recoveryHex, recSalt, owner), owner, 'recovery', toHex(recSalt));
        const dataKey = await importAes(rawDataKey);

        const rec: VaultRecord = {
          version: 1,
          ownerId: owner,
          createdAt: clock(),
          pinSlot,
          recoverySlot,
          failures: 0,
          blockedUntil: 0,
          meta: {
            businessName: input.businessName.trim().slice(0, 120) || 'व्याज हिशोब',
            upiId: (input.upiId ?? '').trim().slice(0, 120),
            selfWaNumber: (input.selfWaNumber ?? '').replace(/[^0-9]/g, '').slice(0, 15),
            dbName: `vyaj-prod-${owner}`
          },
          heads: {}
        };
        await store.put(keyOf(owner), rec);
        return Object.freeze({
          ownerId: owner,
          dataKey,
          recoveryKeyHex: recoveryHex,
          recoveryKeyFormatted: formatRecoveryKey(recoveryHex),
          meta: Object.freeze({...rec.meta})
        });
      } finally {
        rawDataKey.fill(0);
      }
    },

    async unlockWithPin(ownerId: string, pin: string) {
      const owner = checkOwner(ownerId);
      checkPin(pin);
      const rec = await read(owner);
      if (!rec) throw new Error('VAULT_MISSING');

      const now = clock();
      if (rec.blockedUntil > now) {
        throw new VaultPinError('PIN_LOCKED', rec.failures, rec.blockedUntil - now);
      }

      let rawDataKey: Uint8Array;
      try {
        rawDataKey = await unsealDataKey(rec.pinSlot, await derivePinWrapKey(pin, fromHex(rec.pinSlot.salt)), owner, 'pin');
      } catch {
        const failures = rec.failures + 1;
        const wait = lockoutMs(failures);
        await store.put(keyOf(owner), {...rec, failures, blockedUntil: wait > 0 ? now + wait : 0});
        throw new VaultPinError('PIN_INVALID', failures, wait);
      }

      try {
        const dataKey = await importAes(rawDataKey);
        if (rec.failures !== 0 || rec.blockedUntil !== 0) {
          await store.put(keyOf(owner), {...rec, failures: 0, blockedUntil: 0});
        }
        return Object.freeze({
          ownerId: owner,
          dataKey,
          meta: Object.freeze({...rec.meta}),
          heads: Object.freeze({...rec.heads})
        });
      } finally {
        rawDataKey.fill(0);
      }
    },

    async changePin(ownerId: string, oldPin: string, newPin: string): Promise<boolean> {
      const owner = checkOwner(ownerId);
      checkPin(oldPin);
      checkPin(newPin);
      if (oldPin === newPin) throw new RangeError('PIN_UNCHANGED');
      const rec = await read(owner);
      if (!rec) throw new Error('VAULT_MISSING');
      const now = clock();
      if (rec.blockedUntil > now) {
        throw new VaultPinError('PIN_LOCKED', rec.blockedUntil - now, rec.failures);
      }

      let rawDataKey: Uint8Array;
      try {
        rawDataKey = await unsealDataKey(
          rec.pinSlot,
          await derivePinWrapKey(oldPin, fromHex(rec.pinSlot.salt)),
          owner,
          'pin'
        );
      } catch {
        const failures = rec.failures + 1;
        const lockMs = lockoutMsFor(failures);
        await store.put(keyOf(owner), {...rec, failures, blockedUntil: lockMs > 0 ? now + lockMs : 0});
        throw new VaultPinError('PIN_INVALID', lockMs, failures);
      }

      try {
        const newSalt = crypto.getRandomValues(new Uint8Array(16));
        const pinSlot = await sealDataKey(rawDataKey, await derivePinWrapKey(newPin, newSalt), owner, 'pin', toHex(newSalt));
        await store.put(keyOf(owner), {...rec, pinSlot, failures: 0, blockedUntil: 0});
        return true;
      } finally {
        rawDataKey.fill(0);
      }
    },

    async resetPinWithRecovery(ownerId: string, recoveryInput: string, newPin: string): Promise<boolean> {
      const owner = checkOwner(ownerId);
      const recoveryHex = normalizeRecoveryKey(recoveryInput);
      checkPin(newPin);
      const rec = await read(owner);
      if (!rec) throw new Error('VAULT_MISSING');

      let rawDataKey: Uint8Array;
      try {
        rawDataKey = await unsealDataKey(
          rec.recoverySlot,
          await deriveRecoveryWrapKey(recoveryHex, fromHex(rec.recoverySlot.salt), owner),
          owner,
          'recovery'
        );
      } catch {
        throw new Error('RECOVERY_KEY_INVALID');
      }

      try {
        const newSalt = crypto.getRandomValues(new Uint8Array(16));
        const pinSlot = await sealDataKey(rawDataKey, await derivePinWrapKey(newPin, newSalt), owner, 'pin', toHex(newSalt));
        await store.put(keyOf(owner), {...rec, pinSlot, failures: 0, blockedUntil: 0});
        return true;
      } finally {
        rawDataKey.fill(0);
      }
    },

    async saveConfirmedHead(ownerId: string, stream: string, head: {revision: number; anchor: string}): Promise<ConfirmedHead> {
      const owner = checkOwner(ownerId);
      const s = checkStream(stream);
      const h = checkAnchor(head.anchor);
      if (!Number.isSafeInteger(head.revision) || head.revision < 0) throw new RangeError('VAULT_REVISION');
      const rec = await read(owner);
      if (!rec) throw new Error('VAULT_MISSING');
      const prev = rec.heads[s];
      if (prev && head.revision < prev.revision) throw new Error('VAULT_HEAD_REWIND');
      const saved: ConfirmedHead = Object.freeze({revision: head.revision, anchor: h, updatedAt: clock()});
      await store.put(keyOf(owner), {...rec, heads: {...rec.heads, [s]: saved}});
      return saved;
    },

    async getConfirmedHead(ownerId: string, stream: string): Promise<ConfirmedHead | null> {
      const rec = await read(checkOwner(ownerId));
      const head = rec?.heads[checkStream(stream)];
      return head ? Object.freeze({...head}) : null;
    },

    async setActiveStream(ownerId: string, stream: string): Promise<VaultMeta> {
      const owner = checkOwner(ownerId);
      const s = checkStream(stream);
      const rec = await read(owner);
      if (!rec) throw new Error('VAULT_MISSING');
      const nextMeta: VaultMeta = Object.freeze({...rec.meta, activeStream: s});
      await store.put(keyOf(owner), {...rec, meta: nextMeta});
      return nextMeta;
    },

    async listStreams(ownerId: string): Promise<readonly Readonly<{stream: string; revision: number; anchor: string; updatedAt: number; active: boolean}>[]> {
      const owner = checkOwner(ownerId);
      const rec = await read(owner);
      if (!rec) return Object.freeze([]);
      const activeStream = rec.meta.activeStream ?? 'business-ledger-v1';
      return Object.freeze(
        Object.entries(rec.heads)
          .map(([stream, head]) => Object.freeze({
            stream,
            revision: head.revision,
            anchor: head.anchor,
            updatedAt: head.updatedAt,
            active: stream === activeStream
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt || a.stream.localeCompare(b.stream))
      );
    },

    close() { store.close(); }
  });
}
