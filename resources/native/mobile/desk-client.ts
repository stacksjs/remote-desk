/**
 * Pure JavaScriptCore/V8 Remote Desk client for native iOS & Android STX screens.
 *
 * Speaks the ts-remote-desk / localtunnels WebSocket relay protocol with zero
 * Node.js built-ins so it bundles cleanly into Craft native mobile apps.
 */

export type MobileDeskQuality = 'low' | 'balanced' | 'high' | 'lossless'
export type MobileDeskState = 'idle' | 'connecting' | 'awaiting-approval' | 'connected' | 'view-only' | 'error'

export interface MobileDeskModifiers {
  meta?: boolean
  ctrl?: boolean
  alt?: boolean
  shift?: boolean
}

export interface SavedDesk {
  id: string
  alias: string
  relayUrl: string
  os?: string
}

export interface ParsedInviteUrl {
  id: string
  relayUrl?: string
  alias?: string
  isCustomRelay: boolean
}

export interface MobileDeskSession {
  state: MobileDeskState
  sessionId: string | null
  targetDeskId: string
  remoteName: string
  remoteOs: string
  relayUrl: string
  quality: MobileDeskQuality
  viewOnly: boolean
  frameDataUrl: string | null
  frameWidth: number
  frameHeight: number
  frameSeq: number
  latencyMs: number | null
  cursorX: number
  cursorY: number
  fastCursor: boolean
  lastAction: string
  error: string | null
}

const DESKS_KEY = 'remotedesk.mobile.desks'
const RELAY_KEY = 'remotedesk.mobile.relay'
const QUALITY_KEY = 'remotedesk.mobile.quality'
const VIEW_ONLY_KEY = 'remotedesk.mobile.viewOnly'
const PENDING_TARGET_KEY = 'remotedesk.mobile.pendingTarget'
const PEER_ID_KEY = 'remotedesk.mobile.peerId'
export const DEFAULT_RELAY = 'wss://relay.desk.localtunnel.dev/desk/ws'

const CONNECT_HANDSHAKE_TIMEOUT_MS = 15_000
const APPROVAL_TIMEOUT_MS = 60_000
const UNIVERSAL_LINK_HOSTS = new Set(['desk.localtunnel.dev', 'remotedesk.app', 'www.remotedesk.app'])

interface CraftRuntime {
  platform?: string
  haptics?: {
    selection?: () => void
    impact?: (style: string) => void
  }
  clipboard?: {
    write?: (text: string) => Promise<unknown>
    read?: () => Promise<string>
  }
  setKeepAwake?: (enabled: boolean) => Promise<unknown>
  deepLinks?: {
    getInitialURL?: () => Promise<string | { url?: string } | null>
    initial?: () => Promise<string | { url?: string } | null>
    onLink?: (cb: (payload: string | { url?: string }) => void) => (() => void) | void
  }
  qrScanner?: {
    scan?: (options?: Record<string, unknown>) => Promise<string | { value?: string, data?: string, cancelled?: boolean } | null>
  }
  navigation?: {
    open?: (path: string) => unknown
    switchTab?: (id: string) => void
  }
}

function getCraft(): CraftRuntime | undefined {
  return (globalThis as unknown as { craft?: CraftRuntime }).craft
}

function setKeepAwakeSafe(enabled: boolean): void {
  try {
    void getCraft()?.setKeepAwake?.(enabled)?.catch?.(() => {})
  }
  catch {}
}

function writeNativeClipboardSafe(text: string): void {
  try {
    void getCraft()?.clipboard?.write?.(text)?.catch?.(() => {})
  }
  catch {}
}

function randomDigit(min: number, maxExclusive: number): number {
  const span = maxExclusive - min
  try {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      const buf = new Uint32Array(1)
      globalThis.crypto.getRandomValues(buf)
      return min + ((buf[0] ?? 0) % span)
    }
  }
  catch {}
  return min + Math.floor(Math.random() * span)
}

function readOrCreatePeerId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(PEER_ID_KEY)
    if (existing && /^\d{9}$/.test(existing))
      return existing
  }
  catch {}
  let digits = ''
  for (let i = 0; i < 9; i++) {
    digits += String(randomDigit(i === 0 ? 1 : 0, 10))
  }
  try {
    globalThis.localStorage?.setItem(PEER_ID_KEY, digits)
  }
  catch {}
  return digits
}

