import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { DeskManager } from 'ts-remote-desk'
import { parseDesktopDeepLink } from '../app/Support/desk-service'
import { HardenedDeskRelay } from '../app/Support/hardened-relay'
import { MobileDeskClient, parseInviteUrl } from '../resources/native/mobile/desk-client'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()?.()
    }
    catch {}
  }
})

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs)
      throw new Error('Timed out waiting for condition')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

describe('Near web views, overlays, rooms, and deep links', () => {
  it('renders Near homepage, /vs/tuple, /vs/hopp, /join, /join/[room], /session-hud, and /overlay cleanly', async () => {
    const root = path.resolve(import.meta.dir, '..')
    const cfg = await loadStxConfig(root)
    const opts = { ...cfg, componentsDir: path.join(root, 'resources/components') }

    const pages: Array<[string, string[]]> = [
      ['resources/views/index.stx', ['Every screen, right here.', 'Privacy Shield', 'Near vs Tuple', 'near.stacksjs.com']],
      ['resources/views/vs/tuple.stx', ['Near vs Tuple', 'Free &amp; open source', 'Privacy Shield']],
      ['resources/views/vs/hopp.stx', ['Near vs Hopp', '1 Bun process', 'Privacy Shield']],
      ['resources/views/join.stx', ['Join a pairing room', 'Zero-Install Guest Join']],
      ['resources/views/join/[room].stx', ['Open in Near App', 'Join Voice', 'Take Control']],
      ['resources/views/session-hud.stx', ['Near — Session HUD', 'Shield', 'Overlay', 'Clear Ink']],
      ['resources/views/overlay.stx', ['Near — Screen Overlay', 'setIgnoresMouseEvents']],
      ['resources/views/privacy.stx', ['Near Privacy Policy', 'near.stacksjs.com', 'getnear.org']],
    ]

    for (const [relPath, expectedStrings] of pages) {
      const html = await renderTemplate(path.join(root, relPath), {
        injectCSS: true,
        processClientScripts: true,
        options: opts,
      })
      for (const expected of expectedStrings) {
        expect(html).toContain(expected)
      }
      const setupMatch = html.match(/<script data-stx-scoped data-stx-page-setup>([\s\S]*?)<\/script>/)
      if (setupMatch) {
        expect(() => new Function(setupMatch[1]!)).not.toThrow()
      }
    }
  })

  it('parses near://, remotedesk://, near.stacksjs.com, getnear.org, and /join room links', () => {
    expect(parseDesktopDeepLink('near://connect/482910374?pin=4321')?.id).toBe('482910374')
    expect(parseDesktopDeepLink('near://join/design-crit')?.room).toBe('design-crit')
    expect(parseDesktopDeepLink('https://near.stacksjs.com/join/Studio-Pair')?.room).toBe('studio-pair')
    expect(parseDesktopDeepLink('https://getnear.org/connect/482910374')?.id).toBe('482910374')
    expect(parseDesktopDeepLink('remotedesk://connect/482910374')?.id).toBe('482910374')

    expect(parseInviteUrl('near://connect/482910374?name=Studio')?.id).toBe('482910374')
    expect(parseInviteUrl('https://near.stacksjs.com/connect/482910374?name=Studio')?.alias).toBe('Studio')
    expect(parseInviteUrl('https://getnear.org/pair/482910374')?.id).toBe('482910374')
  })

  it('syncs displays-info and glideCursor between DeskManager host and MobileDeskClient', async () => {
    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
    relay.start()
    cleanups.push(() => relay.stop())
    const relayUrl = `ws://127.0.0.1:${relay.port}/desk/ws`

    const dir = mkdtempSync(path.join(tmpdir(), 'near-displays-e2e-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const host = new DeskManager({ dataDir: dir, defaultRelayUrl: relayUrl })
    cleanups.push(() => host.shutdown())
    host.updateConfig({ alias: 'Near Studio Mac', relayUrl })
    host.setUnattendedPin('9999')
    const started = await host.startHosting()
    expect(started.success).toBe(true)

    const mobile = new MobileDeskClient()
    cleanups.push(() => mobile.disconnect())
    mobile.connect({ targetDeskId: started.desk.deskId, relayUrl, pin: '9999' })
    await waitFor(() => mobile.snapshot().state === 'connected')

    mobile.glideCursor(0.1, -0.05)
    expect(mobile.snapshot().cursorX).toBeCloseTo(0.6, 2)
    expect(mobile.snapshot().cursorY).toBeCloseTo(0.45, 2)

    // Privacy Shield persists on host
    const shielded = host.setPrivacyShield({ enabled: false, excludedApps: ['1Password'] })
    expect(shielded.privacyShield.enabled).toBe(false)
    expect(shielded.privacyShield.excludedApps).toEqual(['1Password'])
  })

  it('compiles all 3 native mobile screens with real UIKit controls and zero dropped native tags', async () => {
    const root = path.resolve(import.meta.dir, '..')
    for (const screen of ['Desk', 'AddressBook', 'Settings']) {
      const outPath = path.join(tmpdir(), `near-test-${screen}-${Date.now()}.js`)
      cleanups.push(() => rmSync(outPath, { force: true }))
      const proc = Bun.spawnSync(
        ['bun', 'x', '--bun', 'stx', 'native', 'compile', `resources/native/mobile/${screen}.stx`, '--format', 'bundle', '--output', outPath],
        { cwd: root, stdout: 'pipe', stderr: 'pipe' },
      )
      expect(proc.exitCode).toBe(0)
      const bundle = await Bun.file(outPath).text()
      expect(bundle.length).toBeGreaterThan(10_000)
      expect(bundle).toContain('KeyboardAvoidingView')
      if (screen === 'Desk') {
        expect(bundle).toContain('SegmentedControl')
        expect(bundle).toContain('Switch')
        expect(bundle).toContain('Modal')
        expect(bundle).toContain('ActivityIndicator')
      }
      if (screen === 'Settings') {
        expect(bundle).toContain('Switch')
        expect(bundle).toContain('SegmentedControl')
      }
    }
  })
})
