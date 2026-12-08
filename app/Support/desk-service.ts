import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { DEFAULT_CLOUD_RELAY_URL, DeskManager, DeskRelay, isValidDeskId, normalizeDeskId } from 'ts-remote-desk'
import { isLoopbackHostname, isValidRelayUrl } from './desk-security'

function resolveDataDir(): string {
  const override = process.env.REMOTE_DESK_DATA_DIR || process.env.STACKS_DESKTOP_DATA_DIR
  if (override)
    return override
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library/Application Support/RemoteDesk')
  return path.join(os.homedir(), '.config/remote-desk')
}

export interface PendingDeepLink {
  id: string
  pin?: string
  relay?: string
  receivedAt: number
}

let managerInstance: DeskManager | null = null
let localRelayInstance: DeskRelay | null = null
let localRelayBindLan = false
let pendingDeepLink: PendingDeepLink | null = null
let shutdownRegistered = false

export function detectLanIp(): string | null {
  try {
    const interfaces = os.networkInterfaces()
    const preferredOrder = ['en0', 'en1', 'eth0', 'wlan0']
    const names = [
      ...preferredOrder.filter(name => name in interfaces),
      ...Object.keys(interfaces).filter(name => !preferredOrder.includes(name)),
    ]
    for (const name of names) {
      const addrs = interfaces[name] ?? []
      for (const addr of addrs) {
        if (addr.family !== 'IPv4' || addr.internal)
          continue
        if (addr.address.startsWith('169.254.'))
          continue
        return addr.address
      }
    }
  }
  catch {}
  return null
}

export function parseDesktopDeepLink(rawUrl: string): PendingDeepLink | null {
  const trimmed = rawUrl.trim()
  if (!trimmed)
    return null
  try {
    const parsed = new URL(trimmed)
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase()
    if (scheme !== 'remotedesk' && scheme !== 'https' && scheme !== 'http')
      return null

    const pathSegments = parsed.pathname.split('/').filter(Boolean)
    const hostSegment = scheme === 'remotedesk' ? parsed.hostname : ''
    let candidateId = parsed.searchParams.get('id') || parsed.searchParams.get('deskId') || ''
    if (!candidateId && pathSegments.length > 0) {
      const last = pathSegments[pathSegments.length - 1]
      if (last && isValidDeskId(last))
        candidateId = last
    }
    if (!candidateId && isValidDeskId(hostSegment))
      candidateId = hostSegment

    const id = normalizeDeskId(candidateId)
    if (!isValidDeskId(id))
      return null

    const rawRelay = (parsed.searchParams.get('relay') || parsed.searchParams.get('relayUrl') || '').trim()
    const relay = rawRelay && isValidRelayUrl(rawRelay) ? rawRelay : undefined
    const rawPin = (parsed.searchParams.get('pin') || '').trim()
    const pin = rawPin && rawPin.length <= 64 ? rawPin : undefined

    return { id, pin, relay, receivedAt: Date.now() }
  }
  catch {
    return null
  }
}

export function setPendingDeepLink(rawUrl?: string | null): PendingDeepLink | null {
  if (!rawUrl)
    return null
  const parsed = parseDesktopDeepLink(rawUrl)
  if (parsed)
    pendingDeepLink = parsed
  return parsed
}

export function consumePendingDeepLink(): PendingDeepLink | null {
  const current = pendingDeepLink
  pendingDeepLink = null
  return current
}

export function getDeskManager(): DeskManager {
  if (!managerInstance) {
    managerInstance = new DeskManager({
      dataDir: resolveDataDir(),
      defaultRelayUrl: process.env.REMOTE_DESK_RELAY_URL || DEFAULT_CLOUD_RELAY_URL,
    })
    // Migrate legacy broken relay URL if persisted from an earlier build
    const snap = managerInstance.snapshot()
    if (!snap.relayUrl || snap.relayUrl.includes('api.localtunnel.dev')) {
      managerInstance.updateConfig({ relayUrl: process.env.REMOTE_DESK_RELAY_URL || DEFAULT_CLOUD_RELAY_URL })
    }
    registerShutdown()
  }
  return managerInstance
}

export interface LocalRelayStatus {
  running: boolean
  port: number | null
  url: string | null
  bindLan: boolean
  lanUrl: string | null
  onlineHosts: number
  activeSessions: number
}

export function getLocalRelayStatus(): LocalRelayStatus {
  if (!localRelayInstance) {
    return {
      running: false,
      port: null,
      url: null,
      bindLan: false,
      lanUrl: null,
      onlineHosts: 0,
      activeSessions: 0,
    }
  }
  const port = localRelayInstance.port
  const lanIp = localRelayBindLan ? detectLanIp() : null
  return {
    running: true,
    port,
    url: `ws://127.0.0.1:${port}/desk/ws`,
    bindLan: localRelayBindLan,
    lanUrl: lanIp ? `ws://${lanIp}:${port}/desk/ws` : null,
    onlineHosts: localRelayInstance.onlineHosts.length,
    activeSessions: localRelayInstance.activeSessionCount,
  }
}

