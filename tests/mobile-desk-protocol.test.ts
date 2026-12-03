import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskManager, DeskRelay } from 'ts-remote-desk'
import { DEFAULT_RELAY, MobileDeskClient } from '../resources/native/mobile/desk-client'

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await Bun.sleep(25)
  }
  throw new Error('Timed out waiting for condition')
}

describe('MobileDeskClient <-> DeskManager E2E protocol', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length) {
      try { cleanups.pop()?.() }
      catch {}
    }
  })

  it('defaults to the live cloud relay URL', () => {
    expect(DEFAULT_RELAY).toBe('wss://relay.desk.localtunnel.dev/desk/ws')
  })

  it('connects from mobile to Mac host via unattended PIN and routes controls cleanly', async () => {
    const relay = new DeskRelay({ host: '127.0.0.1', port: 0 })
    relay.start()
    cleanups.push(() => relay.stop())

    const relayUrl = `ws://127.0.0.1:${relay.port}/desk/ws`
    const dir = mkdtempSync(join(tmpdir(), 'remote-desk-mobile-e2e-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const host = new DeskManager({ dataDir: dir, defaultRelayUrl: relayUrl })
    cleanups.push(() => host.shutdown())
    host.updateConfig({ alias: 'Chris MacBook Pro', relayUrl })
    host.setUnattendedPin('4829')

    const started = await host.startHosting()
    expect(started.success).toBe(true)
    expect(relay.onlineHosts.length).toBe(1)

    const mobile = new MobileDeskClient()
    cleanups.push(() => mobile.disconnect())

    mobile.connect({
      targetDeskId: started.desk.deskId,
      relayUrl,
      pin: '4829',
    })

    await waitFor(() => mobile.snapshot().state === 'connected')

    const snap = mobile.snapshot()
    expect(snap.remoteName).toBe('Chris MacBook Pro')
    expect(snap.sessionId).toBeTruthy()
    expect(snap.viewOnly).toBe(false)
    expect(relay.activeSessionCount).toBe(1)

    // Exercise control commands over the live WebSocket session
    mobile.moveCursor(1, -1)
    mobile.click('left', false)
    mobile.scroll(40)
    mobile.sendKey(' ', { meta: true }, '⌘ Space')
    mobile.setQuality('high')
    await waitFor(() => host.snapshot().quality === 'high')

    mobile.disconnect()
    await waitFor(() => relay.activeSessionCount === 0)
  })

  it('prompts host for approval when no PIN is supplied and respects accept/decline', async () => {
    const relay = new DeskRelay({ host: '127.0.0.1', port: 0 })
    relay.start()
    cleanups.push(() => relay.stop())

    const relayUrl = `ws://127.0.0.1:${relay.port}/desk/ws`
    const dir = mkdtempSync(join(tmpdir(), 'remote-desk-mobile-prompt-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const host = new DeskManager({ dataDir: dir, defaultRelayUrl: relayUrl })
    cleanups.push(() => host.shutdown())
    host.updateConfig({ alias: 'Office Mac', relayUrl, accessMode: 'prompt' })
    const started = await host.startHosting()
    expect(started.success).toBe(true)

    const mobile = new MobileDeskClient()
    cleanups.push(() => mobile.disconnect())

    mobile.connect({ targetDeskId: started.desk.deskId, relayUrl })
    await waitFor(() => Boolean(host.snapshot().incomingRequest))

    const req = host.snapshot().incomingRequest!
    expect(req.peerName).toBe('Remote Desk Mobile')

    host.respondToIncoming({ requestId: req.requestId, accept: true, viewOnly: true })
    await waitFor(() => mobile.snapshot().state === 'view-only')
    expect(mobile.snapshot().viewOnly).toBe(true)
  })
})
