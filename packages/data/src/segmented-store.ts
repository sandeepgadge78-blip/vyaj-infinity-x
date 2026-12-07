// Segmented AES-256-GCM Storage Engine (breaks 2,000-event ceiling -> 100,000+ events).
// Stores immutable 500-event sealed encrypted segments + chained SHA-256 manifest + atomic CAS.

const DEFAULT_SEG_SIZE = 500;
const MAX_SEGMENTS = 200;
const MAX_WIRE_LEN = 131072;
const MAX_BATCH = 64;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal: true});

export interface SealedSegment {
  readonly version: 1;
  readonly owner: string;
  readonly stream: string;
  readonly index: number;
  readonly startRev: number;
  readonly endRev: number;
  readonly prevHash: string;
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
  readonly hash: string;
}

export interface SegmentMeta {
  readonly index: number;
  readonly startRev: number;
  readonly endRev: number;
  readonly hash: string;
}

export interface SegmentManifest {
  readonly version: 1;
  readonly owner: string;
  readonly stream: string;
  readonly segmentSize: number;
  readonly totalRevision: number;
  readonly segments: readonly SegmentMeta[];
  readonly headAnchor: string;
}

export interface SegmentPort {
  getManifest(owner: string, stream: string): Promise<SegmentManifest | null>;
  getSegment(owner: string, stream: string, index: number): Promise<SealedSegment | null>;
  commitAtomic(args: {
    owner: string;
    stream: string;
    expectedAnchor: string | null;
    nextManifest: SegmentManifest;
    writes: readonly SealedSegment[];
  }): Promise<void>;
  close(): void;
}

const toBuf = (u: Uint8Array): ArrayBuffer => { const b = new ArrayBuffer(u.byteLength); new Uint8Array(b).set(u); return b; };
const toHex = (b: Uint8Array): string => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (data: Uint8Array): Promise<string> => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', toBuf(data))));

function checkId(v: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(v)) throw new RangeError('SEG_ID');
  return v;
}

function checkKey(key: CryptoKey): void {
  if (
    key.type !== 'secret' ||
    key.algorithm.name !== 'AES-GCM' ||
    (key.algorithm as AesKeyAlgorithm).length !== 256 ||
    key.extractable ||
    !key.usages.includes('encrypt') ||
    !key.usages.includes('decrypt')
  ) {
    throw new Error('KEY_POLICY');
  }
}

function checkWires(wires: readonly string[]): readonly string[] {
  if (!Array.isArray(wires)) throw new RangeError('SEG_WIRES');
  return Object.freeze(
    wires.map(w => {
      if (typeof w !== 'string' || w.length < 1 || w.length > MAX_WIRE_LEN) throw new RangeError('SEG_WIRE');
      return w;
    })
  );
}

const segAad = (owner: string, stream: string, index: number, startRev: number, endRev: number, prevHash: string): Uint8Array =>
  enc.encode(JSON.stringify(['vyaj-seg-v1', owner, stream, index, startRev, endRev, prevHash]));

async function computeSegmentHash(
  owner: string,
  stream: string,
  index: number,
  startRev: number,
  endRev: number,
  prevHash: string,
  nonce: Uint8Array,
  ciphertext: Uint8Array
): Promise<string> {
  const hdr = segAad(owner, stream, index, startRev, endRev, prevHash);
  const all = new Uint8Array(hdr.length + nonce.length + ciphertext.length);
  all.set(hdr, 0);
  all.set(nonce, hdr.length);
  all.set(ciphertext, hdr.length + nonce.length);
  return sha256Hex(all);
}

async function sealSegment(args: {
  owner: string;
  stream: string;
  index: number;
  startRev: number;
  prevHash: string;
  wires: readonly string[];
  key: CryptoKey;
}): Promise<SealedSegment> {
  checkKey(args.key);
  const safe = checkWires(args.wires);
  const endRev = args.startRev + safe.length;
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plain = enc.encode(JSON.stringify(safe));
  try {
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        {name: 'AES-GCM', iv: toBuf(nonce), additionalData: toBuf(segAad(args.owner, args.stream, args.index, args.startRev, endRev, args.prevHash)), tagLength: 128},
        args.key,
        toBuf(plain)
      )
    );
    const hash = await computeSegmentHash(args.owner, args.stream, args.index, args.startRev, endRev, args.prevHash, nonce, ciphertext);
    return Object.freeze({
      version: 1,
      owner: args.owner,
      stream: args.stream,
      index: args.index,
      startRev: args.startRev,
      endRev,
      prevHash: args.prevHash,
      nonce,
      ciphertext,
      hash
    });
  } finally {
    plain.fill(0);
  }
}

