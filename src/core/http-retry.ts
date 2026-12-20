/**
 * Transient HTTP retry policy mirroring `chilleast_core/lib/src/auth/http_retry.dart`.
 *
 * Safe idempotent methods (`GET`, `HEAD`, `OPTIONS`) retry automatically.
 * Non-idempotent methods (`POST`, `PUT`, `DELETE`, `PATCH`) never retry
 * unless explicitly opted in via `HttpRetryPolicy.idempotentRead`.
 */
export interface HttpRetryPolicyConfig {
  maxRetries?: number;
  maxReceiveTimeoutRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  retryableStatusCodes?: ReadonlySet<number>;
  idempotent?: boolean;
  maxRetryAfterMs?: number;
}

export class HttpRetryPolicy {
  static readonly defaultRetryableStatusCodes: ReadonlySet<number> = new Set([429, 502, 503, 504]);

  static readonly standard = new HttpRetryPolicy();
  static readonly disabled = new HttpRetryPolicy({
    maxRetries: 0,
    maxReceiveTimeoutRetries: 0,
  });
  static readonly idempotentRead = new HttpRetryPolicy({
    idempotent: true,
  });

  readonly maxRetries: number;
  readonly maxReceiveTimeoutRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly jitter: boolean;
  readonly retryableStatusCodes: ReadonlySet<number>;
  readonly idempotent: boolean;
  readonly maxRetryAfterMs: number;

  constructor(config?: HttpRetryPolicyConfig) {
    this.maxRetries = config?.maxRetries ?? 2;
    this.maxReceiveTimeoutRetries = config?.maxReceiveTimeoutRetries ?? 1;
    this.baseDelayMs = config?.baseDelayMs ?? 350;
    this.maxDelayMs = config?.maxDelayMs ?? 1500;
    this.jitter = config?.jitter ?? true;
    this.retryableStatusCodes =
      config?.retryableStatusCodes ?? HttpRetryPolicy.defaultRetryableStatusCodes;
    this.idempotent = config?.idempotent ?? false;
    this.maxRetryAfterMs = config?.maxRetryAfterMs ?? 5000;
  }

  get isEnabled(): boolean {
    return this.maxRetries > 0;
  }

  allowsMethod(method: string): boolean {
    if (this.idempotent) return true;
    const upper = method.toUpperCase();
    return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
  }

  shouldRetryStatus(statusCode: number, attempt: number, method = 'GET'): boolean {
    if (!this.isEnabled || attempt >= this.maxRetries || !this.allowsMethod(method)) {
      return false;
    }
    return this.retryableStatusCodes.has(statusCode);
  }

  shouldRetryError(error: unknown, attempt: number, method = 'GET'): boolean {
    if (!this.isEnabled || attempt >= this.maxRetries || !this.allowsMethod(method)) {
      return false;
    }
    const isTimeout =
      error instanceof Error &&
      (error.name === 'TimeoutError' ||
        error.name === 'AbortError' ||
        error.message.toLowerCase().includes('timeout'));
    if (isTimeout) {
      return attempt < this.maxReceiveTimeoutRetries;
    }
    return true;
  }

  computeDelayMs(
    attempt: number,
    options?: { retryAfterHeader?: string | null; random?: () => number },
  ): number {
    const retryAfter = HttpRetryPolicy.parseRetryAfterMs(
      options?.retryAfterHeader ?? null,
      this.maxRetryAfterMs,
    );
    if (retryAfter !== null) {
      return retryAfter;
    }
    if (this.baseDelayMs <= 0 || this.maxDelayMs <= 0) {
      return 0;
    }
    const shift = Math.max(0, Math.min(attempt, 10));
    let ms = this.baseDelayMs * (1 << shift);
    if (ms > this.maxDelayMs) ms = this.maxDelayMs;
    if (this.jitter) {
      const rng = options?.random ?? Math.random;
      const factor = 0.8 + rng() * 0.4;
      ms = Math.round(ms * factor);
    }
    return ms;
  }

  static parseRetryAfterMs(header: string | null, maxMs = 5000): number | null {
    if (!header) return null;
    const trimmed = header.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const seconds = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(seconds * 1000, maxMs);
  }
}

export async function waitForRetry(delayMs: number): Promise<void> {
  if (delayMs <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}
