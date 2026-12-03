// Fields: per template, which ActiveCaptain fields its waypoints carry. The
// unit of curation is the single field; a section switch is only an
// all-on / all-off shortcut.

import { useEffect, useMemo, useRef, useState } from 'react'

import { api, patchSettings, type FieldInfo, type FieldsInfo, type PoiType, type Settings } from './api'

const CATEGORY_HINT: Record<string, string> = { depth: 'depth', length: 'length' }
const KIND_HINT: Record<string, string> = {
  ynn: 'Yes / No / Nearby',
  count: 'number',
  price: 'price',
  rating: '0–5',
  flag: 'yes when true',
  date: 'date',
  url: 'link',
  notes: 'text',
  text: 'text',
  label: 'text'
}

interface Props {
  settings: Settings
  writable: boolean
  onSettings: (s: Settings) => void
}

export function FieldsTab({ settings, writable, onSettings }: Props) {
  const [info, setInfo] = useState<FieldsInfo>()
  const [type, setType] = useState<PoiType>('Marina')
  const [enabled, setEnabled] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    api
      .fields()
      .then(setInfo)
      .catch((e: Error) => setError(e.message))
  }, [])

  const typeInfo = info?.types.find((t) => t.type === type)

  // The type's current set: saved choice, else the defaults.
  useEffect(() => {
    if (!typeInfo) return
    setEnabled(new Set(settings.fields[type] ?? typeInfo.defaults))
    // Only when the type (or the loaded info) changes, not on every save.
  }, [type, info])

  const fields = useMemo(() => (info ? info.fields.filter((f) => f.types.includes(type)) : []), [info, type])
  const sections = useMemo(() => {
    const out: { id: string; title: string; fields: FieldInfo[] }[] = []
    if (!info) return out
    for (const [id, title] of Object.entries(info.sections)) {
      const fs = fields.filter((f) => f.section === id)
      if (fs.length) out.push({ id, title, fields: fs })
    }
    return out
  }, [info, fields])

  const pending = useRef<(() => Promise<void>) | undefined>(undefined)
  // Saves run one after another, so two never interleave their read-modify-write.
  const chain = useRef<Promise<void>>(Promise.resolve())

  // Saves now whatever is waiting (before the template changes, so a quick
  // switch never loses the previous template's change).
  const flush = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = undefined
    const run = pending.current
    pending.current = undefined
    if (run) chain.current = chain.current.then(run)
    return chain.current
  }

  const persist = (next: Set<string>) => {
    setEnabled(next)
    const forType = type
    const keys = fields.filter((f) => next.has(f.key)).map((f) => f.key)
    pending.current = async () => {
      try {
        const s = await patchSettings((cur) => ({ ...cur, fields: { ...cur.fields, [forType]: keys } }))
        onSettings(s)
        setMessage('Saved. Reload Freeboard to see the new set of fields.')
        setError(undefined)
      } catch (e) {
        setError((e as Error).message)
      }
    }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void flush(), 500)
  }

  const chooseType = async (t: PoiType) => {
    // Wait for the save, so the new template's view starts from saved settings.
    await flush()
    setType(t)
  }

  const confirmOff = (titles: string[]) =>
    confirm(
      `Switch off ${titles.length === 1 ? `"${titles[0]}"` : `${titles.length} fields`}?\n\nSaved show rules on ${
        titles.length === 1 ? 'this field' : 'these fields'
      } will stop matching.`
    )

  const toggleField = (f: FieldInfo, on: boolean) => {
    if (!on && !confirmOff([f.title])) return
    const next = new Set(enabled)
    if (on) next.add(f.key)
    else next.delete(f.key)
    persist(next)
  }

  const toggleSection = (fs: FieldInfo[], on: boolean) => {
    const turningOff = fs.filter((f) => enabled.has(f.key))
    if (!on && turningOff.length && !confirmOff(turningOff.map((f) => f.title))) return
    const next = new Set(enabled)
    for (const f of fs) {
      if (on) next.add(f.key)
      else next.delete(f.key)
    }
    persist(next)
  }

  const reset = async () => {
    if (!typeInfo) return
    if (!confirm(`Reset ${typeInfo.label} to the default fields?`)) return
    try {
      const s = await patchSettings((cur) => {
        const f = { ...cur.fields }
        delete f[type]
        return { ...cur, fields: f }
      })
      onSettings(s)
      setEnabled(new Set(typeInfo.defaults))
      setMessage('Reset to defaults. Reload Freeboard to see the new set of fields.')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!info) return <div className="fields">{error ? <div className="error">{error}</div> : 'Loading…'}</div>

  const summary = (typeInfo?.summary ?? []).filter((k) => enabled.has(k))
  const titleOf = (k: string) => info.fields.find((f) => f.key === k)?.title ?? k
  const customised = settings.fields[type] !== undefined

  return (
    <div className="fields">
      <div className="fields-head">
        <label>
          Template{' '}
          <select value={type} onChange={(e) => void chooseType(e.target.value as PoiType)}>
            {info.types.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
                {settings.fields[t.type] ? ' (customised)' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small">
          {typeInfo?.templateId} · {enabled.size} of {fields.length} fields on
        </span>
        {writable && customised && (
          <button className="small" onClick={() => void reset()}>
            Reset to defaults
          </button>
        )}
      </div>
      <p className="muted small">
        Tick the fields this template's waypoints carry. Every field is stored either way, so changing this never
        fetches anything again. Each section's switch turns all of its fields on or off.
      </p>
      {message && <div className="notice small">{message}</div>}
      {error && <div className="error small">{error}</div>}
      <div className="summary small">
        <b>Shown in compact views:</b>{' '}
        {summary.length ? summary.map(titleOf).join(' · ') : <span className="muted">nothing (name only)</span>}
      </div>

      {sections.map((sec) => {
        const on = sec.fields.filter((f) => enabled.has(f.key)).length
        const all = on === sec.fields.length
        const open = !collapsed.has(sec.id)
        return (
          <section key={sec.id} className="field-section">
            <div className="section-head">
              <button
                className="chevron"
                aria-expanded={open}
                aria-label={open ? `Collapse ${sec.title}` : `Expand ${sec.title}`}
                onClick={() => {
                  const n = new Set(collapsed)
                  if (open) n.add(sec.id)
                  else n.delete(sec.id)
                  setCollapsed(n)
                }}
              >
                {open ? '▾' : '▸'}
              </button>
              <h3>{sec.title}</h3>
              <span className="muted small">
                {on} of {sec.fields.length}
              </span>
              <label className={`switch${on > 0 && !all ? ' mixed' : ''}`} title="All on / all off">
                <input
                  type="checkbox"
                  aria-label={`All ${sec.title} fields`}
                  checked={all}
                  disabled={!writable}
                  onChange={() => toggleSection(sec.fields, !all)}
                />
                <span />
              </label>
            </div>
            {open && (
              <ul className="field-list">
                {sec.fields.map((f) => (
                  <li key={f.key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={enabled.has(f.key)}
                        disabled={!writable}
                        onChange={(e) => toggleField(f, e.target.checked)}
                      />
                      <span className="field-title">{f.title}</span>
                      <span className="muted small">
                        {f.category ? CATEGORY_HINT[f.category] : KIND_HINT[f.kind] ?? ''}
                        {typeInfo?.defaults.includes(f.key) ? ' · default' : ''}
                      </span>
                    </label>
                    <code className="muted small">{f.key}</code>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
