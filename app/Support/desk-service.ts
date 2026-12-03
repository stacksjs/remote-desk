import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { DEFAULT_CLOUD_RELAY_URL, DeskManager, DeskRelay } from 'ts-remote-desk'

function resolveDataDir(): string {
  const override = process.env.REMOTE_DESK_DATA_DIR
  if (override)
    return override
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library/Application Support/RemoteDesk')
  return path.join(os.homedir(), '.config/remote-desk')
}

let managerInstance: DeskManager | null = null
let localRelayInstance: DeskRelay | null = null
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
  if (!localRelayInstance) {
    const relay = new DeskRelay({ host: '127.0.0.1', port })
    try {
      relay.start()
    }
    catch {
      // If the preferred port is already occupied, bind an ephemeral local port
      const fallback = new DeskRelay({ host: '127.0.0.1', port: 0 })
      fallback.start()
      localRelayInstance = fallback
      registerShutdown()
      const status = getLocalRelayStatus()
      if (status.url)
        getDeskManager().updateConfig({ relayUrl: status.url })
      return status
    }
    localRelayInstance = relay
    registerShutdown()
  }
  const status = getLocalRelayStatus()
  if (status.url) {
    getDeskManager().updateConfig({ relayUrl: status.url })
  }
  return status
}

/**
 * When the configured relay points at loopback (default ws://127.0.0.1:4443/desk/ws)
 * and no embedded relay is running yet, spin it up automatically so one-click
 * "Share" works out of the box with zero manual server setup.
 */
export function ensureLocalRelayIfLoopback(): LocalRelayStatus {
  if (localRelayInstance)
    return getLocalRelayStatus()

  const snap = getDeskManager().snapshot()
  try {
    const parsed = new URL(snap.relayUrl)
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      const requestedPort = parsed.port ? Number.parseInt(parsed.port, 10) : 4443
      return startLocalRelay(Number.isInteger(requestedPort) ? requestedPort : 4443)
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
    }
    catch {}
    try {
      localRelayInstance?.stop()
    }
    catch {}
  }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => {
      cleanup()
      process.exit(0)
    })
  }
  process.on('exit', cleanup)
}
