// Encrypted Persistent Repository linking BusinessLedger <-> SegmentedStore (100k+ events) <-> WebKeyVault.
// Features sequential atomic write queue (prevents concurrent commit races), Emergency Read-Only lock,
// cross-stream verified VYAJBKP1 backup restore, and safe 2-Way Cloud Pull staging onto a fresh stream.

import {
  createSegmentedStore,
  openBackupArchive,
  sealBackupArchive,
  verifyAndOpenRemoteSegments,
  type BackupPayload,
  type SealedSegment,
  type SegmentPort
} from '@vyaj/data';
import type {ConfirmedHead} from '@vyaj/security';
import {BusinessLedger} from './business-ledger.js';
import {todayIstIso, type BusinessEvent} from './events.js';

export interface HeadPersistencePort {
  getConfirmedHead(ownerId: string, stream: string): Promise<ConfirmedHead | null>;
  saveConfirmedHead(ownerId: string, stream: string, head: {revision: number; anchor: string}): Promise<ConfirmedHead>;
  setActiveStream?(ownerId: string, stream: string): Promise<unknown>;
  listStreams?(ownerId: string): Promise<readonly Readonly<{stream: string}>[]>;
}

export interface StagedRestoreResult {
  readonly newStream: string;
  readonly revision: number;
  readonly segments: number;
  readonly anchor: string;
  readonly fingerprint: string;
}

export interface EncryptedBusinessRepo {
  readonly owner: string;
  readonly stream: string;
  getLedger(): BusinessLedger;
  getSegmentPort(): SegmentPort;
  getStorageStatus(): Readonly<{revision: number; segments: number; anchor: string; emergencyReadOnly: boolean}>;
  setEmergencyReadOnly(enabled: boolean): void;
  commit(events: readonly BusinessEvent[]): Promise<Readonly<{posted: number; duplicates: number; revision: number; segments: number; anchor: string}>>;
  exportEncryptedBackup(recoveryKeyHex: string): Promise<Readonly<{bytes: Uint8Array; fingerprint: string; fileName: string}>>;
  openBackupForSandbox(bytes: Uint8Array, recoveryKeyHex: string, expectedStream?: string): Promise<Readonly<{payload: BackupPayload; fingerprint: string; sandboxLedger: BusinessLedger}>>;
  stageRestoreIntoNewStream(bytes: Uint8Array, recoveryKeyHex: string, options?: {expectedStream?: string; newStreamId?: string}): Promise<StagedRestoreResult>;
  stageEventsIntoNewStream(events: readonly BusinessEvent[], options?: {newStreamId?: string}): Promise<StagedRestoreResult>;
  stagePulledSegments(args: {
    remoteStream: string;
    remoteRevision: number;
    expectedHeadAnchor: string;
    segments: readonly SealedSegment[];
    targetLocalStream?: string;
  }): Promise<StagedRestoreResult>;
  close(): void;
}

