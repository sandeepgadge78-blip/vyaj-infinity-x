// Production App Lock Controller: 60s idle auto-lock, immediate background/visibility lock,
// monotonic clock enforcement, and 9 digest-bound single-use 30s critical action permits.

export type CriticalAction =
  | 'settlement'
  | 'reversal'
  | 'restore'
  | 'import'
  | 'month-close'
  | 'key-rotation'
  | 'business-settings'
  | 'export'
  | 'delete';

const CRITICAL_ACTIONS = new Set<CriticalAction>([
  'settlement',
  'reversal',
  'restore',
  'import',
  'month-close',
  'key-rotation',
  'business-settings',
  'export',
  'delete'
]);

export type SessionToken = Readonly<{readonly __brand: 'VyajSession'}>;
export type CriticalPermit = Readonly<{readonly __brand: 'VyajPermit'}>;

export class AppLockController {
  readonly #owner: string;
  readonly #verifyPin: (pin: string) => Promise<boolean>;
  readonly #clock: () => number;
  readonly #idleTimeoutMs: number;
  #seenClock = 0;
  #lastActivity = 0;
  #visible = true;
  #session: SessionToken | null = null;
  #permit: {token: CriticalPermit; session: SessionToken; action: CriticalAction; digest: string; expiresAt: number} | null = null;

  constructor(config: {
    owner: string;
    verifyPin: (pin: string) => Promise<boolean>;
    clock?: () => number;
    idleTimeoutMs?: number;
  }) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(config.owner)) throw new RangeError('OWNER');
    this.#owner = config.owner;
    this.#verifyPin = config.verifyPin;
    this.#clock = config.clock ?? (() => performance.now());
    this.#idleTimeoutMs = config.idleTimeoutMs ?? 60_000;
    if (!Number.isSafeInteger(this.#idleTimeoutMs) || this.#idleTimeoutMs < 1000 || this.#idleTimeoutMs > 60_000) {
      throw new RangeError('IDLE_TIMEOUT');
    }
  }

  #now(): number {
    const t = this.#clock();
    if (!Number.isFinite(t) || t < 0 || t < this.#seenClock) {
      this.lock();
      throw new Error('CLOCK_INVALID');
    }
    this.#seenClock = t;
    return t;
  }

  lock(): void {
    this.#session = null;
    this.#permit = null;
  }

  suspend(): void {
    this.#visible = false;
    this.lock();
  }

  resume(): void {
    this.#visible = true;
  }

  async unlock(pin: string): Promise<SessionToken> {
    if (!this.#visible) throw new Error('APP_BACKGROUNDED');
    if (!/^\d{6}$/.test(pin)) throw new RangeError('PIN_FORMAT');
    this.lock();
    const ok = await this.#verifyPin(pin);
    if (!ok || !this.#visible) {
      this.lock();
      throw new Error('PIN_DENIED');
    }
    this.#lastActivity = this.#now();
    this.#session = Object.freeze({__brand: 'VyajSession' as const});
    return this.#session;
  }

  assert(session: SessionToken | null, owner: string): true {
    if (!this.#visible || !session || session !== this.#session || owner !== this.#owner) {
      throw new Error('SESSION_DENIED');
    }
    if (this.#now() - this.#lastActivity >= this.#idleTimeoutMs) {
      this.lock();
      throw new Error('SESSION_EXPIRED');
    }
    return true;
  }

  touch(session: SessionToken): void {
    this.assert(session, this.#owner);
    this.#lastActivity = this.#now();
  }

  isActive(): boolean {
    if (!this.#session) return false;
    try {
      return this.assert(this.#session, this.#owner);
    } catch {
      return false;
    }
  }

  async authorizeCritical(session: SessionToken, action: CriticalAction, digest: string, pin: string): Promise<CriticalPermit> {
    this.assert(session, this.#owner);
    if (!CRITICAL_ACTIONS.has(action) || !/^[a-f0-9]{64}$/.test(digest)) throw new RangeError('CRITICAL_ACTION');
    if (!/^\d{6}$/.test(pin)) throw new RangeError('PIN_FORMAT');
    this.#permit = null;
    const ok = await this.#verifyPin(pin);
    if (!ok) {
      this.lock();
      throw new Error('PIN_DENIED');
    }
    this.assert(session, this.#owner);
    const token: CriticalPermit = Object.freeze({__brand: 'VyajPermit' as const});
    this.#permit = {token, session, action, digest, expiresAt: this.#now() + 30_000};
    return token;
  }

  consumeCritical(session: SessionToken, token: CriticalPermit, action: CriticalAction, digest: string): true {
    this.assert(session, this.#owner);
    const p = this.#permit;
    this.#permit = null;
    if (!p || p.token !== token || p.session !== session || p.action !== action || p.digest !== digest || this.#now() >= p.expiresAt) {
      throw new Error('CRITICAL_DENIED');
    }
    return true;
  }
}
