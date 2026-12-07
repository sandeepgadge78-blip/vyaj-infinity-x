// Live Modular Firebase v12 Adapter connecting ProductionFirebaseOwnerGateway + Firestore Encrypted Segment Sync.
// Uses inMemoryPersistence (zero plaintext auth token persistence in browser localStorage).
// Hard-blocks legacy project IDs via validateFirebasePublicConfig().

import {deleteApp, initializeApp, type FirebaseApp} from 'firebase/app';
import {
  browserPopupRedirectResolver,
  getIdTokenResult,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
  type User
} from 'firebase/auth';
import {collection, doc, getDoc, getDocs, getFirestore, runTransaction, setDoc} from 'firebase/firestore';
import {validateFirebasePublicConfig, type FirebasePublicConfig} from './cloud-config.js';
import {
  ProductionFirebaseOwnerGateway,
  type FirebaseAuthLike,
  type FirebaseAuthSdkAdapter,
  type FirebaseAuthUserLike,
  type RemoteEncryptedSegmentRecord,
  type RemoteSegmentTransport
} from './firebase-auth-sync.js';

export interface LiveFirebaseSessionHandle {
  readonly config: FirebasePublicConfig;
  readonly gateway: ProductionFirebaseOwnerGateway;
  readonly remoteTransport: RemoteSegmentTransport;
  sendVerificationEmail(email: string, password: string): Promise<'already-verified' | 'sent'>;
  dispose(): Promise<void>;
}