async function openSegment(
  row: SealedSegment | null,
  expect: {owner: string; stream: string; index: number; startRev: number; prevHash: string; expectedHash: string; key: CryptoKey}
): Promise<{readonly wires: readonly string[]; readonly hash: string}> {
  checkKey(expect.key);
  if (
    !row ||
    row.version !== 1 ||
    row.owner !== expect.owner ||
    row.stream !== expect.stream ||
    row.index !== expect.index ||
    row.startRev !== expect.startRev ||
    row.prevHash !== expect.prevHash
  ) {
    throw new Error('SEG_BINDING');
  }
  const nonce = Uint8Array.from(row.nonce);
  const ciphertext = Uint8Array.from(row.ciphertext);
  const hash = await computeSegmentHash(row.owner, row.stream, row.index, row.startRev, row.endRev, row.prevHash, nonce, ciphertext);
  if (hash !== expect.expectedHash) throw new Error('SEG_HASH_CONFLICT');
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: toBuf(nonce), additionalData: toBuf(segAad(row.owner, row.stream, row.index, row.startRev, row.endRev, row.prevHash)), tagLength: 128},
      expect.key,
      toBuf(ciphertext)
    )
  );
  try {
    const wires = checkWires(JSON.parse(dec.decode(plain)) as string[]);
    if (row.startRev + wires.length !== row.endRev) throw new Error('SEG_REVISION_MISMATCH');
    return Object.freeze({wires, hash});
  } finally {
    plain.fill(0);
  }
}

const headHash = (owner: string, stream: string, totalRevision: number, hashes: readonly string[]): Promise<string> =>
  sha256Hex(enc.encode(JSON.stringify(['vyaj-seg-head-v1', owner, stream, totalRevision, hashes])));

export function createMemorySegmentPort(): SegmentPort {
  const manifests = new Map<string, SegmentManifest>();
  const segments = new Map<string, SealedSegment>();
  const mk = (o: string, s: string) => `${o}\0${s}`;
  const sk = (o: string, s: string, i: number) => `${o}\0${s}\0${i}`;
  return Object.freeze({
    async getManifest(owner: string, stream: string): Promise<SegmentManifest | null> {
      const v = manifests.get(mk(owner, stream));
      return v ? structuredClone(v) : null;
    },
    async getSegment(owner: string, stream: string, index: number): Promise<SealedSegment | null> {
      const v = segments.get(sk(owner, stream, index));
      return v ? structuredClone(v) : null;
    },
    async commitAtomic({owner, stream, expectedAnchor, nextManifest, writes}: Parameters<SegmentPort['commitAtomic']>[0]): Promise<void> {
      const cur = manifests.get(mk(owner, stream)) ?? null;
      if (expectedAnchor === null) {
        if (cur !== null) throw new Error('SEG_ALREADY_EXISTS');
      } else if (!cur || cur.headAnchor !== expectedAnchor) {
        throw new Error('SEG_CONFLICT');
      }
      for (const seg of writes) segments.set(sk(owner, stream, seg.index), structuredClone(seg));
      manifests.set(mk(owner, stream), structuredClone(nextManifest));
    },
    close() {}
  });
}

