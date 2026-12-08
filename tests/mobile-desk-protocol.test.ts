import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskManager } from 'ts-remote-desk'
import { HardenedDeskRelay } from '../app/Support/hardened-relay'
import {
  DEFAULT_RELAY,
  isValidMobileRelayUrl,
  MobileDeskClient,
  parseInviteUrl,
} from '../resources/native/mobile/desk-client'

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

  it('defaults to the live cloud relay URL and validates relay URLs', () => {
    expect(DEFAULT_RELAY).toBe('wss://relay.desk.localtunnel.dev/desk/ws')
    expect(isValidMobileRelayUrl('wss://relay.near.stacksjs.com/desk/ws')).toBe(true)
    expect(isValidMobileRelayUrl('ws://127.0.0.1:4443/desk/ws')).toBe(true)
    expect(isValidMobileRelayUrl('https://evil.example')).toBe(false)
    expect(isValidMobileRelayUrl('')).toBe(false)
  })

  it('parses custom scheme invites and Universal/App Links with custom-relay detection', () => {
    const scheme = parseInviteUrl('remotedesk://connect/482910374?relay=wss%3A%2F%2Frelay.desk.localtunnel.dev%2Fdesk%2Fws&name=Studio%20Mac')
    expect(scheme).toEqual({
      id: '482910374',
      relayUrl: 'wss://relay.desk.localtunnel.dev/desk/ws',
      alias: 'Studio Mac',
      isCustomRelay: false,
    })

    const universal = parseInviteUrl('https://desk.localtunnel.dev/connect/482910374?relay=wss%3A%2F%2Fcustom.example%2Fws&name=Lab')
    expect(universal).toEqual({
      id: '482910374',
      relayUrl: 'wss://custom.example/ws',
      alias: 'Lab',
      isCustomRelay: true,
    })

    const pairLink = parseInviteUrl('https://desk.localtunnel.dev/pair?id=482%20910%20374&relay=javascript:alert(1)')
    expect(pairLink).toEqual({
      id: '482910374',
      relayUrl: undefined,
      alias: undefined,
      isCustomRelay: false,
    })

    expect(parseInviteUrl('https://evil.example/connect/482910374')).toBeNull()
  })

  it('connects from mobile to Mac host via unattended PIN and routes controls cleanly', async () => {
    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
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
    mobile.setQuality('lossless')
    await waitFor(() => host.snapshot().quality === 'lossless')

    mobile.disconnect()
    await waitFor(() => relay.activeSessionCount === 0)
  })

  it('prompts host for approval, respects view-only input gating, and handles decline cleanly', async () => {
    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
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
    expect(req.peerName).toBe('Near Mobile')

    host.respondToIncoming({ requestId: req.requestId, accept: true, viewOnly: true })
    await waitFor(() => mobile.snapshot().state === 'view-only')
    expect(mobile.snapshot().viewOnly).toBe(true)

    // In view-only mode, control actions must be ignored locally
    mobile.moveCursor(1, 1)
    expect(mobile.snapshot().cursorX).toBe(0.5)
    expect(mobile.snapshot().lastAction).toBe('')

    // Test decline closes cleanly and enters error state
    mobile.disconnect()
    await waitFor(() => relay.activeSessionCount === 0)

    mobile.connect({ targetDeskId: started.desk.deskId, relayUrl })
    await waitFor(() => Boolean(host.snapshot().incomingRequest))
    const req2 = host.snapshot().incomingRequest!
    host.respondToIncoming({ requestId: req2.requestId, accept: false })
    await waitFor(() => mobile.snapshot().state === 'error')
    expect(mobile.snapshot().error).toBeTruthy()
  })

  it('surfaces connection loss instead of silently resetting when the relay stops', async () => {
    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
    relay.start()
    cleanups.push(() => relay.stop())

    const relayUrl = `ws://127.0.0.1:${relay.port}/desk/ws`
    const dir = mkdtempSync(join(tmpdir(), 'remote-desk-mobile-drop-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const host = new DeskManager({ dataDir: dir, defaultRelayUrl: relayUrl })
    cleanups.push(() => host.shutdown())
    host.updateConfig({ alias: 'Drop Test Mac', relayUrl })
    host.setUnattendedPin('1234')
    const started = await host.startHosting()

    const mobile = new MobileDeskClient()
    cleanups.push(() => mobile.disconnect())
    mobile.connect({ targetDeskId: started.desk.deskId, relayUrl, pin: '1234' })
    await waitFor(() => mobile.snapshot().state === 'connected')

    relay.stop()
    await waitFor(() => mobile.snapshot().state === 'reconnecting' || mobile.snapshot().state === 'error')
    await waitFor(() => mobile.snapshot().state === 'error', 4000)
    expect(mobile.snapshot().error).toBeTruthy()
  })

  it('supports direct tapAt coordinates, display switching, and remotedesk.app Universal Links', async () => {
    const universal = parseInviteUrl('https://remotedesk.app/connect/482910374?name=MacBook')
    expect(universal?.id).toBe('482910374')
    expect(universal?.alias).toBe('MacBook')
    expect(universal?.isCustomRelay).toBe(false)

    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
    relay.start()
    cleanups.push(() => relay.stop())
    const relayUrl = `ws://127.0.0.1:${relay.port}/desk/ws`

    const dir = mkdtempSync(join(tmpdir(), 'rd-mobile-tap-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const host = new DeskManager({ dataDir: dir, defaultRelayUrl: relayUrl })
    cleanups.push(() => host.shutdown())
    host.updateConfig({ alias: 'Tap Mac', relayUrl })
    host.setUnattendedPin('5678')
    const started = await host.startHosting()

    const mobile = new MobileDeskClient()
    cleanups.push(() => mobile.disconnect())
    mobile.connect({ targetDeskId: started.desk.deskId, relayUrl, pin: '5678' })
    await waitFor(() => mobile.snapshot().state === 'connected')

    mobile.tapAt(0.25, 0.75)
    expect(mobile.snapshot().cursorX).toBe(0.25)
    expect(mobile.snapshot().cursorY).toBe(0.75)
    expect(mobile.snapshot().lastAction).toBe('Tap click')

    mobile.setDisplay(1)
    expect(mobile.snapshot().lastAction).toBe('Display 1')
  })
})
