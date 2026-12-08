import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { DEFAULT_CLOUD_RELAY_URL, DeskManager } from 'ts-remote-desk'
import { isLoopbackHostname } from './desk-security'
import { HardenedDeskRelay } from './hardened-relay'

function resolveDataDir(): string {
  const override = process.env.REMOTE_DESK_DATA_DIR || process.env.STACKS_DESKTOP_DATA_DIR
  if (override)
    return override
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library/Application Support/RemoteDesk')
  return path.join(os.homedir(), '.config/remote-desk')
}

let managerInstance: DeskManager | null = null
let localRelayInstance: HardenedDeskRelay | null = null
let shutdownRegistered = false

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
  onlineHosts: number
  activeSessions: number
}

export function getLocalRelayStatus(): LocalRelayStatus {
  if (!localRelayInstance) {
    return {
      running: false,
      port: null,
      url: null,
      onlineHosts: 0,
      activeSessions: 0,
    }
  }
  const port = localRelayInstance.port
  return {
    running: true,
    port,
    url: `ws://127.0.0.1:${port}/desk/ws`,
    onlineHosts: localRelayInstance.onlineHosts.length,
    activeSessions: localRelayInstance.activeSessionCount,
  }
}

export function startLocalRelay(port = 4443): LocalRelayStatus {
  if (localRelayInstance) {
    if (port === 0 || localRelayInstance.port === port) {
      const status = getLocalRelayStatus()
      if (status.url)
        getDeskManager().updateConfig({ relayUrl: status.url })
      return status
    }
    // Caller requested a different explicit port — restart on the new port.
    localRelayInstance.stop()
    localRelayInstance = null
  }

  let fellBackToEphemeral = false
  const relay = new HardenedDeskRelay({ host: '127.0.0.1', port })
  try {
    relay.start()
    localRelayInstance = relay
  }
  catch {
    // If the preferred port is already occupied, bind an ephemeral local port
    fellBackToEphemeral = true
    const fallback = new HardenedDeskRelay({ host: '127.0.0.1', port: 0 })
    fallback.start()
    localRelayInstance = fallback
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
  }
  return getLocalRelayStatus()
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
