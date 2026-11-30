/**
 * Pure JavaScriptCore/V8 Remote Desk client for native iOS & Android STX screens.
 *
 * Speaks the ts-remote-desk / localtunnels WebSocket relay protocol with zero
 * Node.js built-ins so it bundles cleanly into Craft native mobile apps.
 */

export type MobileDeskQuality = 'low' | 'balanced' | 'high'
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
const DEFAULT_RELAY = 'wss://api.localtunnel.dev/desk/ws'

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

export function parseInviteUrl(rawUrl: string): { id: string, relayUrl?: string, alias?: string } | null {
  if (!rawUrl || !rawUrl.startsWith('remotedesk://')) return null
  try {
    const parsed = new URL(rawUrl)
    const id = normalizeDeskId(parsed.pathname.replace(/^\/+/, '') || parsed.searchParams.get('id') || '')
    if (!isValidDeskId(id)) return null
    const relayUrl = parsed.searchParams.get('relay') || undefined
    const alias = parsed.searchParams.get('name') || undefined
    return { id, relayUrl, alias }
  }
  catch {
    return null
  }
}

export function readDefaultRelay(): string {
  try {
    return globalThis.localStorage?.getItem(RELAY_KEY) || DEFAULT_RELAY
  }
  catch {
    return DEFAULT_RELAY
  }
}

export function writeDefaultRelay(url: string): string {
  const cleaned = String(url || '').trim() || DEFAULT_RELAY
  try {
    globalThis.localStorage?.setItem(RELAY_KEY, cleaned)
  }
  catch {}
  return cleaned
}

export function readDefaultQuality(): MobileDeskQuality {
  try {
    const val = globalThis.localStorage?.getItem(QUALITY_KEY)
    if (val === 'low' || val === 'balanced' || val === 'high') return val
  }
  catch {}
  return 'balanced'
}

export function writeDefaultQuality(q: MobileDeskQuality): MobileDeskQuality {
  try {
    globalThis.localStorage?.setItem(QUALITY_KEY, q)
  }
  catch {}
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
  return v
}

export function setPendingConnectTarget(entry: { id: string, relayUrl?: string } | null): void {
  try {
    if (!entry) {
      globalThis.localStorage?.removeItem(PENDING_TARGET_KEY)
    }
    else {
      globalThis.localStorage?.setItem(PENDING_TARGET_KEY, JSON.stringify(entry))
    }
  }
  catch {}
}

