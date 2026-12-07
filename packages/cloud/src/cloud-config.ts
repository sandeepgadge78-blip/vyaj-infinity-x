// Non-secret public Cloud Configuration store (Firebase Web Config + Google Drive OAuth Client ID).
// NEVER stores passwords, refresh tokens, service accounts, or OAuth client secrets.
// Hard-blocks legacy production project IDs (hishob-4b548) to prevent accidental cross-project writes.

import type {DriveBackupReceipt, DriveFolderManifest} from './drive-backup.js';

export const BLOCKED_LEGACY_PROJECTS = Object.freeze(['hishob-4b548']);

export interface FirebasePublicConfig {
  readonly projectId: string;
  readonly apiKey: string;
  readonly appId: string;
  readonly ownerUid: string;
}

export interface SavedCloudSettings {
  readonly driveClientId: string;
  readonly driveManifest: DriveFolderManifest | null;
  readonly firebase: FirebasePublicConfig | null;
  readonly receipts: readonly DriveBackupReceipt[];
}

const CLOUD_SETTINGS_KEY = 'vyaj-cloud-live-settings-v2';

export function validateDriveClientId(raw: string): string {
  const clean = raw.trim();
  if (!/^[A-Za-z0-9_-]{8,120}\.apps\.googleusercontent\.com$/.test(clean)) {
    throw new RangeError('INVALID_DRIVE_CLIENT_ID');
  }
  return clean;
}

export function validateFirebasePublicConfig(input: FirebasePublicConfig): FirebasePublicConfig {
  const projectId = input.projectId.trim();
  const apiKey = input.apiKey.trim();
  const appId = input.appId.trim();
  const ownerUid = input.ownerUid.trim();

  if (BLOCKED_LEGACY_PROJECTS.includes(projectId.toLowerCase())) {
    throw new Error('LEGACY_PROJECT_BLOCKED');
  }
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(projectId)) throw new RangeError('FIREBASE_PROJECT_ID');
  if (!/^AIza[A-Za-z0-9_-]{25,100}$/.test(apiKey)) throw new RangeError('FIREBASE_API_KEY');
  if (!/^1:[0-9]+:web:[a-f0-9]+$/i.test(appId)) throw new RangeError('FIREBASE_APP_ID');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ownerUid)) throw new RangeError('FIREBASE_OWNER_UID');

  return Object.freeze({projectId, apiKey, appId, ownerUid});
}

export function defaultCloudSettings(): SavedCloudSettings {
  return Object.freeze({
    driveClientId: '',
    driveManifest: null,
    firebase: null,
    receipts: Object.freeze([])
  });
}

export function loadCloudSettings(): SavedCloudSettings {
  try {
    if (typeof localStorage === 'undefined') return defaultCloudSettings();
    const raw = localStorage.getItem(CLOUD_SETTINGS_KEY);
    if (!raw || raw.length > 65_536) return defaultCloudSettings();
    const parsed = JSON.parse(raw) as Partial<SavedCloudSettings>;
    return Object.freeze({
      driveClientId: typeof parsed.driveClientId === 'string' ? parsed.driveClientId : '',
      driveManifest: parsed.driveManifest ?? null,
      firebase: parsed.firebase ?? null,
      receipts: Array.isArray(parsed.receipts) ? Object.freeze(parsed.receipts.slice(0, 100)) : Object.freeze([])
    });
  } catch {
    return defaultCloudSettings();
  }
}

export function saveCloudSettings(next: SavedCloudSettings): SavedCloudSettings {
  const clean: SavedCloudSettings = Object.freeze({
    driveClientId: next.driveClientId.trim(),
    driveManifest: next.driveManifest,
    firebase: next.firebase,
    receipts: Object.freeze(next.receipts.slice(0, 100))
  });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CLOUD_SETTINGS_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota errors
  }
  return clean;
}
