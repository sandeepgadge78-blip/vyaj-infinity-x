// Unified Android Native Bridge (window.VyajNative) with clean Desktop/Browser PWA fallback.
// Handles Hardware BiometricPrompt + Keystore secret custody, FileProvider export/share,
// WorkManager 5-hr backup & IST reminder scheduling, and Back/Pause lifecycle hooks.

export interface VyajAndroidBridgeApi {
  isBiometricAvailable(): boolean;
  hasBiometricSecret(): boolean;
  enrollBiometricSecret(reqId: string, secret: string): void;
  promptBiometricUnlock(reqId: string): void;
  clearBiometricSecret(): boolean;
  exportAndShareBase64(fileName: string, mimeType: string, base64Data: string): boolean;
  saveLocalBackupFile(fileName: string, base64Data: string): string;
  scheduleWorkManager(intervalHours: number, pendingDueCount: number): boolean;
  getAppVersion(): string;
}

declare global {
  interface Window {
    VyajNative?: VyajAndroidBridgeApi;
    __vyajBiometricCallbacks?: Record<string, (ok: boolean, payload: string) => void>;
    __vyajHandleBack?: () => boolean;
    __vyajNativePause?: () => void;
  }
}

export interface BiometricCapability {
  readonly available: boolean;
  readonly enrolled: boolean;
  readonly provider: 'android-keystore' | 'webauthn-platform' | 'none';
}

export function isAndroidNativeHost(): boolean {
  return typeof window !== 'undefined' && typeof window.VyajNative === 'object' && window.VyajNative !== null;
}

export async function checkBiometricSupport(): Promise<BiometricCapability> {
  if (isAndroidNativeHost()) {
    try {
      const available = Boolean(window.VyajNative!.isBiometricAvailable());
      const enrolled = available && Boolean(window.VyajNative!.hasBiometricSecret());
      return Object.freeze({available, enrolled, provider: available ? 'android-keystore' : 'none'});
    } catch {
      return Object.freeze({available: false, enrolled: false, provider: 'none'});
    }
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      const ok = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return Object.freeze({available: ok, enrolled: false, provider: ok ? 'webauthn-platform' : 'none'});
    } catch {
      return Object.freeze({available: false, enrolled: false, provider: 'none'});
    }
  }
  return Object.freeze({available: false, enrolled: false, provider: 'none'});
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    for (let j = 0; j < sub.length; j++) bin += String.fromCharCode(sub[j]!);
  }
  return btoa(bin);
}

export function enrollNativeBiometricPin(pin: string): Promise<boolean> {
  if (!/^\d{6}$/.test(pin)) return Promise.reject(new RangeError('PIN_FORMAT'));
  if (!isAndroidNativeHost()) return Promise.reject(new Error('ANDROID_BIOMETRIC_UNAVAILABLE'));
  return new Promise((resolve, reject) => {
    const reqId = `bio_enr_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    window.__vyajBiometricCallbacks = window.__vyajBiometricCallbacks ?? {};
    window.__vyajBiometricCallbacks[reqId] = (ok, msg) => {
      delete window.__vyajBiometricCallbacks?.[reqId];
      if (ok) resolve(true);
      else reject(new Error(msg || 'BIOMETRIC_ENROLL_FAILED'));
    };
    window.VyajNative!.enrollBiometricSecret(reqId, pin);
  });
}

export function promptNativeBiometricUnlock(): Promise<string> {
  if (!isAndroidNativeHost()) return Promise.reject(new Error('ANDROID_BIOMETRIC_UNAVAILABLE'));
  return new Promise((resolve, reject) => {
    const reqId = `bio_unl_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    window.__vyajBiometricCallbacks = window.__vyajBiometricCallbacks ?? {};
    window.__vyajBiometricCallbacks[reqId] = (ok, payload) => {
      delete window.__vyajBiometricCallbacks?.[reqId];
      if (ok && /^\d{6}$/.test(payload)) resolve(payload);
      else reject(new Error(payload || 'BIOMETRIC_DENIED'));
    };
    window.VyajNative!.promptBiometricUnlock(reqId);
  });
}

export function clearNativeBiometricPin(): boolean {
  if (!isAndroidNativeHost()) return false;
  try {
    return Boolean(window.VyajNative!.clearBiometricSecret());
  } catch {
    return false;
  }
}

export function exportFileNativeOrWeb(bytes: Uint8Array, fileName: string, mimeType: string): 'android-share' | 'web-download' {
  if (isAndroidNativeHost()) {
    const b64 = bytesToBase64(bytes);
    const ok = window.VyajNative!.exportAndShareBase64(fileName, mimeType, b64);
    if (!ok) throw new Error('ANDROID_FILE_EXPORT_FAILED');
    return 'android-share';
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {type: mimeType});
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return 'web-download';
}

export function saveNativeLocalBackupCopy(bytes: Uint8Array, fileName: string): string | null {
  if (!isAndroidNativeHost()) return null;
  const savedPath = window.VyajNative!.saveLocalBackupFile(fileName, bytesToBase64(bytes));
  return savedPath || null;
}

export function scheduleNativeBackgroundWork(intervalHours = 5, pendingDueCount = 0): boolean {
  if (!isAndroidNativeHost()) return false;
  const safeHours = Math.max(1, Math.min(24, Math.trunc(intervalHours)));
  try {
    return Boolean(window.VyajNative!.scheduleWorkManager(safeHours, Math.max(0, Math.trunc(pendingDueCount))));
  } catch {
    return false;
  }
}

export function registerNativeLifecycleHooks(hooks: {onBack: () => boolean; onPause: () => void}): () => void {
  if (typeof window === 'undefined') return () => {};
  window.__vyajHandleBack = hooks.onBack;
  window.__vyajNativePause = hooks.onPause;
  return () => {
    if (window.__vyajHandleBack === hooks.onBack) delete window.__vyajHandleBack;
    if (window.__vyajNativePause === hooks.onPause) delete window.__vyajNativePause;
  };
}