export function consumePendingConnectTarget(): { id: string, relayUrl?: string } | null {
  try {
    const raw = globalThis.localStorage?.getItem(PENDING_TARGET_KEY)
    if (!raw) return null
    globalThis.localStorage?.removeItem(PENDING_TARGET_KEY)
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.id === 'string' && isValidDeskId(parsed.id)) return parsed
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
    deduped.push({
      id,
      alias: (d.alias || '').trim() || formatDeskId(id),
      relayUrl: (d.relayUrl || '').trim() || readDefaultRelay(),
      os: d.os || 'macOS',
    })
  }
  try {
    globalThis.localStorage?.setItem(DESKS_KEY, JSON.stringify(deduped))
  }
  catch {}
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
    const craft = (globalThis as any).craft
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

  connect(input: { targetDeskId: string, relayUrl?: string, pin?: string, viewOnly?: boolean }): MobileDeskSession {
    const id = normalizeDeskId(input.targetDeskId)
    if (!isValidDeskId(id)) {
      this.session = { ...emptySession(), state: 'error', error: 'Enter a valid 9-digit Desk ID' }
      this.emit()
      return this.snapshot()
    }

    this.disconnect(false)
    const relayUrl = (input.relayUrl || readDefaultRelay()).trim()
    this.session = {
      ...emptySession(),
      state: 'connecting',
      targetDeskId: id,
      relayUrl,
      viewOnly: Boolean(input.viewOnly),
      quality: readDefaultQuality(),
    }
    this.emit()

    try {
      const ws = new WebSocket(relayUrl)
      this.ws = ws

      ws.onopen = () => {
        this.sendJson({
          type: 'desk_connect',
          targetDeskId: id,
          pin: input.pin || undefined,
          viewOnly: Boolean(input.viewOnly),
          viewerName: 'Remote Desk Mobile',
          quality: this.session.quality,
        })
        this.session.state = 'awaiting-approval'
        this.emit()
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}'))
          if (msg.type === 'desk_connected' || msg.type === 'session_accepted') {
            this.session.state = (msg.viewOnly || this.session.viewOnly) ? 'view-only' : 'connected'
            this.session.sessionId = msg.sessionId || null
            this.session.remoteName = msg.hostName || msg.alias || formatDeskId(id)
            this.session.remoteOs = msg.hostOs || 'macOS'
            this.session.error = null
            this.emit()
          }
          else if (msg.type === 'desk_frame' || msg.type === 'frame') {
            const mime = msg.mime || 'image/jpeg'
            const data = typeof msg.data === 'string' ? msg.data : ''
            if (data) {
              this.session.frameDataUrl = data.startsWith('data:') ? data : `data:${mime};base64,${data}`
              this.session.frameWidth = Number(msg.width || 0)
              this.session.frameHeight = Number(msg.height || 0)
              this.session.frameSeq += 1
              if (typeof msg.sentAt === 'number') {
                this.session.latencyMs = Math.max(1, Date.now() - msg.sentAt)
              }
              this.emit()
            }
          }
          else if (msg.type === 'desk_rejected' || msg.type === 'desk_error' || msg.type === 'error') {
            this.session.state = 'error'
            this.session.error = msg.message || msg.reason || 'Remote host rejected the connection'
            this.emit()
          }
          else if (msg.type === 'desk_disconnected') {
            this.session = { ...emptySession(), lastAction: 'Session ended by host' }
            this.emit()
          }
        }
        catch {}
      }

      ws.onerror = () => {
        this.session.state = 'error'
        this.session.error = `Could not reach relay at ${relayUrl}`
        this.emit()
      }

      ws.onclose = () => {
        if (this.ws === ws) this.ws = null
        if (this.session.state === 'connected' || this.session.state === 'view-only' || this.session.state === 'awaiting-approval') {
          this.session = emptySession()
          this.emit()
        }
      }
    }
    catch (err) {
      this.session.state = 'error'
      this.session.error = err instanceof Error ? err.message : 'Failed to open WebSocket connection'
      this.emit()
    }

    return this.snapshot()
  }

  disconnect(emitState = true): void {
    if (this.ws) {
      try {
        this.sendJson({ type: 'desk_disconnect', sessionId: this.session.sessionId })
        this.ws.close()
      }
      catch {}
      this.ws = null
    }
    this.session = emptySession()
    if (emitState) this.emit()
  }

  setQuality(quality: MobileDeskQuality): void {
    this.session.quality = quality
    writeDefaultQuality(quality)
    this.sendJson({ type: 'desk_quality', sessionId: this.session.sessionId, quality })
    this.emit()
  }

  moveCursor(dx: number, dy: number): void {
    const step = this.session.fastCursor ? 0.08 : 0.03
    this.session.cursorX = clamp01(this.session.cursorX + dx * step)
    this.session.cursorY = clamp01(this.session.cursorY + dy * step)
    this.session.lastAction = 'Move pointer'
    this.sendJson({ type: 'desk_input', sessionId: this.session.sessionId, event: { kind: 'mouse-move', x: this.session.cursorX, y: this.session.cursorY } })
    this.emit()
  }

  centerCursor(): void {
    this.session.cursorX = 0.5
    this.session.cursorY = 0.5
    this.session.lastAction = 'Center pointer'
    this.sendJson({ type: 'desk_input', sessionId: this.session.sessionId, event: { kind: 'mouse-move', x: 0.5, y: 0.5 } })
    this.emit()
  }

  toggleCursorSpeed(): void {
    this.session.fastCursor = !this.session.fastCursor
    this.session.lastAction = this.session.fastCursor ? 'Fast pointer' : 'Precise pointer'
    this.emit()
  }

  click(button: 'left' | 'right' = 'left', dbl = false): void {
    const kind = dbl ? 'mouse-dblclick' : 'mouse-click'
    this.session.lastAction = dbl ? 'Double click' : button === 'right' ? 'Right click' : 'Click'
    this.sendJson({
      type: 'desk_input',
      sessionId: this.session.sessionId,
      event: { kind, x: this.session.cursorX, y: this.session.cursorY, button },
    })
    this.emit()
  }

  scroll(dy: number): void {
    this.session.lastAction = dy < 0 ? 'Scroll up' : 'Scroll down'
    this.sendJson({
      type: 'desk_input',
      sessionId: this.session.sessionId,
      event: { kind: 'scroll', x: this.session.cursorX, y: this.session.cursorY, dx: 0, dy },
    })
    this.emit()
  }

  sendKey(key: string, modifiers?: MobileDeskModifiers, label?: string): void {
    this.session.lastAction = label || key
    this.sendJson({
      type: 'desk_input',
      sessionId: this.session.sessionId,
      event: { kind: 'key', key, modifiers },
    })
    this.emit()
  }

  sendText(text: string): void {
    this.session.lastAction = 'Typed text'
    this.sendJson({
      type: 'desk_input',
      sessionId: this.session.sessionId,
      event: { kind: 'text', text },
    })
    this.emit()
  }

  sendClipboard(text: string): void {
    this.session.lastAction = 'Synced clipboard'
    this.sendJson({
      type: 'desk_clipboard',
      sessionId: this.session.sessionId,
      text,
    })
    this.emit()
  }
}

export const mobileDesk = new MobileDeskClient()
