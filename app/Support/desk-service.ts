import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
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
  room?: string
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
    if (scheme !== 'near' && scheme !== 'remotedesk' && scheme !== 'https' && scheme !== 'http')
      return null

    const pathSegments = parsed.pathname.split('/').filter(Boolean)
    const hostSegment = (scheme === 'near' || scheme === 'remotedesk') ? parsed.hostname : ''
    const rawRelay = (parsed.searchParams.get('relay') || parsed.searchParams.get('relayUrl') || '').trim()
    const relay = rawRelay && isValidRelayUrl(rawRelay) ? rawRelay : undefined

    // Support near://join/<room> and https://near.stacksjs.com/join/<room> (or getnear.org/join/<room>)
    if (hostSegment === 'join' || pathSegments[0] === 'join') {
      const roomCandidate = hostSegment === 'join'
        ? (pathSegments[0] || parsed.searchParams.get('room') || '')
        : (pathSegments[1] || parsed.searchParams.get('room') || '')
      const cleanRoom = roomCandidate.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
      if (cleanRoom.length >= 2 && cleanRoom.length <= 48) {
        return { id: '', room: cleanRoom, relay, receivedAt: Date.now() }
      }
    }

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

const LIVE_CLOUD_RELAY_URL = 'wss://relay.desk.localtunnel.dev/desk/ws'

