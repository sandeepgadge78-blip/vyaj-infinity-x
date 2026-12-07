// Production Firebase Owner Auth Gateway & Spark-Bounded Encrypted Segment Sync.
// Strictly fail-closed: only verified ownerUid on configured projectId via password/google.com.
// Only uploads AES-256-GCM encrypted segments; never sends plaintext financial records.

import type {SealedSegment, SegmentManifest, SegmentPort} from '@vyaj/data';

export interface FirebaseAuthUserLike {
  readonly uid: string;
  readonly isAnonymous: boolean;
  readonly emailVerified: boolean;
}

export interface FirebaseTokenResultLike {
  readonly claims: Readonly<{
    aud?: string;
    iss?: string;
    sub?: string;
    iat?: number;
    exp?: number;
    firebase?: {readonly sign_in_provider?: string};
  }>;
}

export interface FirebaseAuthSdkAdapter {
  onIdTokenChanged(auth: unknown, onNext: () => void, onError: () => void): () => void;
  getIdTokenResult(user: FirebaseAuthUserLike, forceRefresh: boolean): Promise<FirebaseTokenResultLike>;
  signInWithEmailAndPassword(auth: unknown, email: string, password: string): Promise<unknown>;
  signInWithPopup(auth: unknown, provider: unknown): Promise<unknown>;
  GoogleAuthProvider: new () => unknown;
  signOut(auth: unknown): Promise<void>;
}

export interface FirebaseAuthLike {
  readonly app?: {readonly options?: {readonly projectId?: string}};
  readonly currentUser: FirebaseAuthUserLike | null;
}

export interface FirebaseOwnerConfig {
  readonly projectId: string;
  readonly ownerUid: string;
}

const LEASE_MS = 300_000;

export class ProductionFirebaseOwnerGateway {
  readonly #auth: FirebaseAuthLike;
  readonly #sdk: FirebaseAuthSdkAdapter;
  readonly #projectId: string;
  readonly #ownerUid: string;
  readonly #clock: () => number;
  readonly #unsubscribe: () => void;
  #observed = false;
  #disposed = false;
  #signedOut = false;
  #seenClock = 0;
  #lease: {user: FirebaseAuthUserLike; until: number} | null = null;

