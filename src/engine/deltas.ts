// Coalesces waypoint changes into v2 resource deltas, the same shape the
// server's resources API emits, so clients merge them one id at a time.

export const FLUSH_MS = 1000
export const MAX_VALUES = 50

export type DeltaSend = (values: { path: string; value: unknown }[]) => void

export class DeltaCoalescer {
  private pending = new Map<string, unknown>()
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly send: DeltaSend,
    private readonly flushMs = FLUSH_MS,
    private readonly maxValues = MAX_VALUES
  ) {}

  /** Queue a waypoint value (or null for a removal). Later wins per id. */
  push(waypointId: string, value: unknown): void {
    this.pending.delete(waypointId)
    this.pending.set(waypointId, value)
    if (this.pending.size >= this.maxValues) {
      this.flush()
      return
    }
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.flushMs)
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    while (this.pending.size) {
      const batch: { path: string; value: unknown }[] = []
      for (const [id, value] of this.pending) {
        batch.push({ path: `resources.waypoints.${id}`, value })
        this.pending.delete(id)
        if (batch.length >= this.maxValues) break
      }
      this.send(batch)
    }
  }

  /** Drop anything pending (plugin stop). */
  clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.pending.clear()
  }
}