export function getDeskManager(): DeskManager {
  if (!managerInstance) {
    managerInstance = new DeskManager({
      dataDir: resolveDataDir(),
      defaultRelayUrl: process.env.REMOTE_DESK_RELAY_URL || LIVE_CLOUD_RELAY_URL || DEFAULT_CLOUD_RELAY_URL,
    })
    // Migrate legacy broken relay URL if persisted from an earlier build
    const snap = managerInstance.snapshot()
    if (!snap.relayUrl || snap.relayUrl.includes('api.localtunnel.dev')) {
      managerInstance.updateConfig({ relayUrl: process.env.REMOTE_DESK_RELAY_URL || LIVE_CLOUD_RELAY_URL })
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
        else if (ev.type === 'rtc-signal') {
          send('rtc-signal', ev.signal)
        }
        else if (ev.type === 'control-swap') {
          send('control-swap', {
            targetPeerId: ev.targetPeerId,
            sessionId: ev.sessionId,
            roomId: ev.roomId,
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

export type MacPermissionKind = 'screen-recording' | 'accessibility' | 'notifications'

export interface AppBundleInfo {
  supported: boolean
  appPath: string | null
  appExists: boolean
  appName: string
  bundleId: string
}

const DESK_BUNDLE_ID = 'com.stacksjs.remote-desk'
const DESK_APP_NAME = 'Near'

function findEnclosingAppBundle(candidatePath: string): string | null {
  let dir = path.resolve(candidatePath)
  for (let depth = 0; depth < 8; depth += 1) {
    if (dir.endsWith('.app') && existsSync(dir))
      return dir
    const parent = path.dirname(dir)
    if (parent === dir)
      break
    dir = parent
  }
  return null
}

export function resolveAppBundleInfo(): AppBundleInfo {
  const supported = process.platform === 'darwin'
  if (!supported) {
    return {
      supported: false,
      appPath: null,
      appExists: false,
      appName: DESK_APP_NAME,
      bundleId: DESK_BUNDLE_ID,
    }
  }

  const fromExec = findEnclosingAppBundle(process.execPath)
  if (fromExec) {
    return {
      supported: true,
      appPath: fromExec,
      appExists: true,
      appName: path.basename(fromExec, '.app') || DESK_APP_NAME,
      bundleId: DESK_BUNDLE_ID,
    }
  }

  const candidates = [
    (process.env.REMOTE_DESK_APP_PATH || '').trim(),
    '/Applications/Near.app',
    path.join(os.homedir(), 'Applications', 'Near.app'),
    '/Applications/Remote Desk.app',
    path.join(os.homedir(), 'Applications', 'Remote Desk.app'),
    path.resolve(process.cwd(), 'storage/framework/desktop/webview/darwin-arm64/Near.app'),
    path.resolve(process.cwd(), 'storage/framework/desktop/webview/darwin-arm64/Remote Desk.app'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (candidate.endsWith('.app') && existsSync(candidate)) {
      return {
        supported: true,
        appPath: candidate,
        appExists: true,
        appName: path.basename(candidate, '.app') || DESK_APP_NAME,
        bundleId: DESK_BUNDLE_ID,
      }
    }
  }

  return {
    supported: true,
    appPath: '/Applications/Near.app',
    appExists: false,
    appName: DESK_APP_NAME,
    bundleId: DESK_BUNDLE_ID,
  }
}

function launchAgentPath(): string {
  return path.join(os.homedir(), 'Library/LaunchAgents', `${DESK_BUNDLE_ID}.plist`)
}

export function getLaunchAtLoginStatus(): { supported: boolean, enabled: boolean, appPath: string | null } {
  const info = resolveAppBundleInfo()
  if (!info.supported)
    return { supported: false, enabled: false, appPath: null }
  return {
    supported: true,
    enabled: existsSync(launchAgentPath()),
    appPath: info.appPath,
  }
}

export function setLaunchAtLogin(enabled: boolean): { success: boolean, enabled: boolean, error?: string } {
  if (process.platform !== 'darwin')
    return { success: false, enabled: false, error: 'Launch at Login is only available on macOS.' }
  const plistPath = launchAgentPath()
  if (!enabled) {
    try {
      if (existsSync(plistPath))
        unlinkSync(plistPath)
      return { success: true, enabled: false }
    }
    catch (error) {
      return { success: false, enabled: existsSync(plistPath), error: error instanceof Error ? error.message : 'Could not disable Launch at Login' }
    }
  }
  const info = resolveAppBundleInfo()
  const targetApp = info.appPath || '/Applications/Near.app'
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${DESK_BUNDLE_ID}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/open</string>
    <string>-a</string>
    <string>${targetApp}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`
  try {
    mkdirSync(path.dirname(plistPath), { recursive: true })
    writeFileSync(plistPath, plist, 'utf8')
    return { success: true, enabled: true }
  }
  catch (error) {
    return { success: false, enabled: false, error: error instanceof Error ? error.message : 'Could not enable Launch at Login' }
  }
}

export function openMacPermissionSettings(kind: MacPermissionKind): boolean {
  if (kind === 'screen-recording' || kind === 'accessibility')
    return getDeskManager().openPermission(kind)

  if (process.platform !== 'darwin')
    return false

  const deepUrl = `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${DESK_BUNDLE_ID}`
  const primary = Bun.spawnSync(['open', deepUrl], { stdout: 'ignore', stderr: 'ignore' })
  if (primary.exitCode === 0)
    return true
  const fallback = Bun.spawnSync(['open', 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'], { stdout: 'ignore', stderr: 'ignore' })
  return fallback.exitCode === 0
}

export function revealAppInFinder(): { success: boolean, appPath: string | null, error?: string } {
  const info = resolveAppBundleInfo()
  if (!info.supported)
    return { success: false, appPath: null, error: 'Finder reveal is only available on macOS.' }
  if (!info.appPath || !info.appExists)
    return { success: false, appPath: info.appPath, error: 'Near.app is not installed in /Applications yet.' }
  const res = Bun.spawnSync(['open', '-R', info.appPath], { stdout: 'ignore', stderr: 'ignore' })
  return res.exitCode === 0
    ? { success: true, appPath: info.appPath }
    : { success: false, appPath: info.appPath, error: 'Could not open Finder.' }
}

const FALLBACK_APP_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00b4a6"/>
      <stop offset="100%" stop-color="#065a52"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="115" fill="url(#bg)"/>
  <rect x="92" y="108" width="328" height="218" rx="34" fill="#045952" stroke="#ffffff" stroke-width="26"/>
  <rect x="226" y="328" width="60" height="44" fill="#ffffff"/>
  <rect x="164" y="366" width="184" height="28" rx="14" fill="#ffffff"/>
  <path d="M228 168 L228 280 L258 254 L282 292 L302 280 L278 242 L314 238 Z" fill="#7ff0e4"/>
</svg>`

export function readAppIconAsset(): { body: Uint8Array<ArrayBuffer> | string, contentType: string } {
  const info = resolveAppBundleInfo()
  const candidates = [
    path.resolve(process.cwd(), 'resources/assets/images/app-icon.png'),
    path.resolve(process.cwd(), 'public/images/app-icon.png'),
    info.appPath ? path.join(info.appPath, 'Contents/Resources/app-icon.png') : '',
  ].filter(Boolean)

  for (const file of candidates) {
    try {
      if (existsSync(file)) {
        const raw = readFileSync(file)
        const bytes = new Uint8Array(raw.byteLength)
        bytes.set(raw)
        return { body: bytes, contentType: 'image/png' }
      }
    }
    catch {}
  }
  return { body: FALLBACK_APP_ICON_SVG, contentType: 'image/svg+xml; charset=utf-8' }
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