function makeRequestId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function')
      return globalThis.crypto.randomUUID()
  }
  catch {}
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function mobilePlatformLabel(): string {
  try {
    const craft = getCraft()
    if (craft?.platform === 'android') return 'Android'
    if (craft?.platform === 'ios') return 'iOS'
  }
  catch {}
  return 'iOS'
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, Math.round(n * 1000) / 1000))
}

export function normalizeDeskId(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 9)
}

export function formatDeskId(raw: string): string {
  const digits = normalizeDeskId(raw)
  if (digits.length <= 3) return digits
  if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`
}

export function isValidDeskId(raw: string): boolean {
  return normalizeDeskId(raw).length === 9
}

export function isValidMobileRelayUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim()
  if (!trimmed || trimmed.length > 512)
    return false
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && Boolean(parsed.hostname)
  }
  catch {
    return false
  }
}

/**
 * Parses both custom-scheme invites (`remotedesk://connect/123456789?relay=...`)
 * and Universal / Android App Links (`https://desk.localtunnel.dev/connect/123456789?relay=...`
 * or `/pair/...`). Invalid relay URLs are ignored rather than accepted.
 */
export function parseInviteUrl(rawUrl: string): ParsedInviteUrl | null {
  if (!rawUrl || typeof rawUrl !== 'string')
    return null
  const trimmed = rawUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  }
  catch {
    return null
  }

  let rawId = ''
  if (parsed.protocol === 'remotedesk:') {
    const pathPart = parsed.pathname.replace(/^\/+/, '')
    rawId = pathPart || parsed.searchParams.get('id') || (isValidDeskId(parsed.hostname) ? parsed.hostname : '')
  }
  else if (parsed.protocol === 'https:' && UNIVERSAL_LINK_HOSTS.has(parsed.hostname.toLowerCase())) {
    const segments = parsed.pathname.replace(/^\/+/, '').split('/').filter(Boolean)
    const head = segments[0]?.toLowerCase()
    if (head !== 'connect' && head !== 'pair')
      return null
    rawId = segments[1] || parsed.searchParams.get('id') || ''
  }
  else {
    return null
  }

  const id = normalizeDeskId(rawId)
  if (!isValidDeskId(id))
    return null

  const rawRelay = parsed.searchParams.get('relay')?.trim() || ''
  const relayUrl = rawRelay && isValidMobileRelayUrl(rawRelay) ? rawRelay : undefined
  const alias = parsed.searchParams.get('name')?.trim().slice(0, 64) || undefined
  const defaultRelay = readDefaultRelay()
  const isCustomRelay = Boolean(relayUrl && relayUrl !== defaultRelay && relayUrl !== DEFAULT_RELAY)

  return { id, relayUrl, alias, isCustomRelay }
}

const settingsListeners = new Set<() => void>()
const desksListeners = new Set<(desks: SavedDesk[]) => void>()

export function subscribeSettings(listener: () => void): () => void {
  settingsListeners.add(listener)
  return () => {
    settingsListeners.delete(listener)
  }
}

function notifySettingsChanged(): void {
  for (const fn of settingsListeners) fn()
}

export function subscribeSavedDesks(listener: (desks: SavedDesk[]) => void): () => void {
  desksListeners.add(listener)
  return () => {
    desksListeners.delete(listener)
  }
}

function notifyDesksChanged(desks: SavedDesk[]): void {
  for (const fn of desksListeners) fn(desks)
}

export function readDefaultRelay(): string {
  try {
    const saved = globalThis.localStorage?.getItem(RELAY_KEY)
    if (saved && !saved.includes('api.localtunnel.dev') && isValidMobileRelayUrl(saved))
      return saved
    if (saved?.includes('api.localtunnel.dev'))
      globalThis.localStorage?.setItem(RELAY_KEY, DEFAULT_RELAY)
  }
  catch {}
  return DEFAULT_RELAY
}

export function writeDefaultRelay(url: string): string {
  const candidate = String(url || '').trim()
  const cleaned = candidate && isValidMobileRelayUrl(candidate) ? candidate : DEFAULT_RELAY
  try {
    globalThis.localStorage?.setItem(RELAY_KEY, cleaned)
  }
  catch {}
  notifySettingsChanged()
  return cleaned
}