export async function openEncryptedBusinessRepo(config: {
  port: SegmentPort;
  vault: HeadPersistencePort;
  owner: string;
  stream: string;
  key: CryptoKey;
  segmentSize?: number;
}): Promise<EncryptedBusinessRepo> {
  const store = createSegmentedStore({
    port: config.port,
    owner: config.owner,
    stream: config.stream,
    key: config.key,
    segmentSize: config.segmentSize
  });

  let revision = 0;
  let segments = 1;
  let anchor = '';
  let emergencyReadOnly = false;
  let ledger: BusinessLedger;
  let closed = false;
  let writeChain: Promise<unknown> = Promise.resolve();

  const savedHead = await config.vault.getConfirmedHead(config.owner, config.stream);
  if (!savedHead) {
    const init = await store.initialize();
    await config.vault.saveConfirmedHead(config.owner, config.stream, {revision: init.revision, anchor: init.anchor});
    revision = init.revision;
    segments = init.segments;
    anchor = init.anchor;
    ledger = new BusinessLedger(config.owner);
  } else {
    const loaded = await store.readAll(savedHead.anchor);
    if (loaded.revision !== savedHead.revision) throw new Error('REPO_REVISION_MISMATCH');
    ledger = BusinessLedger.restore(config.owner, loaded.log);
    revision = loaded.revision;
    segments = loaded.segments;
    anchor = loaded.anchor;
  }

  async function writeLogIntoNewStream(wires: readonly string[], newStream: string, fingerprintOverride?: string): Promise<StagedRestoreResult> {
    const targetStore = createSegmentedStore({
      port: config.port,
      owner: config.owner,
      stream: newStream,
      key: config.key,
      segmentSize: config.segmentSize
    });
    const init = await targetStore.initialize();
    let curRev: number = init.revision;
    let curAnchor = init.anchor;
    let curSegs: number = init.segments;

    for (let i = 0; i < wires.length; i += 64) {
      const w = await targetStore.appendWires(wires.slice(i, i + 64), curRev, curAnchor);
      curRev = w.revision;
      curAnchor = w.anchor;
      curSegs = w.segments;
    }

    const readback = await targetStore.readAll(curAnchor);
    if (readback.revision !== wires.length) throw new Error('STAGE_READBACK_MISMATCH');
    const verifiedLedger = BusinessLedger.restore(config.owner, readback.log);
    if (!verifiedLedger.reconcile().ok) throw new Error('STAGE_RECONCILE_FAILED');

    await config.vault.saveConfirmedHead(config.owner, newStream, {revision: curRev, anchor: curAnchor});
    if (typeof config.vault.setActiveStream === 'function') {
      await config.vault.setActiveStream(config.owner, newStream);
    }
    return Object.freeze({
      newStream,
      revision: curRev,
      segments: curSegs,
      anchor: curAnchor,
      fingerprint: fingerprintOverride ?? curAnchor
    });
  }

  async function openBackupForSandbox(bytes: Uint8Array, recoveryKeyHex: string, expectedStream?: string) {
    const candidates: string[] = [];
    if (expectedStream) {
      candidates.push(expectedStream);
    } else {
      candidates.push(config.stream);
      if (config.stream !== 'business-ledger-v1') candidates.push('business-ledger-v1');
      if (typeof config.vault.listStreams === 'function') {
        const listed = await config.vault.listStreams(config.owner).catch(() => []);
        for (const s of listed) {
          if (!candidates.includes(s.stream)) candidates.push(s.stream);
        }
      }
    }

    let lastErr: unknown = new Error('BACKUP_BINDING');
    for (const candidateStream of candidates) {
      try {
        const opened = await openBackupArchive(bytes, recoveryKeyHex, config.owner, candidateStream);
        if (opened.payload.log.length !== opened.payload.headRevision) {
          throw new Error('BACKUP_REVISION_MISMATCH');
        }
        const sandboxLedger = BusinessLedger.restore(config.owner, opened.payload.log);
        return Object.freeze({payload: opened.payload, fingerprint: opened.fingerprint, sandboxLedger});
      } catch (err) {
        lastErr = err;
        // Format / version / size errors are fatal immediately; only retry other stream names on key/binding mismatch
        if (err instanceof RangeError || (err instanceof Error && (err.message === 'BACKUP_VERSION' || err.message === 'BACKUP_REVISION_MISMATCH'))) {
          throw err;
        }
      }
    }
    throw lastErr;
  }

  return Object.freeze({
    owner: config.owner,
    stream: config.stream,
    getLedger() { return ledger; },
    getSegmentPort() { return config.port; },
    getStorageStatus() { return Object.freeze({revision, segments, anchor, emergencyReadOnly}); },
    setEmergencyReadOnly(enabled: boolean) { emergencyReadOnly = Boolean(enabled); },

    // Serialized commit queue guarantees zero VERSION_CONFLICT or overwrite under rapid clicks / bulk batches
    commit(events: readonly BusinessEvent[]) {
      const task = writeChain.then(async () => {
        if (closed) throw new Error('REPO_CLOSED');
        if (emergencyReadOnly) throw new Error('EMERGENCY_READ_ONLY');
        const preview = BusinessLedger.restore(config.owner, ledger.snapshot());
        const res = preview.commit(events, revision);
        if (res.newWires.length === 0) {
          return Object.freeze({posted: 0, duplicates: res.duplicates, revision, segments, anchor});
        }
        const written = await store.appendWires(res.newWires, revision, anchor);
        await config.vault.saveConfirmedHead(config.owner, config.stream, {revision: written.revision, anchor: written.anchor});
        ledger = preview;
        revision = written.revision;
        segments = written.segments;
        anchor = written.anchor;
        return Object.freeze({posted: res.posted, duplicates: res.duplicates, revision, segments, anchor});
      });
      writeChain = task.then(() => undefined, () => undefined);
      return task;
    },

    async exportEncryptedBackup(recoveryKeyHex: string) {
      const today = todayIstIso();
      const sealed = await sealBackupArchive(
        {
          version: 1,
          owner: config.owner,
          stream: config.stream,
          createdBusinessDate: today,
          headRevision: revision,
          headAnchor: anchor,
          log: ledger.snapshot()
        },
        recoveryKeyHex
      );
      return Object.freeze({
        bytes: sealed.bytes,
        fingerprint: sealed.fingerprint,
        fileName: `vyaj-backup-${today}-rev${revision}.vyajbkp`
      });
    },

    openBackupForSandbox,

    // Safe staged cutover: restores verified backup into a brand-new stream so existing stream stays untouched for rollback.
    async stageRestoreIntoNewStream(bytes: Uint8Array, recoveryKeyHex: string, options: {expectedStream?: string; newStreamId?: string} = {}) {
      const {payload, fingerprint, sandboxLedger} = await openBackupForSandbox(bytes, recoveryKeyHex, options.expectedStream);
      const newStream = options.newStreamId ?? `business-ledger-r${Date.now()}`;
      const staged = await writeLogIntoNewStream(payload.log, newStream, fingerprint);
      if (staged.revision !== sandboxLedger.revision) throw new Error('RESTORE_READBACK_MISMATCH');
      return staged;
    },

    // Safe staged cutover for verified migrated or demo events into a brand-new encrypted stream.
    async stageEventsIntoNewStream(events: readonly BusinessEvent[], options: {newStreamId?: string} = {}) {
      if (!Array.isArray(events) || events.length === 0) throw new RangeError('STAGE_EVENTS_EMPTY');
      const sandbox = new BusinessLedger(config.owner);
      for (let i = 0; i < events.length; i += 64) {
        sandbox.commit(events.slice(i, i + 64), sandbox.revision);
      }
      const recon = sandbox.reconcile();
      if (!recon.ok) throw new Error('STAGE_RECONCILE_FAILED');
      const newStream = options.newStreamId ?? `migration-v16-${Date.now()}`;
      return writeLogIntoNewStream(sandbox.snapshot(), newStream);
    },

    // Safe 2-Way Cloud Pull: cryptographically verifies remote segments under original stream AAD + Trial Balance,
    // then seals verified wires into a brand-new local stream (never overwrites active local stream).
    async stagePulledSegments(args: {remoteStream: string; remoteRevision: number; expectedHeadAnchor: string; segments: readonly SealedSegment[]; targetLocalStream?: string}) {
      const opened = await verifyAndOpenRemoteSegments({
        owner: config.owner,
        stream: args.remoteStream,
        totalRevision: args.remoteRevision,
        expectedHeadAnchor: args.expectedHeadAnchor,
        segments: args.segments,
        key: config.key
      });
      const verifiedLedger = BusinessLedger.restore(config.owner, opened.log);
      if (!verifiedLedger.reconcile().ok) throw new Error('PULLED_STREAM_RECONCILE_FAILED');
      const targetStream = args.targetLocalStream ?? `cloud-pull-${Date.now()}`;
      return writeLogIntoNewStream(opened.log, targetStream, opened.anchor);
    },

    close() {
      closed = true;
      store.close();
    }
  });
}