export async function createLiveFirebaseSession(
  rawConfig: FirebasePublicConfig,
  onIdentityChange?: () => void
): Promise<LiveFirebaseSessionHandle> {
  const cfg = validateFirebasePublicConfig(rawConfig);
  const appName = `vyaj-live-${cfg.projectId}-${Date.now()}`;
  const app: FirebaseApp = initializeApp(
    {
      apiKey: cfg.apiKey,
      appId: cfg.appId,
      projectId: cfg.projectId,
      authDomain: `${cfg.projectId}.firebaseapp.com`
    },
    appName
  );

  const auth: Auth = initializeAuth(app, {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver
  });
  await auth.authStateReady();

  const db = getFirestore(app);

  const sdkAdapter: FirebaseAuthSdkAdapter = {
    onIdTokenChanged(_a, onNext, onError) {
      return onIdTokenChanged(auth, () => onNext(), () => onError());
    },
    async getIdTokenResult(u: FirebaseAuthUserLike, forceRefresh: boolean) {
      const current = auth.currentUser;
      if (!current || current.uid !== u.uid) throw new Error('OWNER_DENIED');
      const res = await getIdTokenResult(current, forceRefresh);
      const claims = res.claims as Record<string, unknown>;
      return {
        claims: {
          aud: typeof claims['aud'] === 'string' ? claims['aud'] : undefined,
          iss: typeof claims['iss'] === 'string' ? claims['iss'] : undefined,
          sub: typeof claims['sub'] === 'string' ? claims['sub'] : undefined,
          iat: typeof claims['iat'] === 'number' ? claims['iat'] : undefined,
          exp: typeof claims['exp'] === 'number' ? claims['exp'] : undefined,
          firebase: claims['firebase'] as {readonly sign_in_provider?: string} | undefined
        }
      };
    },
    async signInWithEmailAndPassword(_a, email, password) {
      return signInWithEmailAndPassword(auth, email, password);
    },
    async signInWithPopup(_a, provider) {
      return signInWithPopup(auth, provider as GoogleAuthProvider);
    },
    GoogleAuthProvider,
    async signOut() {
      await signOut(auth);
    }
  };

  const authLike: FirebaseAuthLike = {
    app: {options: {projectId: cfg.projectId}},
    get currentUser(): FirebaseAuthUserLike | null {
      const u: User | null = auth.currentUser;
      if (!u) return null;
      return {uid: u.uid, isAnonymous: u.isAnonymous, emailVerified: u.emailVerified};
    }
  };

  const gateway = new ProductionFirebaseOwnerGateway({
    auth: authLike,
    sdk: sdkAdapter,
    config: {projectId: cfg.projectId, ownerUid: cfg.ownerUid},
    onIdentityChange
  });

  const remoteTransport: RemoteSegmentTransport = {
    async getMeta(uid, stream) {
      const snap = await getDoc(doc(db, 'users', uid, 'ledgerMeta', stream));
      if (!snap.exists()) return null;
      const d = snap.data() as Record<string, unknown>;
      return Object.freeze({
        totalRevision: Number(d['totalRevision'] ?? 0),
        headAnchor: String(d['headAnchor'] ?? ''),
        segmentCount: Number(d['segmentCount'] ?? 0)
      });
    },
    async listSegmentHashes(uid, stream) {
      const snaps = await getDocs(collection(db, 'users', uid, 'ledgerSegments'));
      const bestByIndex = new Map<number, {index: number; hash: string; endRev: number; updatedAt: number}>();
      snaps.forEach(s => {
        const d = s.data() as Record<string, unknown>;
        if (d['stream'] !== stream || d['version'] !== 1 || typeof d['index'] !== 'number' || typeof d['hash'] !== 'string') return;
        const idx = d['index'];
        const endRev = Number(d['endRev'] ?? 0);
        const updatedAt = Number(d['updatedAt'] ?? 0);
        const prev = bestByIndex.get(idx);
        if (!prev || endRev > prev.endRev || (endRev === prev.endRev && updatedAt >= prev.updatedAt)) {
          bestByIndex.set(idx, {index: idx, hash: d['hash'], endRev, updatedAt});
        }
      });
      return Object.freeze(
        [...bestByIndex.values()]
          .sort((a, b) => a.index - b.index)
          .map(x => Object.freeze({index: x.index, hash: x.hash}))
      );
    },
    async fetchAllSegments(uid, stream) {
      const snaps = await getDocs(collection(db, 'users', uid, 'ledgerSegments'));
      // If multiple immutable versions of an index exist, prefer the highest endRev / updatedAt
      const bestByIndex = new Map<number, RemoteEncryptedSegmentRecord>();
      snaps.forEach(s => {
        const d = s.data() as Record<string, unknown>;
        if (d['stream'] !== stream || d['version'] !== 1) return;
        const idx = Number(d['index']);
        const rec: RemoteEncryptedSegmentRecord = Object.freeze({
          version: 1,
          stream,
          index: idx,
          startRev: Number(d['startRev'] ?? 0),
          endRev: Number(d['endRev'] ?? 0),
          prevHash: String(d['prevHash'] ?? ''),
          hash: String(d['hash'] ?? ''),
          nonce: String(d['nonce'] ?? ''),
          ciphertext: String(d['ciphertext'] ?? ''),
          updatedAt: Number(d['updatedAt'] ?? 0)
        });
        const prev = bestByIndex.get(idx);
        if (!prev || rec.endRev > prev.endRev || (rec.endRev === prev.endRev && rec.updatedAt >= prev.updatedAt)) {
          bestByIndex.set(idx, rec);
        }
      });
      return Object.freeze([...bestByIndex.values()].sort((a, b) => a.index - b.index));
    },
    async putEncryptedSegment(uid, stream, segment) {
      // Immutable doc ID bound to stream + index + hash prefix (matches allow create, disallow update/delete rules)
      const docId = `${stream}_${String(segment.index).padStart(4, '0')}_${segment.hash.slice(0, 12)}`;
      await setDoc(doc(db, 'users', uid, 'ledgerSegments', docId), segment);
    },
    async commitMetaMonotonic(uid, stream, meta, expectedPrevRevision) {
      const ref = doc(db, 'users', uid, 'ledgerMeta', stream);
      await runTransaction(db, async tx => {
        const cur = await tx.get(ref);
        if (expectedPrevRevision === null) {
          if (cur.exists()) throw new Error('REMOTE_META_EXISTS');
          tx.set(ref, meta);
        } else {
          if (!cur.exists()) throw new Error('REMOTE_META_MISSING');
          const liveRev = Number((cur.data() as Record<string, unknown>)['totalRevision'] ?? -1);
          if (liveRev !== expectedPrevRevision) throw new Error('REMOTE_REVISION_CONFLICT');
          tx.set(ref, meta);
        }
      });
    }
  };

  return Object.freeze({
    config: cfg,
    gateway,
    remoteTransport,
    async sendVerificationEmail(email: string, password: string): Promise<'already-verified' | 'sent'> {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      try {
        const u = cred.user;
        const tok = await getIdTokenResult(u, true);
        const c = tok.claims as Record<string, unknown>;
        if (
          u.uid !== cfg.ownerUid ||
          u.isAnonymous ||
          c['aud'] !== cfg.projectId ||
          c['iss'] !== `https://securetoken.google.com/${cfg.projectId}`
        ) {
          throw new Error('OWNER_DENIED');
        }
        if (u.emailVerified) return 'already-verified';
        await sendEmailVerification(u);
        return 'sent';
      } finally {
        await signOut(auth).catch(() => {});
      }
    },
    async dispose() {
      gateway.dispose();
      try {
        await signOut(auth);
      } finally {
        await deleteApp(app);
      }
    }
  });
}
