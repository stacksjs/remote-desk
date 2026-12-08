import { afterEach, describe, expect, it } from 'bun:test'
import {
  checkDesktopRequest,
  isDesktopControlEnabled,
  isValidDeskQuality,
  isValidRelayUrl,
  sanitizeFilename,
  validateBase64FilePayload,
  validateDeskConfigPatch,
  validateDeskInputEvent,
} from '../app/Support/desk-security'
import {
  consumePendingDeepLink,
  parseDesktopDeepLink,
  setPendingDeepLink,
} from '../app/Support/desk-service'
import { HardenedDeskRelay } from '../app/Support/hardened-relay'

async function openSocket(url: string): Promise<{ ws: WebSocket, messages: Array<Record<string, unknown>> }> {
  const messages: Array<Record<string, unknown>> = []
  const ws = new WebSocket(url)
  ws.addEventListener('message', (event) => {
    try {
      messages.push(JSON.parse(String(event.data)))
    }
    catch {}
  })
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true })
    ws.addEventListener('error', () => reject(new Error('WebSocket failed to open')), { once: true })
  })
  return { ws, messages }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate())
      return
    await Bun.sleep(20)
  }
  throw new Error('Timed out waiting for condition')
}

describe('desk-security', () => {
  it('disables desktop control routes on public production web servers', () => {
    expect(isDesktopControlEnabled({ APP_ENV: 'production', NODE_ENV: 'production' })).toBe(false)
    expect(isDesktopControlEnabled({ APP_ENV: 'production', STACKS_DESKTOP_DATA_DIR: '/tmp/app' })).toBe(true)
    expect(isDesktopControlEnabled({ APP_ENV: 'production', STACKS_DESKTOP_AGENT_MANIFEST: '/tmp/m.json' })).toBe(true)
    expect(isDesktopControlEnabled({ APP_ENV: 'development' })).toBe(true)
  })

  it('blocks production web, DNS rebinding, cross-origin, text/plain CSRF, and bad CSRF token requests', () => {
    const prodReq = new Request('https://desk.localtunnel.dev/api/desk/status', {
      method: 'POST',
      headers: { 'host': 'desk.localtunnel.dev', 'content-type': 'application/json' },
    })
    expect(checkDesktopRequest(prodReq, { APP_ENV: 'production' })).toEqual({
      allowed: false,
      status: 404,
      error: 'Not found',
    })

    const rebindReq = new Request('http://evil.example/api/desk/pin', {
      method: 'POST',
      headers: { 'host': 'evil.example', 'content-type': 'application/json' },
    })
    expect(checkDesktopRequest(rebindReq, { APP_ENV: 'development' }).status).toBe(403)

    const crossSiteReq = new Request('http://127.0.0.1:3000/api/desk/pin', {
      method: 'POST',
      headers: {
        'host': '127.0.0.1:3000',
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      },
    })
    expect(checkDesktopRequest(crossSiteReq, { APP_ENV: 'development' }).status).toBe(403)

    const crossOriginReq = new Request('http://127.0.0.1:3000/api/desk/pin', {
      method: 'POST',
      headers: {
        'host': '127.0.0.1:3000',
        'origin': 'https://attacker.example',
        'content-type': 'application/json',
      },
    })
    expect(checkDesktopRequest(crossOriginReq, { APP_ENV: 'development' }).status).toBe(403)

    const simpleCsrfReq = new Request('http://127.0.0.1:3000/api/desk/pin', {
      method: 'POST',
      headers: {
        'host': '127.0.0.1:3000',
        'content-type': 'text/plain',
      },
      body: JSON.stringify({ pin: '9999' }),
    })
    expect(checkDesktopRequest(simpleCsrfReq, { APP_ENV: 'development' }).status).toBe(415)

    const badCsrfCookieReq = new Request('http://127.0.0.1:3000/api/desk/pin', {
      method: 'POST',
      headers: {
        'host': '127.0.0.1:3000',
        'content-type': 'application/json',
        'cookie': 'X-CSRF-Token=expected-secret',
        'x-csrf-token': 'wrong',
      },
    })
    expect(checkDesktopRequest(badCsrfCookieReq, { APP_ENV: 'development' }).status).toBe(403)

    const validReq = new Request('http://127.0.0.1:3000/api/desk/pin', {
      method: 'POST',
      headers: {
        'host': '127.0.0.1:3000',
        'origin': 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'cookie': 'X-CSRF-Token=expected-secret',
        'x-csrf-token': 'expected-secret',
      },
    })
    expect(checkDesktopRequest(validReq, { APP_ENV: 'development' })).toEqual({ allowed: true })
  })

  it('validates relay URLs, qualities, config patches, filenames, and input events', () => {
    expect(isValidRelayUrl('wss://relay.desk.localtunnel.dev/desk/ws')).toBe(true)
    expect(isValidRelayUrl('ws://127.0.0.1:4443/desk/ws')).toBe(true)
    expect(isValidRelayUrl('https://evil.example')).toBe(false)
    expect(isValidRelayUrl('javascript:alert(1)')).toBe(false)

    expect(isValidDeskQuality('lossless')).toBe(true)
    expect(isValidDeskQuality('ultra')).toBe(false)

    expect(validateDeskConfigPatch({ relayUrl: 'http://bad.example' }).ok).toBe(false)
    expect(validateDeskConfigPatch({ quality: 'invalid' }).ok).toBe(false)
    expect(validateDeskConfigPatch({ alias: 'Studio Mac', quality: 'high' })).toEqual({
      ok: true,
      patch: { alias: 'Studio Mac', quality: 'high' },
    })

    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd')
    expect(sanitizeFilename('..\\..\\secret.txt')).toBe('secret.txt')
    expect(sanitizeFilename('...')).toBeNull()

    expect(validateBase64FilePayload('test.txt', 'aGVsbG8=').ok).toBe(true)
    expect(validateBase64FilePayload('test.txt', 'not base64!!!').ok).toBe(false)

    // Rejects broken legacy underscore event kinds and array modifiers
    expect(validateDeskInputEvent({ kind: 'mouse_move', x: 0.5, y: 0.5 })).toBeNull()
    expect(validateDeskInputEvent({ kind: 'key_down', key: 'a', modifiers: ['meta'] })).toBeNull()

    // Accepts valid ts-remote-desk DeskInputEvent payloads
    expect(validateDeskInputEvent({ kind: 'mouse-move', x: 0.25, y: 0.75 })).toEqual({
      kind: 'mouse-move',
      x: 0.25,
      y: 0.75,
    })
    expect(validateDeskInputEvent({ kind: 'key', key: 'c', action: 'press', modifiers: { meta: true } })).toEqual({
      kind: 'key',
      key: 'c',
      code: undefined,
      action: 'press',
      modifiers: { shift: false, ctrl: false, alt: false, meta: true },
    })
  })
})

