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
  it('initializes DeskManager and local DeskRelay cleanly', async () => {
    const { getDeskManager, startLocalRelay, stopLocalRelay } = await import('../app/Support/desk-service')
    const mgr = getDeskManager()
    const snap = mgr.snapshot()
    expect(snap.deskId).toMatch(/^\d{9}$/)
    expect(snap.formattedDeskId).toMatch(/^\d{3} \d{3} \d{3}$/)

    const relay = startLocalRelay(0)
    expect(relay.running).toBe(true)
    expect(relay.port).toBeGreaterThan(0)

    const stopped = stopLocalRelay()
    expect(stopped.running).toBe(false)
  })

  it('renders STX desktop app and landing page with @stacksjs/components', async () => {
    const root = path.resolve(import.meta.dir, '..')
    const cfg = await loadStxConfig(root)
    const appHtml = await renderTemplate(path.join(root, 'resources/views/app.stx'), {
      injectCSS: true,
      processClientScripts: true,
      options: { ...cfg, componentsDir: path.join(root, 'resources/components') },
    })
    expect(appHtml).toContain('Remote Desk')
    expect(appHtml).toContain('Address Book')
    expect(appHtml).toContain('Relay &amp; Access')
    expect(appHtml).toContain('i-f7-desktopcomputer')
    expect(appHtml).toContain('mac-switch')
  })
})
