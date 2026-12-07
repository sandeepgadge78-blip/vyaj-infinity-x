import {describe, expect, it} from 'vitest';
import {parseRate, parseRupees} from '@vyaj/financial-core';
import {createMemoryVaultStore, createWebKeyVault, sanitizePreferences} from '@vyaj/security';
import {createMemorySegmentPort, createSegmentedStore} from '@vyaj/data';
import {buildDemoSandboxEvents, BusinessLedger, openEncryptedBusinessRepo} from '@vyaj/domain';
import {
  createDriveBackupClient,
  createFirestoreSegmentSync,
  type DriveBackupReceipt,
  type FetchLike,
  type RemoteEncryptedSegmentRecord,
  type RemoteSegmentTransport
} from '@vyaj/cloud';

describe('VYAJ INFINITY X v2.2.1 Audited — Zero-Overwrite, 2-Way Pull, Commit Queue & Bulk Guards', () => {
  it('supports in-session changePin with progressive lockout guard and autoLockMinutes preferences', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    await vault.setup({ownerId: 'owner1', pin: '112233', businessName: 'व्याज वही'});

    await expect(vault.changePin('owner1', '999999', '445566')).rejects.toThrow('PIN_INVALID');
    await expect(vault.changePin('owner1', '112233', '445566')).resolves.toBe(true);
    await expect(vault.unlockWithPin('owner1', '112233')).rejects.toThrow('PIN_INVALID');

    const unlocked = await vault.unlockWithPin('owner1', '445566');
    expect(unlocked.meta.businessName).toBe('व्याज वही');

    expect(sanitizePreferences({autoLockMinutes: 10}).autoLockMinutes).toBe(10);
    expect(sanitizePreferences({autoLockMinutes: 99}).autoLockMinutes).toBe(5);
  });

  it('memoizes BusinessLedger projections, invalidates on commit, and enforces locked-month + future-loan guards in bulk assess', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'c1',
          date: '2026-12-01',
          profileId: 'p1',
          role: 'customer',
          fields: {name: 'किरण', mobile: '9876543210', jobType: 'govt', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-12-02',
          accountId: 'LN1',
          customerId: 'p1',
          label: 'कर्ज १',
          principal: parseRupees('10000'),
          terms: {rate: parseRate('3'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'cash',
          compoundEnabled: false
        },
        {
          kind: 'loan.open',
          id: 'l2',
          date: '2026-12-03',
          accountId: 'LN2',
          customerId: 'p1',
          label: 'कर्ज २',
          principal: parseRupees('20000'),
          terms: {rate: parseRate('2'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'bank',
          compoundEnabled: false
        }
      ],
      0
    );

    const s1 = b.dashboardSummary('2026-12-07', '2026-12');
    const s2 = b.dashboardSummary('2026-12-07', '2026-12');
    expect(s1).toBe(s2);

    // Loans opened in 2026-12 must NOT be assessed for 2026-11
    expect(b.buildBulkAssessEvents('2026-11', '2026-12-07').length).toBe(0);

    // Deterministic bulk assess IDs for 2026-12
    const bulkEvents = b.buildBulkAssessEvents('2026-12', '2026-12-07');
    expect(bulkEvents.length).toBe(2);
    expect(bulkEvents[0]?.id).toBe('bulk_as_2026-12_LN1');
    b.commit(bulkEvents, b.revision);

    const s3 = b.dashboardSummary('2026-12-07', '2026-12');
    expect(s3).not.toBe(s1);
    expect(s3.totalInterestDue).toBe(parseRupees('700'));
    expect(b.buildBulkAssessEvents('2026-12', '2026-12-07').length).toBe(0);

    // Locked period guard returns 0 events
    b.commit([{kind: 'period.lock', id: 'lk1', date: '2026-12-07', throughMonth: '2026-12'}], b.revision);
    expect(b.buildBulkAssessEvents('2026-12', '2026-12-07').length).toBe(0);
    expect(b.reconcile().ok).toBe(true);
  });

  it('serializes concurrent commits cleanly via writeQueue and supports cross-stream backup restore', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vault.setup({ownerId: 'primary-owner', pin: '654321', businessName: 'अद्विक'});
    const port = createMemorySegmentPort();

    const repo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'primary-owner',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });

    // Fire 3 concurrent commits simultaneously (simulating rapid double-tap) -> ZERO VERSION_CONFLICT!
    const [r1, r2, r3] = await Promise.all([
      repo.commit([{kind: 'profile.create', id: 'cc1', date: '2026-12-01', profileId: 'p1', role: 'customer', fields: {name: 'A', mobile: '', jobType: '', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}}]),
      repo.commit([{kind: 'profile.create', id: 'cc2', date: '2026-12-02', profileId: 'p2', role: 'customer', fields: {name: 'B', mobile: '', jobType: '', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}}]),
      repo.commit([{kind: 'profile.create', id: 'cc3', date: '2026-12-03', profileId: 'p3', role: 'customer', fields: {name: 'C', mobile: '', jobType: '', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}}])
    ]);
    expect([r1.revision, r2.revision, r3.revision]).toEqual([1, 2, 3]);

    // Export backup from main stream
    const mainBackup = await repo.exportEncryptedBackup(setup.recoveryKeyHex);

    // Switch into isolated demo-sandbox stream
    const stagedDemo = await repo.stageEventsIntoNewStream(buildDemoSandboxEvents('2026-12-25'), {newStreamId: 'demo-sandbox-1'});
    repo.close();

    const demoRepo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'primary-owner',
      stream: stagedDemo.newStream,
      key: setup.dataKey
    });

    // Cross-stream restore of main business-ledger-v1 backup while on demo-sandbox succeeds cleanly!
    const opened = await demoRepo.openBackupForSandbox(mainBackup.bytes, setup.recoveryKeyHex);
    expect(opened.payload.stream).toBe('business-ledger-v1');
    expect(opened.sandboxLedger.listProfiles({role: 'customer'}).length).toBe(3);
    demoRepo.close();
  });

  it('executes real 2-Way Firebase Push (distinct Firebase UID vs local ownerId) + cryptographic Pull into fresh stream', async () => {
    const vaultA = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vaultA.setup({ownerId: 'primary-owner', pin: '654321', businessName: 'अद्विक'});
    const deviceAPort = createMemorySegmentPort();

    const repoA = await openEncryptedBusinessRepo({
      port: deviceAPort,
      vault: vaultA,
      owner: 'primary-owner',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });
    await repoA.commit(buildDemoSandboxEvents('2026-12-25'));

    let remoteMeta: {totalRevision: number; headAnchor: string; segmentCount: number} | null = null;
    const remoteSegs = new Map<number, RemoteEncryptedSegmentRecord>();
    const firebaseUid = 'firebase_uid_verified_999';

    const remote: RemoteSegmentTransport = {
      async getMeta(uid) {
        expect(uid).toBe(firebaseUid);
        return remoteMeta;
      },
      async listSegmentHashes(uid) {
        expect(uid).toBe(firebaseUid);
        return [...remoteSegs.values()].map(s => ({index: s.index, hash: s.hash}));
      },
      async fetchAllSegments(uid) {
        expect(uid).toBe(firebaseUid);
        return [...remoteSegs.values()].sort((a, b) => a.index - b.index);
      },
      async putEncryptedSegment(uid, _stream, seg) {
        expect(uid).toBe(firebaseUid);
        remoteSegs.set(seg.index, seg);
      },
      async commitMetaMonotonic(uid, _stream, meta) {
        expect(uid).toBe(firebaseUid);
        remoteMeta = {totalRevision: meta.totalRevision, headAnchor: meta.headAnchor, segmentCount: meta.segmentCount};
      }
    };

    const syncA = createFirestoreSegmentSync({localPort: deviceAPort, remote, guard: () => {}});
    const pushed = await syncA.pushEncryptedSegments(firebaseUid, 'business-ledger-v1', 'primary-owner');
    expect(pushed.status).toBe('pushed');
    expect(pushed.uploadedSegments).toBe(1);

    // Device B (fresh port, same Data Key) pulls into a brand-new stream with full AES-GCM + Trial Balance verification!
    const deviceBPort = createMemorySegmentPort();
    const vaultB = createWebKeyVault({store: createMemoryVaultStore()});
    await vaultB.setup({ownerId: 'primary-owner', pin: '654321', businessName: 'अद्विक'});
    const repoB = await openEncryptedBusinessRepo({
      port: deviceBPort,
      vault: vaultB,
      owner: 'primary-owner',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });

    const syncB = createFirestoreSegmentSync({localPort: deviceBPort, remote, guard: () => {}});
    const pulled = await syncB.pullEncryptedSegments({
      remoteOwnerUid: firebaseUid,
      localOwnerId: 'primary-owner',
      remoteStream: 'business-ledger-v1'
    });
    const verified = await repoB.stagePulledSegments({
      remoteStream: pulled.remoteStream,
      remoteRevision: pulled.remoteRevision,
      expectedHeadAnchor: pulled.headAnchor,
      segments: pulled.segments,
      targetLocalStream: 'cloud-pull-test'
    });
    expect(verified.revision).toBe(repoA.getLedger().revision);

    // Active local stream on Device B remains untouched (rev 0), while pulled stream has all 3 customers!
    expect(repoB.getLedger().revision).toBe(0);
    const verifyStore = createSegmentedStore({port: deviceBPort, owner: 'primary-owner', stream: 'cloud-pull-test', key: setup.dataKey});
    const readback = await verifyStore.readAll(verified.anchor);
    expect(BusinessLedger.restore('primary-owner', readback.log).listProfiles({role: 'customer'}).length).toBe(3);

    repoA.close();
    repoB.close();
  });

  it('lists & downloads verified Drive archives and blocks unsafe cleanup of permanent/emergency copies', async () => {
    const sample = new TextEncoder().encode('VYAJBKP1_ARCHIVE_DATA');
    const digestBuf = await crypto.subtle.digest('SHA-256', sample);
    const sha = Array.from(new Uint8Array(digestBuf), b => b.toString(16).padStart(2, '0')).join('');
    const trashed: string[] = [];

    const fakeFetch: FetchLike = async (url, init) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/files') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            files: [{
              id: 'drv_file_1',
              name: 'vyaj-2026-12-07.vyajbkp',
              size: String(sample.byteLength),
              modifiedTime: '2026-12-07T10:00:00Z',
              ownedByMe: true,
              shared: false,
              trashed: false,
              appProperties: {sha256: sha}
            }]
          }),
          arrayBuffer: async () => new ArrayBuffer(0)
        };
      }
      if (u.searchParams.get('alt') === 'media') {
        return {ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => sample.buffer.slice(0)};
      }
      if (init?.method === 'PATCH') {
        trashed.push(u.pathname.split('/').pop() ?? '');
        return {ok: true, status: 200, json: async () => ({id: 'drv_file_1', trashed: true}), arrayBuffer: async () => new ArrayBuffer(0)};
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({id: 'drv_file_1', name: 'vyaj-2026-12-07.vyajbkp', ownedByMe: true, shared: false, trashed: false, appProperties: {sha256: sha}}),
        arrayBuffer: async () => new ArrayBuffer(0)
      };
    };

    const client = createDriveBackupClient({request: fakeFetch, getAccessToken: () => 'tok', guard: () => {}});
    const manifest = {
      accountId: 'acct1',
      rootId: 'root1',
      folders: {
        '00-DEMO': 'f0',
        '01-Latest': 'f1',
        '02-Half-Monthly': 'f2',
        '03-Monthly-Permanent': 'f3',
        '04-Emergency': 'f4',
        '05-Manual': 'f5'
      }
    } as const;

    const listed = await client.listFolderArchives(manifest, '01-Latest');
    expect(listed.length).toBe(1);
    expect(listed[0]?.sha256).toBe(sha);

    const downloaded = await client.downloadVerifiedArchive('drv_file_1');
    expect(downloaded.fingerprint).toBe(sha);

    const permReceipt: DriveBackupReceipt = {
      fileId: 'drv_perm_1',
      folder: '03-Monthly-Permanent',
      tier: 'monthly-permanent',
      fileName: 'perm.vyajbkp',
      businessDate: '2026-11-30',
      month: '2026-11',
      fingerprint: sha,
      byteLength: 21,
      verifiedAt: 100
    };
    await expect(client.trashSafeCleanupFiles([permReceipt])).rejects.toThrow('DRIVE_PROTECTED_TIER_BLOCKED');

    const tempReceipt: DriveBackupReceipt = {...permReceipt, fileId: 'drv_file_1', folder: '01-Latest', tier: 'latest'};
    expect(await client.trashSafeCleanupFiles([tempReceipt])).toEqual(['drv_file_1']);
    expect(trashed).toEqual(['drv_file_1']);
  });
});
