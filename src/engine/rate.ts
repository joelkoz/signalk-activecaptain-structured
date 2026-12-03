// Request pacing for ActiveCaptain: one request at a time, spaced by the
// configured rate, with exponential backoff after 429/5xx.

export const MIN_RATE = 0.2
/** Hard cap: no setting can exceed this many requests per second. */
export const MAX_RATE = 3
export const DEFAULT_RATE = 1

const BACKOFF_START_MS = 2_000
const BACKOFF_MAX_MS = 5 * 60_000

export interface Clock {
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

/** A sleep that an abort signal ends early (rejecting with the reason). */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep
}

export function clampRate(r: unknown): number {
  const n = typeof r === 'number' && Number.isFinite(r) ? r : DEFAULT_RATE
  return Math.min(MAX_RATE, Math.max(MIN_RATE, n))
}

export class RateLimiter {
  private rate: number
  private nextAt = 0
  private backoffMs = 0
  private chain: Promise<void> = Promise.resolve()

  constructor(
    rate: number = DEFAULT_RATE,
    private readonly clock: Clock = realClock
  ) {
    this.rate = clampRate(rate)
  }

  setRate(r: number): void {
    this.rate = clampRate(r)
  }

  getRate(): number {
    return this.rate
  }

  /** Current backoff delay in ms (0 when not backing off). */
  getBackoff(): number {
    return this.backoffMs
  }

  /**
   * Resolves when the caller may send one request. Callers are served in
   * order, each at least 1/rate seconds after the previous one (plus any
   * backoff).
   */
  acquire(signal?: AbortSignal): Promise<void> {
    const turn = this.chain.then(async () => {
      signal?.throwIfAborted()
      const wait = this.nextAt - this.clock.now()
      if (wait > 0) await this.clock.sleep(wait, signal)
      this.nextAt = this.clock.now() + 1000 / this.rate + this.backoffMs
    })
    this.chain = turn.catch(() => undefined)
    return turn
  }

  /** A 429/5xx: grow the backoff (2 s doubling, max 5 min). */
  penalize(): void {
    this.backoffMs = this.backoffMs
      ? Math.min(BACKOFF_MAX_MS, this.backoffMs * 2)
      : BACKOFF_START_MS
    this.nextAt = Math.max(this.nextAt, this.clock.now() + this.backoffMs)
  }

  /** A success: back to the configured rate. */
  reward(): void {
    this.backoffMs = 0
  }
}
