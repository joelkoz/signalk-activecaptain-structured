// Optional plotter-extension host connection: follow the host's theme and
// night mode when this page runs inside a host iframe.

import { connectExtension, type ExtensionClient } from 'signalk-plotterext-bus/extension'

export async function connectHost(timeoutMs = 4000): Promise<ExtensionClient | undefined> {
  if (window.parent === window) return undefined
  try {
    return await Promise.race([
      connectExtension(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs))
    ])
  } catch {
    return undefined
  }
}

export async function followHostLook(client: ExtensionClient): Promise<void> {
  const root = document.documentElement
  const applyDisplay = (s: { panelOpacity: number | null; colorScheme: string }) => {
    root.style.colorScheme = s.colorScheme
    if (s.panelOpacity !== null) root.style.setProperty('--card-alpha', `${Math.round(s.panelOpacity * 100)}%`)
  }
  const applyNight = (s: { enabled: boolean }) => {
    root.classList.toggle('night', s.enabled)
  }
  try {
    if (client.hasCapability('display')) {
      await client.subscribe(['display.changed'], (_n, s) => applyDisplay(s as Parameters<typeof applyDisplay>[0]))
      applyDisplay(await client.display.get())
    }
    if (client.hasCapability('nightMode')) {
      await client.subscribe(['nightMode.changed'], (_n, s) => applyNight(s as { enabled: boolean }))
      applyNight(await client.nightMode.get())
    }
  } catch {
    // The host's look is a nicety; keep our own on failure.
  }
}
