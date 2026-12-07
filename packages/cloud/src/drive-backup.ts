// Google Drive 3-Tier Encrypted Backup Engine (least-privilege drive.file scope, RAM-only OAuth token).
// Enforces 6 approved folders (00-DEMO..05-Manual), owned/unshared validation, pre-generated file ID
// idempotent uploads, mandatory binary SHA-256 readback, 5-hr changed-only dedup, half-monthly/monthly
// permanent promotion, safe non-destructive cleanup, and 7-day weekly reminder tracking.

import {calendarDay} from '@vyaj/financial-core';

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_ROOT_NAME = 'VYAJ INFINITY X — BACKUP';
export const DRIVE_FOLDERS = Object.freeze([
  '00-DEMO',
  '01-Latest',
  '02-Half-Monthly',
  '03-Monthly-Permanent',
  '04-Emergency',
  '05-Manual'
] as const);

export type DriveFolderName = (typeof DRIVE_FOLDERS)[number];
export type BackupTier = 'latest' | 'half-monthly' | 'monthly-permanent' | 'emergency' | 'manual' | 'demo';

export interface DriveFolderManifest {
  readonly accountId: string;
  readonly rootId: string;
  readonly folders: Readonly<Record<DriveFolderName, string>>;
}

export interface DriveBackupReceipt {
  readonly fileId: string;
  readonly folder: DriveFolderName;
  readonly tier: BackupTier;
  readonly fileName: string;
  readonly businessDate: string;
  readonly month: string;
  readonly fingerprint: string;
  readonly byteLength: number;
  readonly verifiedAt: number;
}

export interface DriveListedArchive {
  readonly fileId: string;
  readonly name: string;
  readonly folder: DriveFolderName;
  readonly modifiedTime: string;
  readonly byteLength: number;
  readonly sha256: string | null;
}

export interface GisOAuth2Adapter {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    include_granted_scopes: false;
    callback: (resp: {
      access_token?: string;
      expires_in?: number | string;
      token_type?: string;
      scope?: string;
      error?: string;
    }) => void;
    error_callback: () => void;
  }): {requestAccessToken(opts: {prompt: 'select_account' | 'consent'}): void};
  hasGrantedAllScopes(resp: unknown, scope: string): boolean;
}

export interface FetchLikeResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<FetchLikeResponse>;

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const idOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(v);
const toHex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return toHex(await crypto.subtle.digest('SHA-256', copy));
}

// RAM-only browser OAuth token session (zero client secret, zero localStorage persistence).
export function createDriveTokenSession(config: {
  oauth2: GisOAuth2Adapter;
  clientId: string;
  guard: () => void;
  clock?: () => number;
  timeoutMs?: number;
}) {
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.clientId)) {
    throw new RangeError('DRIVE_CLIENT_ID');
  }
  const clock = config.clock ?? (() => Date.now());
  const timeoutMs = config.timeoutMs ?? 90_000;
  let lease: {token: string; until: number} | null = null;
  let busy = false;
  let lastNow = 0;

  const now = (): number => {
    const t = clock();
    if (!Number.isSafeInteger(t) || t < 0 || t < lastNow) {
      lease = null;
      throw new Error('DRIVE_CLOCK_INVALID');
    }
    lastNow = t;
    return t;
  };

  return Object.freeze({
    clear(): void {
      lease = null;
    },

    getAccessToken(): string {
      config.guard();
      const t = now();
      if (!lease || t >= lease.until) {
        lease = null;
        throw new Error('DRIVE_REAUTHORIZE');
      }
      return lease.token;
    },

    authorize(): Promise<Readonly<{expiresAt: number}>> {
      config.guard();
      if (busy) return Promise.reject(new Error('DRIVE_OAUTH_BUSY'));
      busy = true;
      lease = null;
      const start = now();
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (err: Error | null, res?: {expiresAt: number}) => {
          if (settled) return;
          settled = true;
          busy = false;
          clearTimeout(timer);
          if (err) {
            lease = null;
            reject(err);
          } else {
            resolve(Object.freeze(res!));
          }
        };
        const timer = setTimeout(() => finish(new Error('DRIVE_OAUTH_TIMEOUT')), timeoutMs);
        try {
          const client = config.oauth2.initTokenClient({
            client_id: config.clientId,
            scope: DRIVE_FILE_SCOPE,
            include_granted_scopes: false,
            callback: resp => {
              try {
                config.guard();
                const t = now();
                const token = resp.access_token;
                const exp = typeof resp.expires_in === 'string' && /^\d+$/.test(resp.expires_in)
                  ? parseInt(resp.expires_in, 10)
                  : resp.expires_in;
                const scopes = typeof resp.scope === 'string' ? resp.scope.trim().split(/\s+/) : [];
                if (
                  resp.error ||
                  typeof token !== 'string' ||
                  !token ||
                  token.length > 8192 ||
                  /\s/.test(token) ||
                  String(resp.token_type).toLowerCase() !== 'bearer' ||
                  typeof exp !== 'number' ||
                  !Number.isSafeInteger(exp) ||
                  exp <= 60 ||
                  exp > 86400 ||
                  scopes.length !== 1 ||
                  scopes[0] !== DRIVE_FILE_SCOPE ||
                  !config.oauth2.hasGrantedAllScopes(resp, DRIVE_FILE_SCOPE)
                ) {
                  throw new Error('DRIVE_OAUTH_DENIED');
                }
                // 60s safety margin from request start
                const until = start + exp * 1000 - 60_000;
                if (t >= until) throw new Error('DRIVE_REAUTHORIZE');
                lease = {token, until};
                finish(null, {expiresAt: until});
              } catch (e) {
                finish(e instanceof Error ? e : new Error('DRIVE_OAUTH_DENIED'));
              }
            },
            error_callback: () => finish(new Error('DRIVE_OAUTH_POPUP'))
          });
          client.requestAccessToken({prompt: 'select_account'});
        } catch {
          finish(new Error('DRIVE_OAUTH_POPUP'));
        }
      });
    }
  });
}