  constructor(args: {
    auth: FirebaseAuthLike;
    sdk: FirebaseAuthSdkAdapter;
    config: FirebaseOwnerConfig;
    clock?: () => number;
    onIdentityChange?: () => void;
  }) {
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(args.config.projectId)) throw new RangeError('FIREBASE_PROJECT_ID');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(args.config.ownerUid)) throw new RangeError('FIREBASE_OWNER_UID');
    if (args.auth.app?.options?.projectId !== args.config.projectId) throw new Error('FIREBASE_PROJECT_MISMATCH');

    this.#auth = args.auth;
    this.#sdk = args.sdk;
    this.#projectId = args.config.projectId;
    this.#ownerUid = args.config.ownerUid;
    this.#clock = args.clock ?? (() => Date.now());

    this.#unsubscribe = args.sdk.onIdTokenChanged(
      args.auth,
      () => {
        if (!this.#disposed) {
          this.#observed = true;
          this.#lease = null;
          args.onIdentityChange?.();
        }
      },
      () => {
        if (!this.#disposed) {
          this.#observed = false;
          this.#lease = null;
          args.onIdentityChange?.();
        }
      }
    );
  }

  #now(): number {
    const t = this.#clock();
    if (!Number.isSafeInteger(t) || t < 0 || t < this.#seenClock) {
      this.#lease = null;
      throw new Error('AUTH_CLOCK_INVALID');
    }
    this.#seenClock = t;
    return t;
  }

  #currentVerifiedUser(): FirebaseAuthUserLike {
    if (this.#disposed) throw new Error('GATEWAY_DISPOSED');
    const u = this.#auth.currentUser;
    if (!u || this.#signedOut || !this.#observed || u.uid !== this.#ownerUid || u.isAnonymous || !u.emailVerified) {
      throw new Error('OWNER_DENIED');
    }
    return u;
  }

  async signInEmail(email: string, password: string): Promise<void> {
    if (this.#disposed) throw new Error('GATEWAY_DISPOSED');
    this.#signedOut = true;
    this.#lease = null;
    await this.#sdk.signInWithEmailAndPassword(this.#auth, email, password);
    this.#observed = true;
    this.#signedOut = false;
    this.#currentVerifiedUser();
  }

  async signInGoogle(): Promise<void> {
    if (this.#disposed) throw new Error('GATEWAY_DISPOSED');
    this.#signedOut = true;
    this.#lease = null;
    await this.#sdk.signInWithPopup(this.#auth, new this.#sdk.GoogleAuthProvider());
    this.#observed = true;
    this.#signedOut = false;
    this.#currentVerifiedUser();
  }

  async verifyOwnerSession(): Promise<Readonly<{uid: string; projectId: string; leaseUntil: number}>> {
    const user = this.#currentVerifiedUser();
    const res = await this.#sdk.getIdTokenResult(user, false);
    const c = res.claims;
    const now = this.#now();
    const provider = c.firebase?.sign_in_provider;
    if (
      c.aud !== this.#projectId ||
      c.iss !== `https://securetoken.google.com/${this.#projectId}` ||
      c.sub !== this.#ownerUid ||
      (provider !== 'password' && provider !== 'google.com') ||
      typeof c.iat !== 'number' ||
      typeof c.exp !== 'number' ||
      c.iat * 1000 > now + 60_000 ||
      c.exp <= c.iat ||
      c.exp * 1000 <= now
    ) {
      this.#lease = null;
      throw new Error('TOKEN_POLICY_DENIED');
    }
    const until = Math.min(c.exp * 1000, now + LEASE_MS);
    this.#lease = {user, until};
    return Object.freeze({uid: this.#ownerUid, projectId: this.#projectId, leaseUntil: until});
  }

  assertActiveLease(): true {
    const user = this.#currentVerifiedUser();
    if (!this.#lease || this.#lease.user.uid !== user.uid || this.#now() >= this.#lease.until) {
      this.#lease = null;
      throw new Error('IDENTITY_LEASE_REQUIRED');
    }
    return true;
  }

  async signOut(): Promise<void> {
    this.#signedOut = true;
    this.#lease = null;
    await this.#sdk.signOut(this.#auth);
  }

  dispose(): void {
    if (!this.#disposed) {
      this.#disposed = true;
      this.#lease = null;
      this.#unsubscribe();
    }
  }
}

// Remote encrypted segment repository port (Spark free-tier bounded operations).
export interface RemoteEncryptedSegmentRecord {
  readonly version: 1;
  readonly stream: string;
  readonly index: number;
  readonly startRev: number;
  readonly endRev: number;
  readonly prevHash: string;
  readonly hash: string;
  readonly nonce: string;
  readonly ciphertext: string;
  readonly updatedAt: number;
}

export interface RemoteSegmentTransport {
  getMeta(uid: string, stream: string): Promise<Readonly<{totalRevision: number; headAnchor: string; segmentCount: number}> | null>;
  listSegmentHashes(uid: string, stream: string): Promise<readonly Readonly<{index: number; hash: string}>[]>;
  fetchAllSegments?(uid: string, stream: string): Promise<readonly RemoteEncryptedSegmentRecord[]>;
  putEncryptedSegment(uid: string, stream: string, segment: RemoteEncryptedSegmentRecord): Promise<void>;
  commitMetaMonotonic(uid: string, stream: string, meta: {
    version: 1;
    totalRevision: number;
    headAnchor: string;
    segmentCount: number;
    updatedAt: number;
  }, expectedPrevRevision: number | null): Promise<void>;
}

const bytesToHex = (b: Uint8Array): string => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
function hexToBytes(hex: string): Uint8Array {
  if (!/^[a-f0-9]*$/i.test(hex) || hex.length % 2 !== 0) throw new RangeError('HEX_INVALID');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export type SyncStatus = 'in-sync' | 'pushed' | 'remote-ahead-review-required' | 'conflict-review-required';

export function createFirestoreSegmentSync(args: {
  localPort: SegmentPort;
  remote: RemoteSegmentTransport;
  guard: () => void;
  clock?: () => number;
}) {
  const clock = args.clock ?? (() => Date.now());

  return Object.freeze({
    async pushEncryptedSegments(
      remoteOwnerUid: string,
      stream: string,
      localOwnerId: string = remoteOwnerUid
    ): Promise<Readonly<{
      status: SyncStatus;
      localRevision: number;
      remoteRevision: number;
      uploadedSegments: number;
    }>> {
      args.guard();
      const localManifest: SegmentManifest | null = await args.localPort.getManifest(localOwnerId, stream);
      if (!localManifest) throw new Error('LOCAL_MANIFEST_MISSING');

      const remoteMeta = await args.remote.getMeta(remoteOwnerUid, stream);
      const remoteRev = remoteMeta?.totalRevision ?? 0;

      if (remoteMeta && remoteMeta.totalRevision === localManifest.totalRevision) {
        if (remoteMeta.headAnchor === localManifest.headAnchor) {
          return Object.freeze({status: 'in-sync', localRevision: localManifest.totalRevision, remoteRevision: remoteRev, uploadedSegments: 0});
        }
        // Same revision but different hash -> conflict! Never auto-overwrite.
        return Object.freeze({status: 'conflict-review-required', localRevision: localManifest.totalRevision, remoteRevision: remoteRev, uploadedSegments: 0});
      }

      if (remoteMeta && remoteMeta.totalRevision > localManifest.totalRevision) {
        return Object.freeze({status: 'remote-ahead-review-required', localRevision: localManifest.totalRevision, remoteRevision: remoteRev, uploadedSegments: 0});
      }

      // Verify sealed remote prefix segments match local manifest (never blind last-write-wins)
      const remoteHashes = await args.remote.listSegmentHashes(remoteOwnerUid, stream);
      const remoteByIdx = new Map(remoteHashes.map(x => [x.index, x.hash]));
      for (let i = 0; i < remoteHashes.length - 1; i++) {
        const expected = localManifest.segments[i]?.hash;
        if (remoteByIdx.get(i) && expected && remoteByIdx.get(i) !== expected) {
          return Object.freeze({status: 'conflict-review-required', localRevision: localManifest.totalRevision, remoteRevision: remoteRev, uploadedSegments: 0});
        }
      }

      let uploaded = 0;
      const now = clock();
      for (const segMeta of localManifest.segments) {
        if (remoteByIdx.get(segMeta.index) === segMeta.hash) continue;
        args.guard();
        const seg: SealedSegment | null = await args.localPort.getSegment(localOwnerId, stream, segMeta.index);
        if (!seg) throw new Error('LOCAL_SEGMENT_MISSING');
        await args.remote.putEncryptedSegment(remoteOwnerUid, stream, {
          version: 1,
          stream,
          index: seg.index,
          startRev: seg.startRev,
          endRev: seg.endRev,
          prevHash: seg.prevHash,
          hash: seg.hash,
          nonce: bytesToHex(seg.nonce),
          ciphertext: bytesToHex(seg.ciphertext),
          updatedAt: now
        });
        uploaded++;
      }

      args.guard();
      await args.remote.commitMetaMonotonic(
        remoteOwnerUid,
        stream,
        {
          version: 1,
          totalRevision: localManifest.totalRevision,
          headAnchor: localManifest.headAnchor,
          segmentCount: localManifest.segments.length,
          updatedAt: now
        },
        remoteMeta ? remoteMeta.totalRevision : null
      );

      return Object.freeze({
        status: 'pushed',
        localRevision: localManifest.totalRevision,
        remoteRevision: localManifest.totalRevision,
        uploadedSegments: uploaded
      });
    },

    // 2-Way Safe Pull: downloads & chain-checks remote encrypted segments without touching active local storage.
    // Caller passes returned bundle into repo.stagePulledSegments() to verify AES-GCM + Trial Balance into a fresh stream.
    async pullEncryptedSegments(argsPull: {
      remoteOwnerUid: string;
      localOwnerId: string;
      remoteStream: string;
    }): Promise<Readonly<{
      remoteStream: string;
      remoteRevision: number;
      headAnchor: string;
      segmentCount: number;
      segments: readonly SealedSegment[];
    }>> {
      args.guard();
      if (typeof args.remote.fetchAllSegments !== 'function') {
        throw new Error('REMOTE_PULL_UNSUPPORTED');
      }
      const remoteMeta = await args.remote.getMeta(argsPull.remoteOwnerUid, argsPull.remoteStream);
      if (!remoteMeta) throw new Error('REMOTE_STREAM_NOT_FOUND');

      const rawSegs = await args.remote.fetchAllSegments(argsPull.remoteOwnerUid, argsPull.remoteStream);
      if (rawSegs.length !== remoteMeta.segmentCount || rawSegs.length === 0) {
        throw new Error('REMOTE_SEGMENT_COUNT_MISMATCH');
      }
      const sorted = [...rawSegs].sort((a, b) => a.index - b.index);
      const genesis = '0'.repeat(64);
      let expectedPrev = genesis;
      const sealed: SealedSegment[] = [];

      for (let i = 0; i < sorted.length; i++) {
        const s = sorted[i]!;
        if (s.index !== i) throw new Error('REMOTE_SEGMENT_INDEX_GAP');
        if (s.prevHash !== expectedPrev) throw new Error('REMOTE_HASH_CHAIN_BROKEN');
        args.guard();
        sealed.push(Object.freeze({
          version: 1,
          owner: argsPull.localOwnerId,
          stream: argsPull.remoteStream,
          index: s.index,
          startRev: s.startRev,
          endRev: s.endRev,
          prevHash: s.prevHash,
          hash: s.hash,
          nonce: hexToBytes(s.nonce),
          ciphertext: hexToBytes(s.ciphertext)
        }));
        expectedPrev = s.hash;
      }

      return Object.freeze({
        remoteStream: argsPull.remoteStream,
        remoteRevision: remoteMeta.totalRevision,
        headAnchor: remoteMeta.headAnchor,
        segmentCount: sealed.length,
        segments: Object.freeze(sealed)
      });
    }
  });
}