describe('HardenedDeskRelay', () => {
  const cleanups: Array<() => void> = []

  afterEach(() => {
    while (cleanups.length) {
      try { cleanups.pop()?.() }
      catch {}
    }
  })

  it('prevents host hijacking and blocks third-party session injection and wrong-direction messages', async () => {
    const relay = new HardenedDeskRelay({ host: '127.0.0.1', port: 0, maxConnectRequestsPerMinute: 10 })
    relay.start()
    cleanups.push(() => relay.stop())

    const url = `ws://127.0.0.1:${relay.port}/desk/ws`
    const host = await openSocket(url)
    const hijacker = await openSocket(url)
    const viewer = await openSocket(url)
    const intruder = await openSocket(url)
    cleanups.push(() => host.ws.close(), () => hijacker.ws.close(), () => viewer.ws.close(), () => intruder.ws.close())

    host.ws.send(JSON.stringify({ type: 'register-host', deskId: '482910374', name: 'Mac', os: 'macOS', accessMode: 'prompt' }))
    await waitFor(() => host.messages.some(m => m.type === 'host-registered'))

    // Hijacker tries to steal the same Desk ID while host is live
    hijacker.ws.send(JSON.stringify({ type: 'register-host', deskId: '482910374', name: 'Evil', os: 'Linux', accessMode: 'prompt' }))
    await waitFor(() => hijacker.messages.some(m => m.type === 'error'))
    expect(relay.onlineHosts[0]?.name).toBe('Mac')

    // Viewer initiates a session
    viewer.ws.send(JSON.stringify({
      type: 'connect-request',
      requestId: 'sess-1',
      targetDeskId: '482910374',
      peerId: '111222333',
      peerName: 'iPhone',
      peerOs: 'iOS',
      requestedPermissions: { control: true, clipboard: true, fileTransfer: true, audio: false },
    }))
    await waitFor(() => host.messages.some(m => m.type === 'incoming-request'))

    // Intruder tries to forge connect-response
    intruder.ws.send(JSON.stringify({ type: 'connect-response', requestId: 'sess-1', accepted: true }))
    await waitFor(() => intruder.messages.some(m => m.type === 'error'))
    expect(relay.activeSessionCount).toBe(0)

    // Real host accepts
    host.ws.send(JSON.stringify({
      type: 'connect-response',
      requestId: 'sess-1',
      accepted: true,
      grantedPermissions: { control: true, clipboard: true, fileTransfer: true, audio: false },
    }))
    await waitFor(() => viewer.messages.some(m => m.type === 'connect-response' && m.accepted === true))
    expect(relay.activeSessionCount).toBe(1)

    // Intruder tries to inject input & disconnect the session — both must be ignored
    intruder.ws.send(JSON.stringify({ type: 'input', sessionId: 'sess-1', event: { kind: 'text', text: 'pwned' } }))
    intruder.ws.send(JSON.stringify({ type: 'disconnect', sessionId: 'sess-1' }))
    // Viewer tries to spoof a frame to host — must be ignored
    viewer.ws.send(JSON.stringify({ type: 'frame', sessionId: 'sess-1', seq: 1, timestamp: Date.now(), width: 10, height: 10, mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==' }))
    await Bun.sleep(60)

    expect(host.messages.some(m => m.type === 'input')).toBe(false)
    expect(host.messages.some(m => m.type === 'frame')).toBe(false)
    expect(host.messages.some(m => m.type === 'disconnect')).toBe(false)
    expect(relay.activeSessionCount).toBe(1)

    // Real viewer input is forwarded cleanly
    viewer.ws.send(JSON.stringify({ type: 'input', sessionId: 'sess-1', event: { kind: 'mouse-move', x: 0.5, y: 0.5 } }))
    await waitFor(() => host.messages.some(m => m.type === 'input'))
  })

  it('expires unanswered pending requests and rate-limits connect-request bursts', async () => {
    const relay = new HardenedDeskRelay({
      host: '127.0.0.1',
      port: 0,
      pendingTtlMs: 120,
      maxConnectRequestsPerMinute: 2,
    })
    relay.start()
    cleanups.push(() => relay.stop())

    const url = `ws://127.0.0.1:${relay.port}/desk/ws`
    const host = await openSocket(url)
    const viewer = await openSocket(url)
    cleanups.push(() => host.ws.close(), () => viewer.ws.close())

    host.ws.send(JSON.stringify({ type: 'register-host', deskId: '987654321', name: 'Mac', os: 'macOS', accessMode: 'prompt' }))
    await waitFor(() => host.messages.some(m => m.type === 'host-registered'))

    for (let i = 1; i <= 3; i++) {
      viewer.ws.send(JSON.stringify({
        type: 'connect-request',
        requestId: `req-${i}`,
        targetDeskId: '987654321',
        peerId: '111222333',
        peerName: 'Scanner',
        peerOs: 'iOS',
        requestedPermissions: { control: true, clipboard: true, fileTransfer: true, audio: false },
      }))
    }

    // 3rd request hits per-IP rate limit immediately
    await waitFor(() => viewer.messages.some(m => m.requestId === 'req-3' && m.accepted === false))
    // Pending requests 1 & 2 expire cleanly after pendingTtlMs
    await waitFor(() => relay.pendingRequestCount === 0, 2500)
  })

  it('parses and consumes remotedesk:// and https:// deep-link invitations safely', () => {
    const parsed1 = parseDesktopDeepLink('remotedesk://connect/482910374?relay=wss%3A%2F%2Frelay.desk.localtunnel.dev%2Fdesk%2Fws&pin=1234')
    expect(parsed1?.id).toBe('482910374')
    expect(parsed1?.relay).toBe('wss://relay.desk.localtunnel.dev/desk/ws')
    expect(parsed1?.pin).toBe('1234')

    const parsed2 = parseDesktopDeepLink('https://remotedesk.app/pair?id=482%20910%20374&relay=javascript:alert(1)')
    expect(parsed2?.id).toBe('482910374')
    expect(parsed2?.relay).toBeUndefined()

    expect(parseDesktopDeepLink('javascript:alert(1)')).toBeNull()
    expect(parseDesktopDeepLink('remotedesk://connect/not-a-desk-id')).toBeNull()

    setPendingDeepLink('remotedesk://connect/482910374')
    expect(consumePendingDeepLink()?.id).toBe('482910374')
    expect(consumePendingDeepLink()).toBeNull()
  })
})
