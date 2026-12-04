// Fields to include: per template, which ActiveCaptain fields its waypoints
// carry. The unit of curation is the single field; a section switch is only an
// all-on / all-off shortcut. Changes are a draft per section until that
// section's Save.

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
  /** The template's saved set. */
  const [saved, setSaved] = useState<Set<string>>(new Set())
  /** What the checkboxes show: the saved set plus unsaved section edits. */
  const [draft, setDraft] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  // Saves run one after another, so two never interleave their read-modify-write.
  const chain = useRef<Promise<void>>(Promise.resolve())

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
    const s = new Set(settings.fields[type] ?? typeInfo.defaults)
    setSaved(s)
    setDraft(new Set(s))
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

  const defaults = useMemo(() => new Set(typeInfo?.defaults ?? []), [typeInfo])
  const changed = (fs: FieldInfo[]) => fs.filter((f) => draft.has(f.key) !== saved.has(f.key))
  const unsavedSections = sections.filter((sec) => changed(sec.fields).length > 0)

  /** Replace the draft's choice for these fields. */
  const editDraft = (fs: FieldInfo[], on: (f: FieldInfo) => boolean) => {
    const next = new Set(draft)
    for (const f of fs) {
      if (on(f)) next.add(f.key)
      else next.delete(f.key)
    }
    setDraft(next)
  }

  const saveSection = (fs: FieldInfo[]) => {
    const next = new Set(saved)
    for (const f of fs) {
      if (draft.has(f.key)) next.add(f.key)
      else next.delete(f.key)
    }
    const forType = type
    const keys = fields.filter((f) => next.has(f.key)).map((f) => f.key)
    // Back at the shipped defaults: drop the override, so later default
    // changes reach this template and it no longer reads "customised".
    const isDefault = keys.length === defaults.size && keys.every((k) => defaults.has(k))
    chain.current = chain.current.then(async () => {
      try {
        const s = await patchSettings((cur) => {
          const f = { ...cur.fields }
          if (isDefault) delete f[forType]
          else f[forType] = keys
          return { ...cur, fields: f }
        })
        onSettings(s)
        setSaved(next)
        setMessage('Saved. Reload Freeboard to see the new set of fields.')
        setError(undefined)
      } catch (e) {
        setError((e as Error).message)
      }
    })
  }

  const cancelSection = (fs: FieldInfo[]) => editDraft(fs, (f) => saved.has(f.key))
  const resetSection = (fs: FieldInfo[]) => editDraft(fs, (f) => defaults.has(f.key))

  const chooseType = async (t: PoiType) => {
    if (unsavedSections.length && !confirm(`Discard unsaved changes in ${unsavedSections.map((x) => x.title).join(', ')}?`)) {
      return
    }
    // Wait for any save in flight, so the new template starts from saved settings.
    await chain.current
    setMessage(undefined)
    setType(t)
  }

  if (!info) return <div className="fields">{error ? <div className="error">{error}</div> : 'Loading…'}</div>

  const summary = (typeInfo?.summary ?? []).filter((k) => draft.has(k))
  const titleOf = (k: string) => info.fields.find((f) => f.key === k)?.title ?? k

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
          {typeInfo?.templateId} · {saved.size} of {fields.length} fields on
        </span>
      </div>
      <p className="muted small">
        Tick the fields this template's waypoints carry, then press the section's Save. Every field is stored either
        way, so changing this never fetches anything again. Each section's switch turns all of its fields on or off.
      </p>
      {message && <div className="notice small">{message}</div>}
      {error && <div className="error small">{error}</div>}
      <div className="summary small">
        <b>Shown in compact views:</b>{' '}
        {summary.length ? summary.map(titleOf).join(' · ') : <span className="muted">nothing (name only)</span>}
      </div>

      {sections.map((sec) => {
        const on = sec.fields.filter((f) => draft.has(f.key)).length
        const all = on === sec.fields.length
        const open = !collapsed.has(sec.id)
        const edits = changed(sec.fields)
        const dirty = edits.length > 0
        const switchedOff = edits.filter((f) => !draft.has(f.key)).length
        const atDefaults = sec.fields.every((f) => draft.has(f.key) === defaults.has(f.key))
        return (
          <section key={sec.id} className={`field-section${dirty ? ' dirty' : ''}`}>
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
              <h3>
                {sec.title}
                {dirty && <span className="unsaved"> · unsaved</span>}
              </h3>
              <span className="muted small">
                {on} of {sec.fields.length}
              </span>
              <label className={`switch${on > 0 && !all ? ' mixed' : ''}`} title="All on / all off">
                <input
                  type="checkbox"
                  aria-label={`All ${sec.title} fields`}
                  checked={all}
                  disabled={!writable}
                  onChange={() => editDraft(sec.fields, () => !all)}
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
                        checked={draft.has(f.key)}
                        disabled={!writable}
                        onChange={(e) => editDraft([f], () => e.target.checked)}
                      />
                      <span className="field-title">{f.title}</span>
                      <span className="muted small">
                        {f.category ? CATEGORY_HINT[f.category] : KIND_HINT[f.kind] ?? ''}
                        {defaults.has(f.key) ? ' · default' : ''}
                      </span>
                    </label>
                    <code className="muted small">{f.key}</code>
                  </li>
                ))}
              </ul>
            )}
            {writable && (open || dirty) && (
              <div className="section-actions">
                {dirty && switchedOff > 0 && (
                  <span className="muted small">
                    Saved show rules on {switchedOff === 1 ? 'the field' : 'the fields'} you switch off will stop
                    matching.
                  </span>
                )}
                <span className="spacer" />
                <button className="small" disabled={atDefaults} onClick={() => resetSection(sec.fields)}>
                  Reset to defaults
                </button>
                <button className="small" disabled={!dirty} onClick={() => cancelSection(sec.fields)}>
                  Cancel
                </button>
                <button className="small primary" disabled={!dirty} onClick={() => saveSection(sec.fields)}>
                  Save
                </button>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
