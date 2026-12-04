// The plotter-extension panel: status, server-wide serve switches, and a way
// into the web app.

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ExtensionClient } from 'signalk-plotterext-bus/extension'

import { api, canWrite, oldPluginActive, formatBytes, formatCount, patchSettings, POI_TYPES, TYPE_LABELS, type PoiType, type Settings, type Status } from './api'
import { connectHost, followHostLook } from './host'
import './theme.css'
import './panel.css'

const POLL_MS = 3000
const WEBAPP_URL = '/signalk-activecaptain-structured/'

function Panel() {
  const [status, setStatus] = useState<Status>()
  const [settings, setSettings] = useState<Settings>()
  const [writable, setWritable] = useState(false)
  const [oldPlugin, setOldPlugin] = useState(false)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const client = useRef<ExtensionClient>(undefined)
  const visible = useRef(true)

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.status())
      setError(undefined)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      setWritable(await canWrite())
      setOldPlugin(await oldPluginActive())
      try {
        setSettings((await api.settings()).settings)
      } catch (e) {
        setError((e as Error).message)
      }
      await refresh()
      const c = await connectHost()
      if (!c) return
      client.current = c
      await followHostLook(c)
      if (c.hasCapability('panels.state')) {
        const self = c.context.id
        await c.subscribe(['panel.state'], (_n, s) => {
          const st = s as { panel: string; visible: boolean }
          if (st.panel === self) visible.current = st.visible
        })
      }
    })()
    const t = setInterval(() => {
      if (visible.current && document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    return () => clearInterval(t)
  }, [refresh])

  const toggle = async (t: PoiType, on: boolean) => {
    if (!settings) return
    setSaving(true)
    try {
      const next = await patchSettings((s) => ({
        ...s,
        servedTypes: on ? POI_TYPES.filter((x) => x === t || s.servedTypes.includes(x)) : s.servedTypes.filter((x) => x !== t)
      }))
      setSettings(next)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const openWebApp = async () => {
    const c = client.current
    if (c?.hasCapability('windows')) {
      try {
        await c.windows.open({
          panel: 'actcapt-webapp',
          title: 'ActiveCaptain areas and fields',
          geometry: { anchor: 'center', width: '80%', height: '80%' },
          restoreKey: 'webapp'
        })
        return
      } catch {
        // fall through to a tab
      }
    }
    window.open(WEBAPP_URL, '_blank', 'noopener')
  }

  return (
    <div className="panel">
      {oldPlugin && (
        <div className="banner">
          <b>signalk-activecaptain-resources is also enabled.</b> Every point shows twice: disable or remove it in
          the server's Plugin Config.
        </div>
      )}
      <div className="status-line">
        <span className={`dot ${status?.online === false ? 'off' : 'on'}`} />
        {status ? (
          status.online ? (
            <span>
              Online · {status.ratePerSecond}/s · {status.queue.total ? `queue ${formatCount(status.queue.total)}` : 'idle'}
            </span>
          ) : (
            <span>Offline, serving stored points</span>
          )
        ) : (
          <span className="muted">Loading…</span>
        )}
      </div>
      {status && (
        <div className="muted small">
          {formatCount(status.complete)} points stored · {formatBytes(status.storeBytes)}
          {status.queue.total > 0 && <> · {status.activity}</>}
        </div>
      )}
      {error && <div className="error small">{error}</div>}

      <h3>Show on the chart</h3>
      <div className="muted small">
        For every device on this server. {writable ? '' : 'Read/write access is needed to change these.'}
      </div>
      <ul className="types">
        {POI_TYPES.map((t) => (
          <li key={t}>
            <span className="type-name">{TYPE_LABELS[t]}</span>
            <span className="muted small count">{status ? formatCount(status.byType[t] ?? 0) : ''}</span>
            <label className="switch">
              <input
                type="checkbox"
                aria-label={TYPE_LABELS[t]}
                checked={settings?.servedTypes.includes(t) ?? false}
                disabled={!writable || !settings || saving}
                onChange={(e) => void toggle(t, e.target.checked)}
              />
              <span />
            </label>
          </li>
        ))}
      </ul>
      <div className="muted small">Switches apply straight away.</div>

      <button className="primary wide" title="Pre-fetch areas and fields" onClick={() => void openWebApp()}>
        Configuration…
      </button>
      <div className="muted small attribution">Data: Garmin ActiveCaptain community.</div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel />
  </StrictMode>
)