export function startLocalRelay(port = 4443, options: { bindLan?: boolean } = {}): LocalRelayStatus {
  const bindLan = options.bindLan === true
  const bindHost = bindLan ? '0.0.0.0' : '127.0.0.1'

  if (localRelayInstance) {
    if ((port === 0 || localRelayInstance.port === port) && localRelayBindLan === bindLan) {
      const status = getLocalRelayStatus()
      if (status.url)
        getDeskManager().updateConfig({ relayUrl: status.url })
      return status
    }
    // Caller requested a different explicit port or bind mode — restart cleanly.
    localRelayInstance.stop()
    localRelayInstance = null
  }

  let fellBackToEphemeral = false
  const relay = new DeskRelay({ host: bindHost, port })
  try {
    relay.start()
    localRelayInstance = relay
    localRelayBindLan = bindLan
  }
  catch {
    // If the preferred port is already occupied, bind an ephemeral port
    fellBackToEphemeral = true
    const fallback = new DeskRelay({ host: bindHost, port: 0 })
    fallback.start()
    localRelayInstance = fallback
    localRelayBindLan = bindLan
  }

  registerShutdown()
  const status = getLocalRelayStatus()
  // Only persist the relay URL when binding a deterministic port or when the
  // existing URL already targets loopback (avoid clobbering a cloud URL with a
  // random ephemeral port that will be dead after restart).
  if (status.url) {
    const currentUrl = getDeskManager().snapshot().relayUrl
    let currentIsLoopback = false
    try {
      currentIsLoopback = isLoopbackHostname(new URL(currentUrl).hostname)
    }
    catch {}
    if (!fellBackToEphemeral || currentIsLoopback)
      getDeskManager().updateConfig({ relayUrl: status.url })
  }
  return status
}

/**
 * When the configured relay points at loopback (`127.0.0.1`, `localhost`, `::1`)
 * and no embedded relay is running yet, spin it up automatically so one-click
 * "Share" works out of the box with zero manual server setup.
 */
export function ensureLocalRelayIfLoopback(): LocalRelayStatus {
  if (localRelayInstance)
    return getLocalRelayStatus()

  const snap = getDeskManager().snapshot()
  try {
    const parsed = new URL(snap.relayUrl)
    if (isLoopbackHostname(parsed.hostname)) {
      const requestedPort = parsed.port ? Number.parseInt(parsed.port, 10) : 4443
      return startLocalRelay(Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535 ? requestedPort : 4443)
    }
  }
  catch {
    // Non-loopback or invalid URL: let DeskManager report connection status directly
  }
  return getLocalRelayStatus()
}

export function stopLocalRelay(): LocalRelayStatus {
  if (localRelayInstance) {
    localRelayInstance.stop()
    localRelayInstance = null
    localRelayBindLan = false
  }
  return getLocalRelayStatus()
}

/**
 * Real-time Server-Sent Events stream for the desktop window backed directly
 * by `DeskManager.subscribe()`. Pushes snapshot transitions and live remote
 * screen frames immediately instead of polling every 250ms over HTTP.
 */
export function createDeskEventStream(request: Request): Response {
  const manager = getDeskManager()
  const encoder = new TextEncoder()
  let unsubscribe: (() => void) | null = null
  let keepalive: ReturnType<typeof setInterval> | null = null
  let closed = false

  const cleanup = () => {
    if (closed)
      return
    closed = true
    if (keepalive) {
      clearInterval(keepalive)
      keepalive = null
    }
    if (unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed)
          return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        }
        catch {
          cleanup()
        }
      }

      send('snapshot', {
        desk: manager.snapshot(),
        localRelay: getLocalRelayStatus(),
      })

      const latest = manager.getLatestFrame()
      if (latest) {
        send('frame', {
          frame: latest,
          session: manager.snapshot().session,
        })
      }

      unsubscribe = manager.subscribe((ev) => {
        if (ev.type === 'frame') {
          send('frame', {
            frame: ev.frame,
            session: ev.snapshot.session,
          })
        }
        else {
          send('snapshot', {
            desk: ev.snapshot,
            localRelay: getLocalRelayStatus(),
          })
        }
      })

      keepalive = setInterval(() => {
        if (closed)
          return
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'))
        }
        catch {
          cleanup()
        }
      }, 15_000)
      keepalive.unref?.()

      request.signal.addEventListener('abort', cleanup, { once: true })
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    },
  })
}

function registerShutdown(): void {
  if (shutdownRegistered)
    return
  shutdownRegistered = true
  const cleanup = () => {
    try {
      managerInstance?.shutdown()
      managerInstance = null
    }
    catch {}
    try {
      localRelayInstance?.stop()
      localRelayInstance = null
      localRelayBindLan = false
    }
    catch {}
  }

  // Clean up sockets on process exit without preempting the host server's own
  // graceful signal shutdown handlers.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => {
      cleanup()
      if (process.listenerCount(sig) <= 1)
        process.exit(0)
    })
  }
  process.on('beforeExit', cleanup)
  process.on('exit', cleanup)
}
