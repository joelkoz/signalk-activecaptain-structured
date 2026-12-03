// Pre-fetch: a 1° grid over a map. Selected cells are fetched in full and
// kept up to date; the side list shows their progress.

import { useCallback, useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import {
  api,
  formatAge,
  formatBytes,
  formatCount,
  patchSettings,
  type CellState,
  type Limits,
  type Settings,
  type Status
} from './api'

const MIN_GRID_ZOOM = 4
const MAX_GRID_CELLS = 900
const POLL_MS = 3000

export function cellLabel(id: string): string {
  const [la, lo] = id.split('_').map(Number)
  return `${Math.abs(la)}°${la < 0 ? 'S' : 'N'} ${Math.abs(lo)}°${lo < 0 ? 'W' : 'E'}`
}

function cellBounds(id: string): [L.LatLngTuple, L.LatLngTuple] {
  const [la, lo] = id.split('_').map(Number)
  return [
    [la, lo],
    [la + 1, lo + 1]
  ]
}

function cellsInView(b: L.LatLngBounds): string[] {
  const out: string[] = []
  const s = Math.max(-90, Math.floor(b.getSouth()))
  const n = Math.min(89, Math.floor(b.getNorth()))
  const w = Math.floor(b.getWest())
  const e = Math.floor(b.getEast())
  for (let la = s; la <= n; la++) {
    for (let lo = w; lo <= e; lo++) {
      const wrapped = ((((lo + 180) % 360) + 360) % 360) - 180
      out.push(`${la}_${wrapped}`)
      if (out.length >= MAX_GRID_CELLS) return out
    }
  }
  return out
}

function escapeHtml(t: string): string {
  return t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
}

function progress(c: CellState | undefined): number {
  if (!c || !c.indexed) return 0
  return c.complete / c.indexed
}

interface Props {
  settings: Settings
  limits: Limits
  status: Status | undefined
  writable: boolean
  onSettings: (s: Settings) => void
}

export function PrefetchTab({ settings, limits, status, writable, onSettings }: Props) {
  const mapDiv = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(undefined)
  const grid = useRef<L.LayerGroup>(undefined)
  const [cells, setCells] = useState<Map<string, CellState>>(new Map())
  const [selected, setSelected] = useState<Set<string>>(() => new Set(settings.cells))
  const [paint, setPaint] = useState(false)
  const [message, setMessage] = useState<string>()
  const [zoom, setZoom] = useState(3)
  const painting = useRef<{ on: boolean; target: boolean } | undefined>(undefined)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  // ---- data ----

  const loadCells = useCallback(async () => {
    const m = map.current
    if (!m) return
    const b = m.getBounds()
    const bbox: [number, number, number, number] = [
      Math.max(-180, b.getWest()),
      Math.max(-90, b.getSouth()),
      Math.min(180, b.getEast()),
      Math.min(90, b.getNorth())
    ]
    try {
      const r = await api.cells(bbox)
      setCells(new Map(r.cells.map((c) => [c.id, c])))
    } catch (e) {
      setMessage((e as Error).message)
    }
  }, [])

  const save = useCallback(
    (next: Set<string>) => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(async () => {
        if (next.size > limits.maxCells) {
          setMessage(`At most ${limits.maxCells} cells can be selected.`)
          return
        }
        try {
          const s = await patchSettings((cur) => ({ ...cur, cells: [...next].sort() }))
          onSettings(s)
          setMessage(undefined)
          void loadCells()
        } catch (e) {
          setMessage((e as Error).message)
        }
      }, 700)
    },
    [limits.maxCells, loadCells, onSettings]
  )

  const setCell = useCallback(
    (id: string, on: boolean) => {
      const cur = selectedRef.current
      if (cur.has(id) === on) return
      const next = new Set(cur)
      if (on) next.add(id)
      else next.delete(id)
      setSelected(next)
      save(next)
    },
    [save]
  )

  // ---- map ----

  useEffect(() => {
    if (!mapDiv.current || map.current) return
    const m = L.map(mapDiv.current, { worldCopyJump: true, minZoom: 2 })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(m)
    L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: 'Seamarks &copy; OpenSeaMap'
    }).addTo(m)
    grid.current = L.layerGroup().addTo(m)
    map.current = m
    if (settings.cells.length) {
      const bounds = L.latLngBounds(settings.cells.flatMap((c) => cellBounds(c)))
      m.fitBounds(bounds.pad(0.3), { maxZoom: 7 })
    } else {
      m.setView([30, -40], 3)
      void fetch('/signalk/v1/api/vessels/self/navigation/position/value', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : undefined))
        .then((p: { latitude?: number; longitude?: number } | undefined) => {
          if (p && typeof p.latitude === 'number' && typeof p.longitude === 'number') m.setView([p.latitude, p.longitude], 6)
        })
        .catch(() => undefined)
    }
    const onMove = () => {
      setZoom(m.getZoom())
      void loadCells()
    }
    m.on('moveend', onMove)
    onMove()
    const stop = () => {
      painting.current = undefined
    }
    window.addEventListener('mouseup', stop)
    return () => {
      window.removeEventListener('mouseup', stop)
      m.remove()
      map.current = undefined
    }
    // settings.cells only seeds the first view, so it is not a dependency.
  }, [loadCells])

  useEffect(() => {
    const m = map.current
    if (!m) return
    if (paint) m.dragging.disable()
    else m.dragging.enable()
  }, [paint])

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadCells()
    }, POLL_MS)
    return () => clearInterval(t)
  }, [loadCells])

  // ---- grid drawing ----

  useEffect(() => {
    const m = map.current
    const g = grid.current
    if (!m || !g) return
    g.clearLayers()
    if (zoom < MIN_GRID_ZOOM) return
    for (const id of cellsInView(m.getBounds())) {
      const c = cells.get(id)
      const sel = selected.has(id)
      const p = progress(c)
      const rect = L.rectangle(cellBounds(id), {
        color: sel ? '#1f6feb' : '#5b6b7b',
        weight: sel ? 2 : 0.6,
        opacity: sel ? 0.95 : 0.5,
        fillColor: sel ? (p >= 1 ? '#2e7d32' : '#1f6feb') : c?.listedAt ? '#8a96a3' : '#000000',
        fillOpacity: sel ? 0.12 + 0.28 * p : c?.listedAt ? 0.1 : 0.02,
        bubblingMouseEvents: false
      })
      const lines = [`<b>${cellLabel(id)}</b>`]
      if (c?.listedAt) lines.push(`${formatCount(c.complete)} of ${formatCount(c.indexed)} points fetched`, `Listed ${formatAge(c.listedAt)}`)
      else lines.push(sel ? 'Waiting to be listed' : 'Not fetched yet')
      if (c?.error) lines.push(`<span style="color:#c62828">${escapeHtml(c.error)}</span>`)
      lines.push(sel ? 'Selected for pre-fetch' : writable ? 'Click to select' : '')
      rect.bindTooltip(lines.filter(Boolean).join('<br>'), { sticky: true })
      if (writable) {
        rect.on('click', () => {
          if (!paint) setCell(id, !selectedRef.current.has(id))
        })
        rect.on('mousedown', () => {
          if (!paint) return
          const target = !selectedRef.current.has(id)
          painting.current = { on: true, target }
          setCell(id, target)
        })
        rect.on('mouseover', () => {
          if (paint && painting.current?.on) setCell(id, painting.current.target)
        })
      }
      if (zoom >= 7 && c?.listedAt) {
        L.marker(L.latLngBounds(cellBounds(id)).getCenter(), {
          interactive: false,
          icon: L.divIcon({ className: 'cell-label', html: `${formatCount(c.complete)}/${formatCount(c.indexed)}` })
        }).addTo(g)
      }
      rect.addTo(g)
    }
  }, [cells, selected, zoom, paint, writable, setCell])

  // ---- settings form ----

  const saveNumber = async (key: 'ratePerSecond' | 'maxAgeDays' | 'diskCapMB', raw: string, min: number, max: number) => {
    const v = Number(raw)
    if (v === settings[key]) return
    if (!Number.isFinite(v) || v < min || v > max) {
      setMessage(`Enter a value between ${min} and ${max}.`)
      return
    }
    try {
      onSettings(await patchSettings((s) => ({ ...s, [key]: v })))
      setMessage(undefined)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const clearViewed = async () => {
    if (!confirm('Delete every stored point outside the selected cells? Areas you view are fetched again as needed.')) return
    try {
      const r = await api.clearViewed()
      setMessage(`Deleted ${formatCount(r.removed)} points.`)
      void loadCells()
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const refreshCell = async (id: string) => {
    try {
      await api.refreshCell(id)
      setMessage(`${cellLabel(id)} queued for refresh.`)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const goTo = (id: string) => map.current?.fitBounds(L.latLngBounds(cellBounds(id)).pad(0.5))

  const sorted = [...selected].sort()
  return (
    <div className="prefetch">
      <div className="map-col">
        <div className="map-tools">
          <span className="muted">
            {zoom < MIN_GRID_ZOOM
              ? 'Zoom in to see the 1° grid.'
              : writable
                ? paint
                  ? 'Drag across cells to select or deselect them.'
                  : 'Click a cell to select or deselect it.'
                : 'Selected cells are outlined in blue.'}
          </span>
          {writable && (
            <label className="paint-toggle">
              <input type="checkbox" checked={paint} onChange={(e) => setPaint(e.target.checked)} /> Drag to select
            </label>
          )}
        </div>
        <div ref={mapDiv} className="map" />
      </div>
      <aside>
        <h2>Selected cells ({selected.size})</h2>
        <p className="muted small">
          Selected cells are fetched in full and kept up to date, so their points are there offshore. Areas you look at
          in a chart plotter are fetched too, without selecting them.
        </p>
        {message && <div className="notice small">{message}</div>}
        <ul className="cell-list">
          {sorted.length === 0 && <li className="muted">None yet.</li>}
          {sorted.map((id) => {
            const c = cells.get(id)
            const p = progress(c)
            return (
              <li key={id}>
                <button className="link" onClick={() => goTo(id)} title="Show on the map">
                  {cellLabel(id)}
                </button>
                <div className="bar" aria-label={`${Math.round(p * 100)}% fetched`}>
                  <div style={{ width: `${Math.round(p * 100)}%` }} />
                </div>
                <div className="muted small">
                  {c?.listedAt
                    ? `${formatCount(c.complete)} / ${formatCount(c.indexed)} · ${formatAge(c.listedAt)}`
                    : c?.queued
                      ? 'queued'
                      : 'waiting'}
                  {c?.error && <span className="error"> · {c.error}</span>}
                </div>
                {writable && (
                  <div className="row-actions">
                    <button className="small" onClick={() => void refreshCell(id)}>
                      Refresh now
                    </button>
                    <button className="small" onClick={() => setCell(id, false)}>
                      Remove
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <h2>Fetching</h2>
        {status && (
          <div className="small">
            {status.online ? 'Online' : 'Offline, serving stored points'} · queue {formatCount(status.queue.total)} ·{' '}
            {formatCount(status.complete)} points · {formatBytes(status.storeBytes)}
            <div className="muted">{status.activity}</div>
          </div>
        )}
        <div className="form">
          <label>
            Time between requests
            <select
              value={settings.ratePerSecond}
              disabled={!writable}
              onChange={(e) => void saveNumber('ratePerSecond', e.target.value, limits.rate.min, limits.rate.max)}
            >
              {rateOptions(settings.ratePerSecond).map((r) => (
                <option key={r} value={r}>
                  {formatInterval(r)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Refresh points older than (days)
            <input
              type="number"
              min={limits.maxAgeDays.min}
              max={limits.maxAgeDays.max}
              defaultValue={settings.maxAgeDays}
              disabled={!writable}
              onBlur={(e) => void saveNumber('maxAgeDays', e.target.value, limits.maxAgeDays.min, limits.maxAgeDays.max)}
            />
          </label>
          <label>
            Disk cap (MB)
            <input
              type="number"
              min={limits.diskCapMB.min}
              max={limits.diskCapMB.max}
              defaultValue={settings.diskCapMB}
              disabled={!writable}
              onBlur={(e) => void saveNumber('diskCapMB', e.target.value, limits.diskCapMB.min, limits.diskCapMB.max)}
            />
          </label>
        </div>
        <p className="muted small">
          Over the cap, points outside the selected cells are removed, least recently shown first.
        </p>
        {writable && (
          <button onClick={() => void clearViewed()}>Clear viewed-only data</button>
        )}
        <p className="muted small attribution">Data: Garmin ActiveCaptain community. Map: OpenStreetMap, OpenSeaMap.</p>
      </aside>
    </div>
  )
}

/** Requests per second offered in the web app: 1 s, 0.5 s and 0.25 s apart. */
const RATE_CHOICES = [1, 2, 4]

/** The offered rates, plus a saved rate that is not one of them (set through the API). */
function rateOptions(current: number): number[] {
  return RATE_CHOICES.includes(current) ? RATE_CHOICES : [...RATE_CHOICES, current].sort((a, b) => a - b)
}

function formatInterval(ratePerSecond: number): string {
  const s = 1 / ratePerSecond
  return `${Number(s.toFixed(2))} s${ratePerSecond === 2 ? ' (default)' : ''}`
}