interface DriveFileMeta {
  readonly id?: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly parents?: readonly string[];
  readonly ownedByMe?: boolean;
  readonly shared?: boolean;
  readonly trashed?: boolean;
  readonly capabilities?: {readonly canAddChildren?: boolean};
}

function isValidOwnedFolder(f: DriveFileMeta | null | undefined, name: string, parent: string): f is DriveFileMeta & {id: string} {
  return Boolean(
    f &&
    idOk(f.id) &&
    f.name === name &&
    f.mimeType === FOLDER_MIME &&
    f.ownedByMe === true &&
    f.shared === false &&
    f.trashed === false &&
    f.capabilities?.canAddChildren === true &&
    (parent === 'root' || (Array.isArray(f.parents) && f.parents.length === 1 && f.parents[0] === parent))
  );
}

export function createDriveBackupClient(config: {
  request: FetchLike;
  getAccessToken: () => string;
  guard: () => void;
}) {
  async function apiJson(path: string, params: Record<string, string>, init?: RequestInit): Promise<Record<string, unknown>> {
    config.guard();
    const token = config.getAccessToken();
    const u = new URL(DRIVE_API + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const res = await config.request(u.toString(), {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.headers ?? {})
      },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store'
    });
    config.guard();
    if (res.status === 401) throw new Error('DRIVE_REAUTHORIZE');
    if (!res.ok) throw new Error(`DRIVE_HTTP_${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  }

  async function findFolder(name: string, parent: string): Promise<string | null> {
    const q = `trashed = false and name = '${name.replace(/'/g, "\\'")}' and '${parent}' in parents`;
    const data = await apiJson('/files', {
      q,
      spaces: 'drive',
      pageSize: '20',
      fields: 'files(id,name,mimeType,parents,ownedByMe,shared,trashed,capabilities(canAddChildren))'
    });
    const files = Array.isArray(data['files']) ? (data['files'] as DriveFileMeta[]) : [];
    if (files.length === 0) return null;
    if (files.length > 1) throw new Error('DRIVE_FOLDER_AMBIGUOUS');
    const f = files[0];
    if (!isValidOwnedFolder(f, name, parent)) throw new Error('DRIVE_FOLDER_UNTRUSTED');
    return f.id;
  }

  async function reserveId(): Promise<string> {
    const data = await apiJson('/files/generateIds', {count: '1', space: 'drive', type: 'files'});
    const ids = Array.isArray(data['ids']) ? (data['ids'] as unknown[]) : [];
    if (ids.length !== 1 || !idOk(ids[0])) throw new Error('DRIVE_ID_RESERVE_FAILED');
    return ids[0];
  }

  async function ensureFolder(name: string, parent: string): Promise<string> {
    const existing = await findFolder(name, parent);
    if (existing) return existing;
    const id = await reserveId();
    await apiJson(
      '/files',
      {fields: 'id'},
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id, name, mimeType: FOLDER_MIME, parents: [parent]})
      }
    );
    const meta = (await apiJson(`/files/${id}`, {
      fields: 'id,name,mimeType,parents,ownedByMe,shared,trashed,capabilities(canAddChildren)'
    })) as unknown as DriveFileMeta;
    if (!isValidOwnedFolder(meta, name, parent)) throw new Error('DRIVE_FOLDER_VERIFY_FAILED');
    return id;
  }

  return Object.freeze({
    async provisionFolders(): Promise<DriveFolderManifest> {
      const about = await apiJson('/about', {fields: 'user(permissionId)'});
      const user = about['user'] as {permissionId?: unknown} | undefined;
      if (!idOk(user?.permissionId)) throw new Error('DRIVE_ACCOUNT_UNAVAILABLE');
      const accountId = user.permissionId;

      const rootId = await ensureFolder(DRIVE_ROOT_NAME, 'root');
      const folders = {} as Record<DriveFolderName, string>;
      for (const name of DRIVE_FOLDERS) {
        folders[name] = await ensureFolder(name, rootId);
      }
      return Object.freeze({accountId, rootId, folders: Object.freeze(folders)});
    },

    // Idempotent encrypted upload using pre-generated fileId + mandatory binary SHA-256 readback verification.
    async uploadVerifiedArchive(args: {
      manifest: DriveFolderManifest;
      folder: DriveFolderName;
      tier: BackupTier;
      fileName: string;
      businessDate: string;
      bytes: Uint8Array;
      reservedFileId?: string;
    }): Promise<DriveBackupReceipt> {
      calendarDay(args.businessDate);
      const expectedFingerprint = await sha256Bytes(args.bytes);
      const folderId = args.manifest.folders[args.folder];
      if (!idOk(folderId)) throw new Error('DRIVE_FOLDER_MISSING');

      const fileId = args.reservedFileId && idOk(args.reservedFileId) ? args.reservedFileId : await reserveId();
      const boundary = 'vyaj_bkp_boundary_7f9a2c';
      const metaPart = JSON.stringify({
        id: fileId,
        name: args.fileName,
        parents: [folderId],
        appProperties: {
          vyajFormat: 'VYAJBKP1',
          tier: args.tier,
          businessDate: args.businessDate,
          sha256: expectedFingerprint
        }
      });

      const enc = new TextEncoder();
      const headBytes = enc.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`
      );
      const tailBytes = enc.encode(`\r\n--${boundary}--`);
      const body = new Uint8Array(headBytes.length + args.bytes.length + tailBytes.length);
      body.set(headBytes, 0);
      body.set(args.bytes, headBytes.length);
      body.set(tailBytes, headBytes.length + args.bytes.length);

      config.guard();
      const token = config.getAccessToken();
      const uploadRes = await config.request(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,ownedByMe,shared`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store'
      });
      config.guard();
      if (uploadRes.status === 401) throw new Error('DRIVE_REAUTHORIZE');
      if (!uploadRes.ok && uploadRes.status !== 409) throw new Error(`DRIVE_UPLOAD_HTTP_${uploadRes.status}`);

      // Mandatory readback verification (metadata + raw ciphertext bytes)
      const metaCheck = (await apiJson(`/files/${fileId}`, {fields: 'id,ownedByMe,shared,trashed,parents'})) as unknown as DriveFileMeta;
      if (metaCheck.id !== fileId || metaCheck.ownedByMe !== true || metaCheck.shared !== false || metaCheck.trashed !== false) {
        throw new Error('DRIVE_UPLOAD_META_UNTRUSTED');
      }

      const token2 = config.getAccessToken();
      const dlRes = await config.request(`${DRIVE_API}/files/${fileId}?alt=media`, {
        method: 'GET',
        headers: {Authorization: `Bearer ${token2}`},
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store'
      });
      config.guard();
      if (!dlRes.ok) throw new Error('DRIVE_READBACK_FAILED');
      const readbackBytes = new Uint8Array(await dlRes.arrayBuffer());
      const actualFingerprint = await sha256Bytes(readbackBytes);
      if (readbackBytes.byteLength !== args.bytes.byteLength || actualFingerprint !== expectedFingerprint) {
        throw new Error('DRIVE_READBACK_HASH_MISMATCH');
      }

      return Object.freeze({
        fileId,
        folder: args.folder,
        tier: args.tier,
        fileName: args.fileName,
        businessDate: args.businessDate,
        month: args.businessDate.slice(0, 7),
        fingerprint: expectedFingerprint,
        byteLength: args.bytes.byteLength,
        verifiedAt: Date.now()
      });
    },

    // Lists owned, unshared, non-trashed VYAJBKP1 encrypted archives inside an approved Drive folder.
    async listFolderArchives(manifest: DriveFolderManifest, folder: DriveFolderName): Promise<readonly DriveListedArchive[]> {
      const folderId = manifest.folders[folder];
      if (!idOk(folderId)) throw new Error('DRIVE_FOLDER_MISSING');
      const q = `trashed = false and '${folderId}' in parents and mimeType != '${FOLDER_MIME}'`;
      const data = await apiJson('/files', {
        q,
        spaces: 'drive',
        orderBy: 'modifiedTime desc',
        pageSize: '50',
        fields: 'files(id,name,size,modifiedTime,ownedByMe,shared,trashed,appProperties)'
      });
      const files = Array.isArray(data['files']) ? (data['files'] as Array<DriveFileMeta & {size?: string; modifiedTime?: string; appProperties?: Record<string, string>}>) : [];
      const out: DriveListedArchive[] = [];
      for (const f of files) {
        if (!idOk(f.id) || f.ownedByMe !== true || f.shared !== false || f.trashed !== false) continue;
        out.push(Object.freeze({
          fileId: f.id,
          name: String(f.name ?? f.id),
          folder,
          modifiedTime: String(f.modifiedTime ?? ''),
          byteLength: parseInt(String(f.size ?? '0'), 10) || 0,
          sha256: typeof f.appProperties?.['sha256'] === 'string' ? f.appProperties['sha256'] : null
        }));
      }
      return Object.freeze(out);
    },

    // Downloads an owned, unshared encrypted archive and verifies its SHA-256 fingerprint before returning raw bytes.
    async downloadVerifiedArchive(fileId: string): Promise<Readonly<{bytes: Uint8Array; fingerprint: string; name: string}>> {
      if (!idOk(fileId)) throw new RangeError('DRIVE_FILE_ID');
      const meta = (await apiJson(`/files/${fileId}`, {
        fields: 'id,name,ownedByMe,shared,trashed,appProperties'
      })) as unknown as DriveFileMeta & {appProperties?: Record<string, string>};
      if (meta.id !== fileId || meta.ownedByMe !== true || meta.shared !== false || meta.trashed !== false) {
        throw new Error('DRIVE_DOWNLOAD_META_UNTRUSTED');
      }
      config.guard();
      const token = config.getAccessToken();
      const res = await config.request(`${DRIVE_API}/files/${fileId}?alt=media`, {
        method: 'GET',
        headers: {Authorization: `Bearer ${token}`},
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store'
      });
      config.guard();
      if (res.status === 401) throw new Error('DRIVE_REAUTHORIZE');
      if (!res.ok) throw new Error(`DRIVE_DOWNLOAD_HTTP_${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const fingerprint = await sha256Bytes(bytes);
      const expectedSha = meta.appProperties?.['sha256'];
      if (typeof expectedSha === 'string' && /^[a-f0-9]{64}$/i.test(expectedSha) && expectedSha.toLowerCase() !== fingerprint) {
        throw new Error('DRIVE_DOWNLOAD_HASH_MISMATCH');
      }
      return Object.freeze({bytes, fingerprint, name: String(meta.name ?? `${fileId}.vyajbkp`)});
    },

    // Non-destructive Safe Retention Trash: ONLY moves eligible temporary ('latest'/'half-monthly') copies to Drive Trash.
    // Permanently refuses to touch monthly-permanent, emergency, manual, or demo copies.
    async trashSafeCleanupFiles(candidates: readonly DriveBackupReceipt[]): Promise<readonly string[]> {
      const trashedIds: string[] = [];
      for (const c of candidates) {
        if (c.tier !== 'latest' && c.tier !== 'half-monthly') {
          throw new Error('DRIVE_PROTECTED_TIER_BLOCKED');
        }
        if (c.folder !== '01-Latest' && c.folder !== '02-Half-Monthly') {
          throw new Error('DRIVE_PROTECTED_FOLDER_BLOCKED');
        }
        if (!idOk(c.fileId)) continue;
        await apiJson(
          `/files/${c.fileId}`,
          {fields: 'id,trashed'},
          {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({trashed: true})
          }
        );
        trashedIds.push(c.fileId);
      }
      return Object.freeze(trashedIds);
    }
  });
}

// 3-Tier Backup Retention & Schedule Planner (Pure deterministic logic).
export interface BackupScheduleDecision {
  readonly shouldUploadLatest: boolean;
  readonly skipReason: 'unchanged-fingerprint' | 'within-5h-window' | null;
  readonly halfMonthlyDue: boolean;
  readonly monthlyPermanentDueForMonth: string | null;
  readonly weeklyDownloadReminderDue: boolean;
}

export function evaluateBackupSchedule(args: {
  nowMs: number;
  todayIst: string;
  currentFingerprint: string;
  receipts: readonly DriveBackupReceipt[];
  lastManualDownloadDate: string | null;
}): BackupScheduleDecision {
  const todayDay = calendarDay(args.todayIst);
  const currentMonth = args.todayIst.slice(0, 7);
  const dayOfMonth = parseInt(args.todayIst.slice(8, 10), 10);

  const latestReceipts = args.receipts
    .filter(r => r.tier === 'latest')
    .sort((a, b) => b.verifiedAt - a.verifiedAt);
  const lastLatest = latestReceipts[0];

  const unchanged = lastLatest !== undefined && lastLatest.fingerprint === args.currentFingerprint;
  const within5h = lastLatest !== undefined && args.nowMs - lastLatest.verifiedAt < 5 * 60 * 60 * 1000;
  const shouldUploadLatest = !unchanged && !within5h;
  const skipReason = unchanged ? 'unchanged-fingerprint' : within5h ? 'within-5h-window' : null;

  const hasHalfMonthly = args.receipts.some(r => r.tier === 'half-monthly' && r.month === currentMonth);
  const halfMonthlyDue = dayOfMonth >= 15 && !hasHalfMonthly;

  // Previous month permanent copy promotion check
  const year = parseInt(currentMonth.slice(0, 4), 10);
  const mon = parseInt(currentMonth.slice(5, 7), 10);
  const prevMonth = mon === 1 ? `${year - 1}-12` : `${year}-${String(mon - 1).padStart(2, '0')}`;
  const hasPrevData = args.receipts.some(r => r.month === prevMonth);
  const hasPrevPermanent = args.receipts.some(r => r.tier === 'monthly-permanent' && r.month === prevMonth);
  const monthlyPermanentDueForMonth = hasPrevData && !hasPrevPermanent ? prevMonth : null;

  const weeklyDownloadReminderDue =
    args.lastManualDownloadDate === null || todayDay - calendarDay(args.lastManualDownloadDate) >= 7;

  return Object.freeze({
    shouldUploadLatest,
    skipReason,
    halfMonthlyDue,
    monthlyPermanentDueForMonth,
    weeklyDownloadReminderDue
  });
}

// Safe Cleanup Planner: ONLY marks temporary/half-monthly copies of a target month eligible AFTER
// a verified monthly-permanent copy exists for that exact month. Never touches permanent, emergency,
// manual, or active latest copy.
export function planSafeRetentionCleanup(
  receipts: readonly DriveBackupReceipt[],
  targetMonth: string,
  activeLatestFileId: string | null
): readonly DriveBackupReceipt[] {
  const hasVerifiedPermanent = receipts.some(
    r => r.tier === 'monthly-permanent' && r.month === targetMonth && /^[a-f0-9]{64}$/.test(r.fingerprint)
  );
  if (!hasVerifiedPermanent) return Object.freeze([]);
  return Object.freeze(
    receipts.filter(
      r =>
        r.month === targetMonth &&
        (r.tier === 'latest' || r.tier === 'half-monthly') &&
        r.fileId !== activeLatestFileId
    )
  );
}
