import {describe, expect, it} from 'vitest';
import {createMemorySegmentPort, createSegmentedStore} from '@vyaj/data';
import {
  checkBiometricSupport,
  exportFileNativeOrWeb,
  isAndroidNativeHost,
  promptNativeBiometricUnlock,
  registerNativeLifecycleHooks
} from '@vyaj/security';
import {
  createDriveBackupClient,
  createDriveTokenSession,
  createFirestoreSegmentSync,
  DRIVE_FILE_SCOPE,
  DRIVE_FOLDERS,
  DRIVE_ROOT_NAME,
  evaluateBackupSchedule,
  planSafeRetentionCleanup,
  ProductionFirebaseOwnerGateway,
  type DriveBackupReceipt,
  type FetchLike,
  type GisOAuth2Adapter,
  type RemoteSegmentTransport
} from '@vyaj/cloud';

describe('Phase 5: Google Drive 3-Tier Backup, Firebase Owner Sync & Android Native Bridge', () => {
  it('enforces RAM-only drive.file OAuth token lease with 60s safety margin and rejects widened scopes', async () => {
    let now = 1_000_000;
    let grantedScope = DRIVE_FILE_SCOPE;
    const oauth2: GisOAuth2Adapter = {
      initTokenClient(cfg) {
        return {
          requestAccessToken() {
            cfg.callback({
              access_token: 'tok_demo_abc',
              expires_in: 3600,
              token_type: 'Bearer',
              scope: grantedScope
            });
          }
        };
      },
      hasGrantedAllScopes(_resp, scope) {
        return grantedScope === scope;
      }
    };

    const sess = createDriveTokenSession({
      oauth2,
      clientId: '12345-demo.apps.googleusercontent.com',
      guard: () => {},
      clock: () => now
    });

    await sess.authorize();
    expect(sess.getAccessToken()).toBe('tok_demo_abc');

    // Advance past 3600s - 60s safety margin
    now += 3_540_000;
    expect(() => sess.getAccessToken()).toThrow('DRIVE_REAUTHORIZE');

    // Reject non-least-privilege scope
    grantedScope = 'https://www.googleapis.com/auth/drive';
    await expect(sess.authorize()).rejects.toThrow('DRIVE_OAUTH_DENIED');
  });

  it('provisions 6 owned unshared Drive folders and verifies binary SHA-256 readback on encrypted upload', async () => {
    const folders = new Map<string, {id: string; name: string; parent: string; shared: boolean}>();
    const files = new Map<string, {id: string; bytes: Uint8Array; shared: boolean}>();
    let seq = 1;
    let corruptReadback = false;

    const fakeFetch: FetchLike = async (url, init) => {
      const u = new URL(url);
      const method = init?.method ?? 'GET';

      if (u.pathname.endsWith('/about')) {
        return {ok: true, status: 200, json: async () => ({user: {permissionId: 'acct_owner_1'}}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      if (u.pathname.endsWith('/files/generateIds')) {
        return {ok: true, status: 200, json: async () => ({ids: [`drv_id_${seq++}`]}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      if (u.href.includes('/upload/drive/v3/files') && method === 'POST') {
        const body = init?.body as Uint8Array;
        const text = new TextDecoder().decode(body);
        const idMatch = text.match(/"id":"([^"]+)"/);
        const fid = idMatch?.[1] ?? 'unknown';
        // Extract binary archive segment between double CRLF after octet-stream and closing boundary
        const marker = new TextEncoder().encode('application/octet-stream\r\n\r\n');
        const endMarker = new TextEncoder().encode('\r\n--vyaj_bkp_boundary_7f9a2c--');
        let startIdx = -1;
        for (let i = 0; i <= body.length - marker.length; i++) {
          if (marker.every((b, j) => body[i + j] === b)) { startIdx = i + marker.length; break; }
        }
        const rawBytes = body.slice(startIdx, body.length - endMarker.length);
        files.set(fid, {id: fid, bytes: rawBytes, shared: false});
        return {ok: true, status: 200, json: async () => ({id: fid, ownedByMe: true, shared: false}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      if (u.pathname.endsWith('/files') && method === 'GET') {
        const q = u.searchParams.get('q') ?? '';
        const list = [...folders.values()]
          .filter(f => q.includes(`name = '${f.name}'`) && q.includes(`'${f.parent}' in parents`))
          .map(f => ({
            id: f.id,
            name: f.name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [f.parent],
            ownedByMe: true,
            shared: f.shared,
            trashed: false,
            capabilities: {canAddChildren: true}
          }));
        return {ok: true, status: 200, json: async () => ({files: list}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      if (u.pathname.endsWith('/files') && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {id: string; name: string; parents: string[]};
        folders.set(body.id, {id: body.id, name: body.name, parent: body.parents[0]!, shared: false});
        return {ok: true, status: 200, json: async () => ({id: body.id}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      const idPart = u.pathname.split('/').pop() ?? '';
      if (u.searchParams.get('alt') === 'media') {
        const f = files.get(idPart);
        if (!f) return {ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0)};
        const out = new Uint8Array(f.bytes);
        if (corruptReadback && out.length > 0) out[0] = (out[0]! ^ 0xff);
        return {ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => out.buffer};
      }
      if (folders.has(idPart)) {
        const f = folders.get(idPart)!;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: f.id,
            name: f.name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [f.parent],
            ownedByMe: true,
            shared: f.shared,
            trashed: false,
            capabilities: {canAddChildren: true}
          }),
          arrayBuffer: async () => new ArrayBuffer(0)
        };
      }
      if (files.has(idPart)) {
        const f = files.get(idPart)!;
        return {ok: true, status: 200, json: async () => ({id: f.id, ownedByMe: true, shared: f.shared, trashed: false}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      return {ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0)};
    };

    const client = createDriveBackupClient({request: fakeFetch, getAccessToken: () => 'tok', guard: () => {}});
    const manifest = await client.provisionFolders();
    expect(manifest.accountId).toBe('acct_owner_1');
    expect(DRIVE_ROOT_NAME).toContain('VYAJ INFINITY X');
    for (const f of DRIVE_FOLDERS) expect(manifest.folders[f]).toBeTruthy();

    const sampleBytes = new TextEncoder().encode('VYAJBKP1_ENCRYPTED_PAYLOAD_SAMPLE');
    const receipt = await client.uploadVerifiedArchive({
      manifest,
      folder: '01-Latest',
      tier: 'latest',
      fileName: 'vyaj-2026-12-06.vyajbkp',
      businessDate: '2026-12-06',
      bytes: sampleBytes
    });
    expect(receipt.fingerprint.length).toBe(64);
    expect(receipt.byteLength).toBe(sampleBytes.byteLength);

    // Corrupt readback must fail closed
    corruptReadback = true;
    await expect(
      client.uploadVerifiedArchive({
        manifest,
        folder: '01-Latest',
        tier: 'latest',
        fileName: 'vyaj-corrupt.vyajbkp',
        businessDate: '2026-12-06',
        bytes: sampleBytes
      })
    ).rejects.toThrow('DRIVE_READBACK_HASH_MISMATCH');
  });

  it('evaluates 3-tier retention schedule (5h dedup, 15th half-monthly, month-end permanent, weekly) and protects permanent copies during cleanup', () => {
    const fp1 = 'a'.repeat(64);
    const fp2 = 'b'.repeat(64);
    const baseMs = 1_700_000_000_000;
    const receipts: DriveBackupReceipt[] = [
      {fileId: 'f1', folder: '01-Latest', tier: 'latest', fileName: 'l1', businessDate: '2026-11-10', month: '2026-11', fingerprint: fp1, byteLength: 100, verifiedAt: baseMs},
      {fileId: 'f2', folder: '02-Half-Monthly', tier: 'half-monthly', fileName: 'h1', businessDate: '2026-11-15', month: '2026-11', fingerprint: fp1, byteLength: 100, verifiedAt: baseMs},
      {fileId: 'f3', folder: '04-Emergency', tier: 'emergency', fileName: 'em1', businessDate: '2026-11-20', month: '2026-11', fingerprint: fp1, byteLength: 100, verifiedAt: baseMs}
    ];

    // Unchanged fingerprint skips redundant upload
    const dec1 = evaluateBackupSchedule({
      nowMs: baseMs + 6 * 3600_000,
      todayIst: '2026-12-16',
      currentFingerprint: fp1,
      receipts,
      lastManualDownloadDate: '2026-12-01'
    });
    expect(dec1.shouldUploadLatest).toBe(false);
    expect(dec1.skipReason).toBe('unchanged-fingerprint');
    expect(dec1.halfMonthlyDue).toBe(true);
    expect(dec1.monthlyPermanentDueForMonth).toBe('2026-11');
    expect(dec1.weeklyDownloadReminderDue).toBe(true);

    // Without permanent copy for 2026-11, cleanup MUST return empty
    expect(planSafeRetentionCleanup(receipts, '2026-11', 'f_active').length).toBe(0);

    // Once verified permanent copy exists for 2026-11, only temporary copies (f1, f2) are eligible; emergency (f3) & permanent (f4) stay protected
    const withPerm: DriveBackupReceipt[] = [
      ...receipts,
      {fileId: 'f4', folder: '03-Monthly-Permanent', tier: 'monthly-permanent', fileName: 'p1', businessDate: '2026-11-30', month: '2026-11', fingerprint: fp2, byteLength: 120, verifiedAt: baseMs}
    ];
    const clean = planSafeRetentionCleanup(withPerm, '2026-11', 'f_active');
    expect(clean.map(x => x.fileId)).toEqual(['f1', 'f2']);
  });

  it('verifies ProductionFirebaseOwnerGateway claims and pushes encrypted segments monotonically without overwriting conflicts', async () => {
    const now = 1_765_000_000_000;
    let user: {uid: string; isAnonymous: boolean; emailVerified: boolean} | null = null;
    const auth = {app: {options: {projectId: 'vyaj-prod-app'}}, get currentUser() { return user; }};
    let onChange: (() => void) | null = null;

    const gw = new ProductionFirebaseOwnerGateway({
      auth,
      config: {projectId: 'vyaj-prod-app', ownerUid: 'owner_sandeep'},
      clock: () => now,
      sdk: {
        onIdTokenChanged(_a, next) { onChange = next; return () => {}; },
        async getIdTokenResult(u) {
          return {
            claims: {
              aud: 'vyaj-prod-app',
              iss: 'https://securetoken.google.com/vyaj-prod-app',
              sub: u.uid,
              iat: Math.trunc(now / 1000) - 10,
              exp: Math.trunc(now / 1000) + 3600,
              firebase: {sign_in_provider: 'password'}
            }
          };
        },
        async signInWithEmailAndPassword() {
          user = {uid: 'owner_sandeep', isAnonymous: false, emailVerified: true};
          onChange?.();
        },
        async signInWithPopup() {},
        GoogleAuthProvider: class {},
        async signOut() { user = null; onChange?.(); }
      }
    });

    await gw.signInEmail('owner@example.test', 'pass');
    const session = await gw.verifyOwnerSession();
    expect(session.uid).toBe('owner_sandeep');
    expect(gw.assertActiveLease()).toBe(true);

    // Segmented encrypted push test
    const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
    const localPort = createMemorySegmentPort();
    const store = createSegmentedStore({port: localPort, owner: 'owner_sandeep', stream: 'ledger', key, segmentSize: 10});
    const init = await store.initialize();
    await store.appendWires(['{"id":"ev1"}', '{"id":"ev2"}'], init.revision, init.anchor);

    let remoteMeta: {totalRevision: number; headAnchor: string; segmentCount: number} | null = null;
    const remoteSegs = new Map<number, string>();
    const remote: RemoteSegmentTransport = {
      async getMeta() { return remoteMeta; },
      async listSegmentHashes() { return [...remoteSegs.entries()].map(([index, hash]) => ({index, hash})); },
      async putEncryptedSegment(_uid, _stream, seg) {
        // Confirm ciphertext is hex-encoded encrypted data, never plaintext event JSON
        expect(seg.ciphertext).not.toContain('ev1');
        remoteSegs.set(seg.index, seg.hash);
      },
      async commitMetaMonotonic(_uid, _stream, meta) {
        remoteMeta = {totalRevision: meta.totalRevision, headAnchor: meta.headAnchor, segmentCount: meta.segmentCount};
      }
    };

    const sync = createFirestoreSegmentSync({localPort, remote, guard: () => { gw.assertActiveLease(); }, clock: () => now});
    const push1 = await sync.pushEncryptedSegments('owner_sandeep', 'ledger');
    expect(push1.status).toBe('pushed');
    expect(push1.uploadedSegments).toBe(1);

    // Repeat push detects in-sync
    const push2 = await sync.pushEncryptedSegments('owner_sandeep', 'ledger');
    expect(push2.status).toBe('in-sync');

    // Simulate remote conflict (same revision, different anchor) -> refuses overwrite
    remoteMeta = {totalRevision: 2, headAnchor: 'f'.repeat(64), segmentCount: 1};
    const conflict = await sync.pushEncryptedSegments('owner_sandeep', 'ledger');
    expect(conflict.status).toBe('conflict-review-required');

    await gw.signOut();
    expect(() => gw.assertActiveLease()).toThrow('OWNER_DENIED');
    gw.dispose();
  });

  it('bridges Android VyajNative biometric unlock, FileProvider export, and lifecycle hooks cleanly', async () => {
    expect(isAndroidNativeHost()).toBe(false);

    // Mock window + VyajNative for unit verification
    const exported: string[] = [];
    const fakeWin: Record<string, unknown> = {
      VyajNative: {
        isBiometricAvailable: () => true,
        hasBiometricSecret: () => true,
        enrollBiometricSecret: () => {},
        promptBiometricUnlock: (reqId: string) => {
          const cbs = fakeWin['__vyajBiometricCallbacks'] as Record<string, (ok: boolean, p: string) => void>;
          cbs[reqId]?.(true, '654321');
        },
        clearBiometricSecret: () => true,
        exportAndShareBase64: (name: string) => { exported.push(name); return true; },
        saveLocalBackupFile: () => '/storage/VyajBackups/test.vyajbkp',
        scheduleWorkManager: () => true,
        getAppVersion: () => '1.0.0'
      }
    };
    (globalThis as unknown as {window?: unknown}).window = fakeWin;
    try {
      expect(isAndroidNativeHost()).toBe(true);
      const cap = await checkBiometricSupport();
      expect(cap.provider).toBe('android-keystore');
      expect(cap.enrolled).toBe(true);

      const pin = await promptNativeBiometricUnlock();
      expect(pin).toBe('654321');

      const mode = exportFileNativeOrWeb(new Uint8Array([1, 2, 3]), 'report.xlsx', 'application/octet-stream');
      expect(mode).toBe('android-share');
      expect(exported).toEqual(['report.xlsx']);

      let paused = false;
      const dispose = registerNativeLifecycleHooks({onBack: () => true, onPause: () => { paused = true; }});
      expect((fakeWin['__vyajHandleBack'] as () => boolean)()).toBe(true);
      (fakeWin['__vyajNativePause'] as () => void)();
      expect(paused).toBe(true);
      dispose();
    } finally {
      delete (globalThis as unknown as {window?: unknown}).window;
    }
  });
});