export function readDefaultQuality(): MobileDeskQuality {
  try {
    const val = globalThis.localStorage?.getItem(QUALITY_KEY)
    if (val === 'low' || val === 'balanced' || val === 'high' || val === 'lossless')
      return val
  }
  catch {}
  return 'balanced'
}

export function writeDefaultQuality(q: MobileDeskQuality): MobileDeskQuality {
  try {
    globalThis.localStorage?.setItem(QUALITY_KEY, q)
  }
  catch {}
  notifySettingsChanged()
  return q
}

export function readDefaultViewOnly(): boolean {
  try {
    return globalThis.localStorage?.getItem(VIEW_ONLY_KEY) === 'true'
  }
  catch {
    return false
  }
}

export function writeDefaultViewOnly(v: boolean): boolean {
  try {
    globalThis.localStorage?.setItem(VIEW_ONLY_KEY, v ? 'true' : 'false')
  }
  catch {}
  notifySettingsChanged()
  return v
}

export function setPendingConnectTarget(entry: { id: string, relayUrl?: string } | null): void {
  try {
    if (!entry)
      globalThis.localStorage?.removeItem(PENDING_TARGET_KEY)
    else
      globalThis.localStorage?.setItem(PENDING_TARGET_KEY, JSON.stringify(entry))
  }
  catch {}
}

export function consumePendingConnectTarget(): { id: string, relayUrl?: string } | null {
  try {
    const raw = globalThis.localStorage?.getItem(PENDING_TARGET_KEY)
    if (!raw) return null
    globalThis.localStorage?.removeItem(PENDING_TARGET_KEY)
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.id === 'string' && isValidDeskId(parsed.id))
      return parsed
  }
  catch {}
  return null
}

export function readSavedDesks(): SavedDesk[] {
  try {
    const raw = globalThis.localStorage?.getItem(DESKS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is SavedDesk =>
      Boolean(item && typeof item.id === 'string' && isValidDeskId(item.id)),
    )
  }
  catch {
    return []
  }
}

export function writeSavedDesks(desks: SavedDesk[]): SavedDesk[] {
  const deduped: SavedDesk[] = []
  const seen = new Set<string>()
  for (const d of desks) {
    const id = normalizeDeskId(d.id)
    if (!isValidDeskId(id) || seen.has(id)) continue
    seen.add(id)
    const relayCandidate = (d.relayUrl || '').trim()
    deduped.push({
      id,
      alias: (d.alias || '').trim() || formatDeskId(id),
      relayUrl: isValidMobileRelayUrl(relayCandidate) ? relayCandidate : readDefaultRelay(),
      os: d.os || 'macOS',
    })
  }
  try {
    globalThis.localStorage?.setItem(DESKS_KEY, JSON.stringify(deduped))
  }
  catch {}
  notifyDesksChanged(deduped)
  return deduped
}

export function upsertSavedDesk(entry: SavedDesk): SavedDesk[] {
  const list = readSavedDesks().filter(d => d.id !== normalizeDeskId(entry.id))
  return writeSavedDesks([entry, ...list])
}

export function removeSavedDesk(id: string): SavedDesk[] {
  const normalized = normalizeDeskId(id)
  return writeSavedDesks(readSavedDesks().filter(d => d.id !== normalized))
}

export function triggerHaptic(kind: 'selection' | 'light' | 'medium' = 'selection'): void {
  try {
    const craft = getCraft()
    if (!craft?.haptics) return
    if (kind === 'selection') craft.haptics.selection?.()
    else craft.haptics.impact?.(kind)
  }
  catch {}
}

function emptySession(): MobileDeskSession {
  return {
    state: 'idle',
    sessionId: null,
    targetDeskId: '',
    remoteName: '',
    remoteOs: '',
    relayUrl: readDefaultRelay(),
    quality: readDefaultQuality(),
    viewOnly: readDefaultViewOnly(),
    frameDataUrl: null,
    frameWidth: 0,
    frameHeight: 0,
    frameSeq: 0,
    latencyMs: null,
    cursorX: 0.5,
    cursorY: 0.5,
    fastCursor: false,
    lastAction: '',
    error: null,
  }
}

