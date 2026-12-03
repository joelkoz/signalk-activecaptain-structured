// The work queue: one worker takes the most urgent item first.
//
//   P0  detail for one id a client asked for (route / destination waypoint)
//   P1  viewed area: list its cells, then details nearest the view first
//   P2  selected pre-fetch cells
//   P3  refresh (changed or over-age points)

import { haversine, type Position } from '../store/geo'

export type Priority = 0 | 1 | 2 | 3

export type WorkItem =
  | { kind: 'list'; cell: string; priority: Priority; lat: number; lon: number }
  | { kind: 'detail'; acId: string; cell: string; priority: Priority; lat: number; lon: number }

export function itemKey(i: WorkItem): string {
  return i.kind === 'list' ? `list:${i.cell}` : `detail:${i.acId}`
}

export class WorkQueue {
  private items = new Map<string, WorkItem>()
  private focus: Position | undefined
  private waiters: (() => void)[] = []

  get size(): number {
    return this.items.size
  }

  depthByPriority(): [number, number, number, number] {
    const d: [number, number, number, number] = [0, 0, 0, 0]
    for (const i of this.items.values()) d[i.priority]++
    return d
  }

  /** Where the user is looking: P1 work nearest this goes first. */
  setFocus(p: Position | undefined): void {
    this.focus = p
  }

  /** Adds an item, or raises an existing one's priority. */
  add(item: WorkItem): void {
    const k = itemKey(item)
    const cur = this.items.get(k)
    if (cur && cur.priority <= item.priority) return
    this.items.set(k, item)
    const w = this.waiters
    this.waiters = []
    for (const fn of w) fn()
  }

  has(key: string): boolean {
    return this.items.has(key)
  }

  remove(key: string): void {
    this.items.delete(key)
  }

  /** Removes and returns the most urgent item. */
  take(): WorkItem | undefined {
    let best: WorkItem | undefined
    let bestD = Infinity
    for (const i of this.items.values()) {
      if (best && i.priority > best.priority) continue
      // Lists before details within a priority: a list finds the work.
      const d =
        (i.kind === 'list' ? 0 : 1e9) +
        (this.focus ? haversine(this.focus.latitude, this.focus.longitude, i.lat, i.lon) : 0)
      if (!best || i.priority < best.priority || d < bestD) {
        best = i
        bestD = d
      }
    }
    if (best) this.items.delete(itemKey(best))
    return best
  }

  /** Applies fn to every item; fn returns the new item, or undefined to drop it. */
  rewrite(fn: (i: WorkItem) => WorkItem | undefined): void {
    for (const [k, i] of [...this.items]) {
      const n = fn(i)
      if (!n) this.items.delete(k)
      else this.items.set(k, n)
    }
  }

  /** Resolves when an item is added (or after ms). */
  wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(done, ms)
      function done() {
        clearTimeout(t)
        resolve()
      }
      this.waiters.push(done)
    })
  }

  clear(): void {
    this.items.clear()
    const w = this.waiters
    this.waiters = []
    for (const fn of w) fn()
  }
}
