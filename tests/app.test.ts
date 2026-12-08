import { afterAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-desk-app-test-'))
process.env.REMOTE_DESK_DATA_DIR = tmpDir

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('Remote Desk Stacks app', () => {
  it('initializes DeskManager, auto-relay, and selfUpdater cleanly', async () => {
    const { ensureLocalRelayIfLoopback, getDeskManager, stopLocalRelay } = await import('../app/Support/desk-service')
    const { selfUpdater } = await import('../app/Support/self-update')

    const mgr = getDeskManager()
    const snap = mgr.snapshot()
    expect(snap.deskId).toMatch(/^\d{9}$/)
    expect(snap.formattedDeskId).toMatch(/^\d{3} \d{3} \d{3}$/)

    mgr.updateConfig({ relayUrl: 'ws://127.0.0.1:0/desk/ws' })
    const relay = ensureLocalRelayIfLoopback()
    expect(relay.running).toBe(true)
    expect(relay.port).toBeGreaterThan(0)
    expect(stopLocalRelay().running).toBe(false)

    const update = await selfUpdater.getStatus()
    expect(update.state).toBe('idle')
    expect(update.repository).toBe('stacksjs/remote-desk')
  })

  it('renders both main app and standalone Apple System Settings window with self-update row', async () => {
    const root = path.resolve(import.meta.dir, '..')
    const cfg = await loadStxConfig(root)

    const appHtml = await renderTemplate(path.join(root, 'resources/views/app.stx'), {
      injectCSS: true,
      processClientScripts: true,
      options: { ...cfg, componentsDir: path.join(root, 'resources/components') },
    })
    expect(appHtml).toContain('Near')
    expect(appHtml).toContain('Saved Macs')
    expect(appHtml).toContain('Relay &amp; Privacy')
    expect(appHtml).toContain('Privacy Shield')
    expect(appHtml).toContain('Start Instant Pairing Room')
    expect(appHtml).toContain('i-f7-desktopcomputer')

    // Ensure the merged STX page-setup script parses cleanly with zero duplicate bindings
    const setupMatch = appHtml.match(/<script data-stx-scoped data-stx-page-setup>([\s\S]*?)<\/script>/)
    expect(setupMatch).toBeTruthy()
    expect(() => new Function(setupMatch![1]!)).not.toThrow()

    const settingsHtml = await renderTemplate(path.join(root, 'resources/views/settings.stx'), {
      injectCSS: true,
      processClientScripts: true,
      options: { ...cfg, componentsDir: path.join(root, 'resources/components') },
    })
    expect(settingsHtml).toContain('data-stx-settings')
    expect(settingsHtml).toContain('Software Update')
    expect(settingsHtml).toContain('Check Now')
    expect(settingsHtml).toContain('mac-switch')
    expect(settingsHtml).toContain('System Notifications')
    expect(settingsHtml).toContain('Drag-to-Approve Helper')
    expect(settingsHtml).toContain('Privacy Shield')
    expect(settingsHtml).toContain('Launch Near at login')

    const permissionsHtml = await renderTemplate(path.join(root, 'resources/views/permissions.stx'), {
      injectCSS: true,
      processClientScripts: true,
      options: { ...cfg, componentsDir: path.join(root, 'resources/components') },
    })
    expect(permissionsHtml).toContain('/api/desk/app-icon')
    expect(permissionsHtml).toContain('Drag Near into System Settings')
    expect(permissionsHtml).toContain('Relaunch Near')
    expect(permissionsHtml).toContain('System Notifications')
    expect(permissionsHtml).toContain('Screen Recording')
    expect(permissionsHtml).toContain('Accessibility')
    expect(permissionsHtml).toContain('Reveal in Finder')

    const permSetupMatch = permissionsHtml.match(/<script data-stx-scoped data-stx-page-setup>([\s\S]*?)<\/script>/)
    expect(permSetupMatch).toBeTruthy()
    expect(() => new Function(permSetupMatch![1]!)).not.toThrow()

    const { readAppIconAsset, resolveAppBundleInfo } = await import('../app/Support/desk-service')
    const bundleInfo = resolveAppBundleInfo()
    expect(bundleInfo.bundleId).toBe('com.stacksjs.remote-desk')
    expect(['Near', 'Remote Desk']).toContain(bundleInfo.appName)
    const icon = readAppIconAsset()
    expect(icon.contentType).toContain('image/')
    expect(typeof icon.body === 'string' ? icon.body.length : icon.body.byteLength).toBeGreaterThan(100)
  })
})