export function createIndexedDbSegmentPort(dbName: string): SegmentPort {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const openDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('manifests')) req.result.createObjectStore('manifests');
          if (!req.result.objectStoreNames.contains('segments')) req.result.createObjectStore('segments');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reject(req.error ?? new Error('SEG_DB_OPEN'));
        };
      });
    }
    return dbPromise;
  };
  return Object.freeze({
    async getManifest(owner: string, stream: string): Promise<SegmentManifest | null> {
      const db = await openDb();
      return new Promise<SegmentManifest | null>((res, rej) => {
        const r = db.transaction('manifests', 'readonly').objectStore('manifests').get([owner, stream]);
        r.onsuccess = () => res((r.result as SegmentManifest | undefined) ?? null);
        r.onerror = () => rej(r.error ?? new Error('SEG_DB_READ'));
      });
    },
    async getSegment(owner: string, stream: string, index: number): Promise<SealedSegment | null> {
      const db = await openDb();
      return new Promise<SealedSegment | null>((res, rej) => {
        const r = db.transaction('segments', 'readonly').objectStore('segments').get([owner, stream, index]);
        r.onsuccess = () => res((r.result as SealedSegment | undefined) ?? null);
        r.onerror = () => rej(r.error ?? new Error('SEG_DB_READ'));
      });
    },
    async commitAtomic({owner, stream, expectedAnchor, nextManifest, writes}: Parameters<SegmentPort['commitAtomic']>[0]): Promise<void> {
      const db = await openDb();
      return new Promise<void>((res, rej) => {
        const tx = db.transaction(['manifests', 'segments'], 'readwrite', {durability: 'strict'});
        const mStore = tx.objectStore('manifests');
        const sStore = tx.objectStore('segments');
        let err: Error | null = null;
        const r = mStore.get([owner, stream]);
        r.onsuccess = () => {
          const cur = (r.result as SegmentManifest | undefined) ?? null;
          if (expectedAnchor === null) {
            if (cur !== null) { err = new Error('SEG_ALREADY_EXISTS'); tx.abort(); return; }
          } else if (!cur || cur.headAnchor !== expectedAnchor) {
            err = new Error('SEG_CONFLICT'); tx.abort(); return;
          }
          for (const seg of writes) sStore.put(seg, [owner, stream, seg.index]);
          mStore.put(nextManifest, [owner, stream]);
        };
        r.onerror = () => { err = r.error ?? new Error('SEG_DB_READ'); tx.abort(); };
        tx.oncomplete = () => res();
        tx.onabort = () => rej(err ?? tx.error ?? new Error('SEG_DB_ABORT'));
        tx.onerror = () => rej(err ?? tx.error ?? new Error('SEG_DB_WRITE'));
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

export async function verifyAndOpenRemoteSegments(args: {
  owner: string;
  stream: string;
  totalRevision: number;
  expectedHeadAnchor: string;
  segments: readonly SealedSegment[];
  key: CryptoKey;
}): Promise<Readonly<{revision: number; anchor: string; segments: number; log: readonly string[]}>> {
  const owner = checkId(args.owner);
  const stream = checkId(args.stream);
  checkKey(args.key);
  if (!Array.isArray(args.segments) || args.segments.length === 0) throw new Error('REMOTE_SEGMENTS_EMPTY');

  const sorted = [...args.segments].sort((a, b) => a.index - b.index);
  const recomputedHead = await headHash(owner, stream, args.totalRevision, sorted.map(s => s.hash));
  if (recomputedHead !== args.expectedHeadAnchor) throw new Error('REMOTE_HEAD_ANCHOR_MISMATCH');

  const log: string[] = [];
  let prev = '0'.repeat(64);
  let start = 0;
  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i]!;
    if (seg.index !== i) throw new Error('REMOTE_SEGMENT_INDEX_GAP');
    const opened = await openSegment(seg, {
      owner,
      stream,
      index: i,
      startRev: start,
      prevHash: prev,
      expectedHash: seg.hash,
      key: args.key
    });
    for (const w of opened.wires) log.push(w);
    prev = opened.hash;
    start += opened.wires.length;
  }
  if (start !== args.totalRevision) throw new Error('REMOTE_TOTAL_REVISION_MISMATCH');
  return Object.freeze({
    revision: args.totalRevision,
    anchor: recomputedHead,
    segments: sorted.length,
    log: Object.freeze(log)
  });
}

export function createSegmentedStore(config: {
  port: SegmentPort;
  owner: string;
  stream: string;
  key: CryptoKey;
  segmentSize?: number;
}) {
  const owner = checkId(config.owner);
  const stream = checkId(config.stream);
  checkKey(config.key);
  const segmentSize = config.segmentSize ?? DEFAULT_SEG_SIZE;
  if (!Number.isSafeInteger(segmentSize) || segmentSize < 10 || segmentSize > 2000) throw new RangeError('SEG_SIZE');

  return Object.freeze({
    async initialize() {
      const genesis = await sealSegment({owner, stream, index: 0, startRev: 0, prevHash: '0'.repeat(64), wires: [], key: config.key});
      const anchor = await headHash(owner, stream, 0, [genesis.hash]);
      const nextManifest: SegmentManifest = {
        version: 1,
        owner,
        stream,
        segmentSize,
        totalRevision: 0,
        segments: [{index: 0, startRev: 0, endRev: 0, hash: genesis.hash}],
        headAnchor: anchor
      };
      await config.port.commitAtomic({owner, stream, expectedAnchor: null, nextManifest, writes: [genesis]});
      return Object.freeze({revision: 0, anchor, segments: 1});
    },

    async readAll(expectedAnchor?: string) {
      const m = await config.port.getManifest(owner, stream);
      if (!m || m.version !== 1 || m.owner !== owner || m.stream !== stream) throw new Error('SEG_MISSING');
      const recomputed = await headHash(owner, stream, m.totalRevision, m.segments.map(s => s.hash));
      if (recomputed !== m.headAnchor) throw new Error('SEG_HEAD_CORRUPT');
      if (expectedAnchor !== undefined && expectedAnchor !== m.headAnchor) throw new Error('ANCHOR_CONFLICT');

      const log: string[] = [];
      let prev = '0'.repeat(64);
      let start = 0;
      for (let i = 0; i < m.segments.length; i++) {
        const meta = m.segments[i]!;
        const opened = await openSegment(await config.port.getSegment(owner, stream, i), {
          owner,
          stream,
          index: i,
          startRev: start,
          prevHash: prev,
          expectedHash: meta.hash,
          key: config.key
        });
        for (const w of opened.wires) log.push(w);
        prev = opened.hash;
        start += opened.wires.length;
      }
      if (start !== m.totalRevision) throw new Error('SEG_TOTAL_MISMATCH');
      return Object.freeze({revision: m.totalRevision, anchor: m.headAnchor, segments: m.segments.length, log: Object.freeze(log)});
    },

    async appendWires(newWires: readonly string[], expectedRevision: number, expectedAnchor: string) {
      const batch = checkWires(newWires);
      if (batch.length === 0 || batch.length > MAX_BATCH) throw new RangeError('SEG_BATCH_SIZE');
      const m = await config.port.getManifest(owner, stream);
      if (!m) throw new Error('SEG_MISSING');
      if (m.totalRevision !== expectedRevision) throw new Error('VERSION_CONFLICT');
      if (m.headAnchor !== expectedAnchor) throw new Error('ANCHOR_CONFLICT');

      const lastIdx = m.segments.length - 1;
      const lastMeta = m.segments[lastIdx]!;
      const prevOfTail = lastIdx === 0 ? '0'.repeat(64) : m.segments[lastIdx - 1]!.hash;
      const tail = await openSegment(await config.port.getSegment(owner, stream, lastIdx), {
        owner,
        stream,
        index: lastIdx,
        startRev: lastMeta.startRev,
        prevHash: prevOfTail,
        expectedHash: lastMeta.hash,
        key: config.key
      });

      const combined = [...tail.wires, ...batch];
      const writes: SealedSegment[] = [];
      const nextSegs: SegmentMeta[] = m.segments.slice(0, lastIdx);
      let cur = 0;
      let idx = lastIdx;
      let sRev = lastMeta.startRev;
      let pHash = prevOfTail;

      while (cur < combined.length) {
        if (idx >= MAX_SEGMENTS) throw new RangeError('SEG_MAX_CAPACITY');
        const chunk = combined.slice(cur, cur + m.segmentSize);
        const sealed = await sealSegment({owner, stream, index: idx, startRev: sRev, prevHash: pHash, wires: chunk, key: config.key});
        writes.push(sealed);
        nextSegs.push({index: idx, startRev: sRev, endRev: sealed.endRev, hash: sealed.hash});
        cur += chunk.length;
        sRev = sealed.endRev;
        pHash = sealed.hash;
        idx++;
      }

      const totalRevision = m.totalRevision + batch.length;
      const anchor = await headHash(owner, stream, totalRevision, nextSegs.map(s => s.hash));
      await config.port.commitAtomic({
        owner,
        stream,
        expectedAnchor,
        writes,
        nextManifest: {...m, totalRevision, segments: nextSegs, headAnchor: anchor}
      });
      return Object.freeze({revision: totalRevision, anchor, segments: nextSegs.length, segmentsWritten: writes.length});
    },

    close() { config.port.close(); }
  });
}