export class MobileDeskClient {
  private ws: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private activeRequestId: string | null = null
  private session: MobileDeskSession = emptySession()
  private listeners = new Set<(snap: MobileDeskSession) => void>()

  snapshot(): MobileDeskSession {
    return { ...this.session }
  }

  subscribe(listener: (snap: MobileDeskSession) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    const snap = this.snapshot()
    for (const fn of this.listeners) fn(snap)
  }

  private sendJson(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === 1) {
      try {
        this.ws.send(JSON.stringify(payload))
      }
      catch {}
    }
  }

  private canControlSession(): boolean {
    return this.session.state === 'connected' && !this.session.viewOnly && Boolean(this.session.sessionId)
  }

  private startHeartbeat(ws: WebSocket): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      if (this.ws === ws && ws.readyState === 1)
        this.sendJson({ type: 'ping', ts: Date.now() })
    }, 20_000)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private startConnectTimeout(ws: WebSocket, ms: number, message: string): void {
    this.stopConnectTimeout()
    this.connectTimer = setTimeout(() => {
      if (this.ws !== ws)
        return
      this.teardownSocket(ws)
      this.session.state = 'error'
      this.session.error = message
      this.emit()
    }, ms)
  }

  private stopConnectTimeout(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  private teardownSocket(ws: WebSocket | null): void {
    this.stopHeartbeat()
    this.stopConnectTimeout()
    setKeepAwakeSafe(false)
    if (ws && this.ws === ws)
      this.ws = null
    if (ws) {
      try {
        ws.close()
      }
      catch {}
    }
  }

  connect(input: { targetDeskId: string, relayUrl?: string, pin?: string, viewOnly?: boolean }): MobileDeskSession {
    const id = normalizeDeskId(input.targetDeskId)
    if (!isValidDeskId(id)) {
      this.session = { ...emptySession(), state: 'error', error: 'Enter a valid 9-digit Desk ID' }
      this.emit()
      return this.snapshot()
    }

    const relayUrl = (input.relayUrl || readDefaultRelay()).trim()
    if (!isValidMobileRelayUrl(relayUrl)) {
      this.session = { ...emptySession(), state: 'error', error: 'Relay URL must be a valid ws:// or wss:// address' }
      this.emit()
      return this.snapshot()
    }

    this.disconnect(false)
    const requestId = makeRequestId()
    const requestedPermissions = {
      control: !input.viewOnly,
      clipboard: true,
      fileTransfer: true,
      audio: false,
    }

    this.activeRequestId = requestId
    this.session = {
      ...emptySession(),
      state: 'connecting',
      sessionId: requestId,
      targetDeskId: id,
      relayUrl,
      viewOnly: Boolean(input.viewOnly),
      quality: readDefaultQuality(),
    }
    this.emit()

    try {
      const ws = new WebSocket(relayUrl)
      this.ws = ws
      this.startConnectTimeout(ws, CONNECT_HANDSHAKE_TIMEOUT_MS, `Timed out connecting to relay at ${relayUrl}`)

      ws.onopen = () => {
        if (this.ws !== ws) return
        this.sendJson({ type: 'ping', ts: Date.now() })
        this.startHeartbeat(ws)
        this.startConnectTimeout(ws, APPROVAL_TIMEOUT_MS, 'Timed out waiting for host approval')
        this.sendJson({
          type: 'connect-request',
          requestId,
          targetDeskId: id,
          peerId: readOrCreatePeerId(),
          peerName: 'Remote Desk Mobile',
          peerOs: mobilePlatformLabel(),
          pin: input.pin?.trim() || undefined,
          requestedPermissions,
        })
        this.session.state = 'awaiting-approval'
        this.emit()
      }

      ws.onmessage = (event) => {
        if (this.ws !== ws) return
        try {
          const msg = JSON.parse(String(event.data || '{}'))
          if (msg.type === 'pong' && typeof msg.ts === 'number') {
            this.session.latencyMs = Math.max(1, Date.now() - msg.ts)
            this.emit()
          }
          else if (msg.type === 'connect-response') {
            if (msg.requestId && this.activeRequestId && msg.requestId !== this.activeRequestId)
              return
            this.stopConnectTimeout()
            if (!msg.accepted) {
              this.teardownSocket(ws)
              this.session.state = 'error'
              this.session.error = msg.reason || 'Remote host rejected the connection'
              this.emit()
              return
            }
            const canControl = msg.grantedPermissions ? Boolean(msg.grantedPermissions.control) : !this.session.viewOnly
            this.session.state = canControl ? 'connected' : 'view-only'
            this.session.viewOnly = !canControl
            this.session.sessionId = msg.requestId || requestId
            this.session.remoteName = msg.hostName || formatDeskId(id)
            this.session.remoteOs = msg.hostOs || 'macOS'
            this.session.error = null
            setKeepAwakeSafe(true)
            this.sendJson({ type: 'quality', sessionId: this.session.sessionId, quality: this.session.quality })
            this.emit()
          }
          else if (msg.type === 'frame') {
            if (msg.sessionId && this.session.sessionId && msg.sessionId !== this.session.sessionId)
              return
            const mime = msg.mime || 'image/jpeg'
            const raw = typeof msg.dataUrl === 'string' ? msg.dataUrl : (typeof msg.data === 'string' ? msg.data : '')
            if (raw) {
              this.session.frameDataUrl = raw.startsWith('data:') ? raw : `data:${mime};base64,${raw}`
              this.session.frameWidth = Number(msg.width || 0)
              this.session.frameHeight = Number(msg.height || 0)
              this.session.frameSeq = Number(msg.seq || this.session.frameSeq + 1)
              this.emit()
            }
          }
          else if (msg.type === 'clipboard') {
            if (msg.sessionId && this.session.sessionId && msg.sessionId !== this.session.sessionId)
              return
            if (typeof msg.text === 'string') {
              writeNativeClipboardSafe(msg.text)
              this.session.lastAction = 'Received clipboard from Mac'
              this.emit()
            }
          }
          else if (msg.type === 'error') {
            this.teardownSocket(ws)
            this.session.state = 'error'
            this.session.error = msg.message || msg.reason || 'Remote host reported an error'
            this.emit()
          }
          else if (msg.type === 'disconnect') {
            this.teardownSocket(ws)
            this.session = { ...emptySession(), lastAction: msg.reason || 'Session ended by host' }
            this.emit()
          }
        }
        catch {}
      }

      ws.onerror = () => {
        if (this.ws !== ws) return
        this.teardownSocket(ws)
        this.session.state = 'error'
        this.session.error = `Could not reach relay at ${relayUrl}`
        this.emit()
      }

      ws.onclose = () => {
        const wasActiveSocket = this.ws === ws
        if (wasActiveSocket) {
          this.stopHeartbeat()
          this.stopConnectTimeout()
          setKeepAwakeSafe(false)
          this.ws = null
        }
        if (
          wasActiveSocket
          && (
            this.session.state === 'connecting'
            || this.session.state === 'connected'
            || this.session.state === 'view-only'
            || this.session.state === 'awaiting-approval'
          )
        ) {
          this.session = {
            ...emptySession(),
            targetDeskId: this.session.targetDeskId,
            relayUrl: this.session.relayUrl,
            state: 'error',
            error: 'Connection lost. Tap Connect to reconnect.',
          }
          this.emit()
        }
      }
    }
    catch (err) {
      this.stopHeartbeat()
      this.stopConnectTimeout()
      setKeepAwakeSafe(false)
      this.session.state = 'error'
      this.session.error = err instanceof Error ? err.message : 'Failed to open WebSocket connection'
      this.emit()
    }

    return this.snapshot()
  }

  disconnect(emitState = true): void {
    this.stopHeartbeat()
    this.stopConnectTimeout()
    setKeepAwakeSafe(false)
    this.activeRequestId = null
    if (this.ws) {
      const socket = this.ws
      this.ws = null
      try {
        if (socket.readyState === 1 && this.session.sessionId)
          socket.send(JSON.stringify({ type: 'disconnect', sessionId: this.session.sessionId, reason: 'Disconnected by viewer' }))
        socket.close()
      }
      catch {}
    }
    this.session = emptySession()
    if (emitState) this.emit()
  }

  setQuality(quality: MobileDeskQuality): void {
    this.session.quality = quality
    writeDefaultQuality(quality)
    if ((this.session.state === 'connected' || this.session.state === 'view-only') && this.session.sessionId)
      this.sendJson({ type: 'quality', sessionId: this.session.sessionId, quality })
    this.emit()
  }

  setDisplay(display: number): void {
    const normalized = Math.max(1, Math.min(16, Math.floor(Number.isFinite(display) ? display : 1)))
    if ((this.session.state === 'connected' || this.session.state === 'view-only') && this.session.sessionId) {
      this.session.lastAction = `Display ${normalized}`
      this.sendJson({ type: 'display', sessionId: this.session.sessionId, display: normalized })
      this.emit()
    }
  }

  tapAt(normalizedX: number, normalizedY: number, button: 'left' | 'right' = 'left'): void {
    if (!this.canControlSession())
      return
    if (!Number.isFinite(normalizedX) || !Number.isFinite(normalizedY))
      return
    this.session.cursorX = clamp01(normalizedX)
    this.session.cursorY = clamp01(normalizedY)
    this.session.lastAction = button === 'right' ? 'Tap right click' : 'Tap click'
    this.sendJson({
      type: 'input',
      sessionId: this.session.sessionId,
      event: { kind: 'mouse-click', x: this.session.cursorX, y: this.session.cursorY, button },
    })
    this.emit()
  }

  moveCursor(dx: number, dy: number): void {
    if (!this.canControlSession())
      return
    const step = this.session.fastCursor ? 0.08 : 0.03
    this.session.cursorX = clamp01(this.session.cursorX + dx * step)
    this.session.cursorY = clamp01(this.session.cursorY + dy * step)
    this.session.lastAction = 'Move pointer'
    this.sendJson({ type: 'input', sessionId: this.session.sessionId, event: { kind: 'mouse-move', x: this.session.cursorX, y: this.session.cursorY } })
    this.emit()
  }

  centerCursor(): void {
    if (!this.canControlSession())
      return
    this.session.cursorX = 0.5
    this.session.cursorY = 0.5
    this.session.lastAction = 'Center pointer'
    this.sendJson({ type: 'input', sessionId: this.session.sessionId, event: { kind: 'mouse-move', x: 0.5, y: 0.5 } })
    this.emit()
  }

  toggleCursorSpeed(): void {
    this.session.fastCursor = !this.session.fastCursor
    this.session.lastAction = this.session.fastCursor ? 'Fast pointer' : 'Precise pointer'
    this.emit()
  }

  click(button: 'left' | 'right' = 'left', dbl = false): void {
    if (!this.canControlSession())
      return
    const kind = dbl ? 'mouse-dblclick' : 'mouse-click'
    this.session.lastAction = dbl ? 'Double click' : button === 'right' ? 'Right click' : 'Click'
    this.sendJson({
      type: 'input',
      sessionId: this.session.sessionId,
      event: { kind, x: this.session.cursorX, y: this.session.cursorY, button },
    })
    this.emit()
  }

  scroll(dy: number): void {
    if (!this.canControlSession())
      return
    this.session.lastAction = dy < 0 ? 'Scroll up' : 'Scroll down'
    this.sendJson({
      type: 'input',
      sessionId: this.session.sessionId,
      event: { kind: 'scroll', x: this.session.cursorX, y: this.session.cursorY, dx: 0, dy },
    })
    this.emit()
  }

  sendKey(key: string, modifiers?: MobileDeskModifiers, label?: string): void {
    if (!this.canControlSession())
      return
    this.session.lastAction = label || key
    this.sendJson({
      type: 'input',
      sessionId: this.session.sessionId,
      event: { kind: 'key', key, action: 'press', modifiers },
    })
    this.emit()
  }

  sendText(text: string): void {
    if (!this.canControlSession())
      return
    this.session.lastAction = 'Typed text'
    this.sendJson({
      type: 'input',
      sessionId: this.session.sessionId,
      event: { kind: 'text', text },
    })
    this.emit()
  }

  sendClipboard(text: string): void {
    if (!this.canControlSession())
      return
    this.session.lastAction = 'Synced clipboard'
    this.sendJson({
      type: 'clipboard',
      sessionId: this.session.sessionId,
      text,
    })
    this.emit()
  }
}

export const mobileDesk = new MobileDeskClient()
