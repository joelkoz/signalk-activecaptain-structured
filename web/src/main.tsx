// The web app: pre-fetch grid and per-template field curation.

import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { api, canWrite, oldPluginActive, type Limits, type Settings, type Status } from './api'
import { connectHost, followHostLook } from './host'
import { PrefetchTab } from './PrefetchTab'
import { FieldsTab } from './FieldsTab'
import './theme.css'
import './app.css'

type Tab = 'prefetch' | 'fields'

function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === '#fields' ? 'fields' : 'prefetch'))
  const [settings, setSettings] = useState<Settings>()
  const [limits, setLimits] = useState<Limits>()
  const [status, setStatus] = useState<Status>()
  const [writable, setWritable] = useState(false)
  const [oldPlugin, setOldPlugin] = useState(false)
  const [error, setError] = useState<string>()

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.status())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      setWritable(await canWrite())
      setOldPlugin(await oldPluginActive())
      try {
        const s = await api.settings()
        setSettings(s.settings)
        setLimits(s.limits)
      } catch (e) {
        setError((e as Error).message)
      }
      await loadStatus()
      const host = await connectHost()
      if (host) await followHostLook(host)
    })()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadStatus()
    }, 3000)
    return () => clearInterval(t)
  }, [loadStatus])

  const choose = (t: Tab) => {
    setTab(t)
    history.replaceState(null, '', t === 'fields' ? '#fields' : '#')
  }

  return (
    <div className="app">
      <header>
        <h1>ActiveCaptain - Structured Waypoints</h1>
        <nav>
          <button className={tab === 'prefetch' ? 'tab active' : 'tab'} onClick={() => choose('prefetch')}>
            Pre-fetch areas
          </button>
          <button className={tab === 'fields' ? 'tab active' : 'tab'} onClick={() => choose('fields')}>
            Fields to include
          </button>
        </nav>
      </header>
      {oldPlugin && (
        <div className="banner">
          <b>signalk-activecaptain-resources is also enabled.</b> Every ActiveCaptain point appears twice on the
          chart. Disable or remove it in the server's Plugin Config.
        </div>
      )}
      {!writable && settings && (
        <div className="notice">You can look around, but changing these settings needs read/write access.</div>
      )}
      {error && <div className="error">{error}</div>}
      {settings && limits && tab === 'prefetch' && (
        <PrefetchTab settings={settings} limits={limits} status={status} writable={writable} onSettings={setSettings} />
      )}
      {/* Kept mounted while hidden, so unsaved section edits survive a tab switch. */}
      {settings && (
        <div hidden={tab !== 'fields'}>
          <FieldsTab settings={settings} writable={writable} onSettings={setSettings} />
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
