import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { DeskManager, DeskRelay } from 'ts-remote-desk'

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
    managerInstance = new DeskManager({ dataDir: resolveDataDir() })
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
    relay.start()
    localRelayInstance = relay
    registerShutdown()
  }
  const status = getLocalRelayStatus()
  if (status.url) {
    getDeskManager().updateConfig({ relayUrl: status.url })
  }
  return status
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
