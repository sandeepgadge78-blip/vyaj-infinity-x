// Privacy-Safe Redacted Error Monitor & Safe Cache-Clean Recovery Engine.
// Stores ONLY technical error source/code/count — strips potential phone numbers & monetary strings.

export interface RedactedErrorEntry {
  readonly id: string;
  readonly ts: number;
  readonly source: 'JS_ERROR' | 'PROMISE_ERROR' | 'APP';
  readonly message: string;
  readonly count: number;
}

const STORAGE_KEY = 'vyaj-redacted-errors-v1';
const MAX_LOGS = 30;

function redactMessage(raw: unknown): string {
  const text = raw instanceof Error ? `${raw.name}: ${raw.message}` : String(raw ?? 'Unknown error');
  // Strip any 6+ digit numbers (mobile/UTR/account) to prevent PII leakage in technical logs
  return text.replace(/\d{6,}/g, '[REDACTED]').slice(0, 180);
}

export function getRedactedErrorLogs(): readonly RedactedErrorEntry[] {
  try {
    if (typeof localStorage === 'undefined') return Object.freeze([]);
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as RedactedErrorEntry[];
    return Object.freeze(Array.isArray(raw) ? raw : []);
  } catch {
    return Object.freeze([]);
  }
}

export function clearRedactedErrorLogs(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function recordRedactedError(source: RedactedErrorEntry['source'], err: unknown): RedactedErrorEntry {
  const now = Date.now();
  const message = redactMessage(err);
  const prev = [...getRedactedErrorLogs()];
  if (prev[0] && prev[0].source === source && prev[0].message === message && now - prev[0].ts < 5000) {
    const updated: RedactedErrorEntry = Object.freeze({...prev[0], ts: now, count: prev[0].count + 1});
    prev[0] = updated;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(prev));
    } catch {
      // ignore
    }
    return updated;
  }
  const entry: RedactedErrorEntry = Object.freeze({
    id: `err_${now}_${Math.random().toString(16).slice(2, 6)}`,
    ts: now,
    source,
    message,
    count: 1
  });
  const next = [entry, ...prev].slice(0, MAX_LOGS);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return entry;
}

export function buildRedactedErrorReport(): string {
  const logs = getRedactedErrorLogs();
  if (!logs.length) return 'VYAJ INFINITY X — कोणतीही तांत्रिक त्रुटी नोंदवलेली नाही.';
  return [
    '=== VYAJ INFINITY X — Redacted Technical Error Report ===',
    ...logs.map((l, i) => `${i + 1}. [${new Date(l.ts).toISOString()}] [${l.source}]${l.count > 1 ? ` (x${l.count})` : ''} ${l.message}`)
  ].join('\n');
}

// Clears ONLY static PWA cache (never touches IndexedDB financial data or Key Vault) and reloads safely.
export async function triggerSafeCacheCleanRecovery(): Promise<void> {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map(k => window.caches.delete(k)));
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.update().catch(() => {})));
    }
  } finally {
    if (typeof window !== 'undefined') window.location.reload();
  }
}

export function attachGlobalErrorMonitor(onBurstCrash: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let windowStart = 0;
  let burst = 0;
  const noteBurst = () => {
    const now = Date.now();
    if (now - windowStart > 10_000) {
      windowStart = now;
      burst = 1;
    } else {
      burst++;
      if (burst >= 3) onBurstCrash();
    }
  };
  const onErr = (ev: ErrorEvent) => {
    recordRedactedError('JS_ERROR', ev.error ?? ev.message);
    noteBurst();
  };
  const onRej = (ev: PromiseRejectionEvent) => {
    const code = String((ev.reason as {code?: string; name?: string} | null)?.code ?? (ev.reason as {name?: string} | null)?.name ?? '');
    if (code === 'AbortError' || code === 'NotAllowedError') return;
    recordRedactedError('PROMISE_ERROR', ev.reason);
    noteBurst();
  };
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onRej);
  return () => {
    window.removeEventListener('error', onErr);
    window.removeEventListener('unhandledrejection', onRej);
  };
}
