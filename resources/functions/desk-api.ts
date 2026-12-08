export type DeskQuality = 'low' | 'balanced' | 'high' | 'lossless'
export type DeskAccessMode = 'prompt' | 'unattended' | 'off'
export type DeskSessionState =
  | 'idle'
  | 'connecting'
  | 'awaiting-approval'
  | 'connected'
  | 'view-only'
  | 'error'

export interface DeskPermissions {
  control: boolean
  clipboard: boolean
  fileTransfer: boolean
  audio: boolean
}

export interface DeskSystemPermissions {
  supported: boolean
  screenRecording: boolean
  accessibility: boolean
}

export interface DeskIncomingRequest {
  requestId: string
  peerId: string
  peerName: string
  peerOs: string
  requestedPermissions: DeskPermissions
  createdAt: number
}

export interface DeskAddressEntry {
  id: string
  alias: string
  hostname?: string
  os?: string
  notes?: string
  tags?: string[]
  favorite?: boolean
  vpnIp?: string
  relayUrl?: string
  lastConnectedAt?: string
  online?: boolean
}

export interface DeskDisplayInfo {
  index: number
  id: number
  originX?: number
  originY?: number
  width: number
  height: number
  isMain: boolean
}

export interface PrivacyShieldConfig {
  enabled: boolean
  excludedApps: string[]
}

export interface DeskPeerCursor {
  peerId: string
  peerName: string
  color: string
  x: number
  y: number
  visible: boolean
  updatedAt: number
}

export interface DeskAnnotationStroke {
  id: string
  peerId: string
  peerName: string
  color: string
  tool: 'pen' | 'laser' | 'clear'
  points: Array<{ x: number, y: number }>
  ttlMs?: number
  createdAt: number
}

export interface DeskRoomParticipant {
  peerId: string
  name: string
  os: string
  color: string
  role: 'host' | 'driver' | 'viewer'
  joinedAt: number
}

export interface DeskRoomSnapshot {
  roomId: string
  hostPeerId: string
  driverPeerId: string
  participants: DeskRoomParticipant[]
  createdAt: number
}

export interface DeskTransferItem {
  id: string
  filename: string
  direction: 'sent' | 'received'
  ok: boolean
  path?: string
  at: string
}

export interface PendingDeepLink {
  id: string
  pin?: string
  relay?: string
  receivedAt: number
}

export interface DeskRecentSession {
  id: string
  alias: string
  os: string
  connectedAt: string
  durationSeconds: number
}

export interface DeskSessionInfo {
  sessionId: string | null
  state: DeskSessionState
  direction: 'outgoing' | 'incoming' | null
  remoteDeskId: string | null
  remoteName: string | null
  remoteOs: string | null
  permissions: DeskPermissions
  quality: DeskQuality
  startedAt: number | null
  fps: number
  latencyMs: number | null
  frameWidth: number
  frameHeight: number
  frameSeq: number
  error: string | null
}

export interface DeskSnapshot {
  deskId: string
  formattedDeskId: string
  alias: string
  os: string
  relayUrl: string
  localRelayUrl: string
  hosting: boolean
  accessMode: DeskAccessMode
  hasUnattendedPin: boolean
  defaultPermissions: DeskPermissions
  quality: DeskQuality
  privacyShield?: PrivacyShieldConfig
  activeDisplay?: number
  displays?: DeskDisplayInfo[]
  remoteDisplays?: DeskDisplayInfo[]
  remoteActiveDisplay?: number
  peerCursors?: DeskPeerCursor[]
  annotations?: DeskAnnotationStroke[]
  activeRoom?: DeskRoomSnapshot | null
  systemPermissions: DeskSystemPermissions
  incomingRequest: DeskIncomingRequest | null
  session: DeskSessionInfo
  addressBook: DeskAddressEntry[]
  recentSessions: DeskRecentSession[]
  transfers?: DeskTransferItem[]
}

export interface LocalRelayStatus {
  running: boolean
  port: number | null
  url: string | null
  bindLan?: boolean
  lanUrl?: string | null
  onlineHosts: number
  activeSessions: number
}

export interface DeskFrame {
  seq: number
  timestamp: number
  width: number
  height: number
  mime: string
  dataUrl: string
  bytes: number
}

export interface SelfUpdateStatus {
  currentVersion: string
  version?: string
  latestVersion?: string
  state: string
  selfUpdating: boolean
  reason?: string
  publishedAt?: string
  lastCheckedAt?: string
  repository?: string
  teamId?: string | null
  progress?: number
  error?: string
  notes?: string
}

export interface DeskKeyModifiers {
  shift?: boolean
  ctrl?: boolean
  alt?: boolean
  meta?: boolean
}

export type DeskInputEvent =
  | { kind: 'mouse-move', x: number, y: number }
  | { kind: 'mouse-down' | 'mouse-up' | 'mouse-click' | 'mouse-dblclick', x: number, y: number, button: 'left' | 'right' | 'middle' }
  | { kind: 'scroll', x: number, y: number, dx: number, dy: number }
  | { kind: 'key', key: string, code?: string, action: 'down' | 'up' | 'press', modifiers?: DeskKeyModifiers }
  | { kind: 'text', text: string }

export type NotificationPermissionStatus = 'granted' | 'denied' | 'notDetermined' | 'unknown'

export interface DeskApiResponse {
  success?: boolean
  error?: string
  message?: string
  desk?: DeskSnapshot
  localRelay?: LocalRelayStatus
  frame?: DeskFrame | null
  unchanged?: boolean
  seq?: number
  session?: DeskSessionInfo
  url?: string
  universalUrl?: string
  relayUrl?: string
  svg?: string
  link?: PendingDeepLink | null
  enabled?: boolean
  room?: DeskRoomSnapshot | null
  appPath?: string | null
  appExists?: boolean
  appName?: string
  bundleId?: string
  permissions?: DeskSystemPermissions
  state?: string
  currentVersion?: string
  version?: string
  latestVersion?: string
  selfUpdating?: boolean
  reason?: string
  publishedAt?: string
  lastCheckedAt?: string
  repository?: string
  teamId?: string | null
  progress?: number
  notes?: string
}

export interface ReadonlySignal<T> {
  (): T
}

export interface WritableSignal<T> extends ReadonlySignal<T> {
  set: (value: T) => void
  update: (fn: (value: T) => T) => void
}

export type TabId = 'desk' | 'addressbook' | 'relay'

export interface RemoteDeskStore {
  activeTab: WritableSignal<TabId>
  activeTone: ReadonlySignal<string>
  activeTitle: ReadonlySignal<string>
  canGoBack: ReadonlySignal<boolean>
  canGoForward: ReadonlySignal<boolean>
  sidebarCollapsed: WritableSignal<boolean>
  cmdHeld: WritableSignal<boolean>
  profileMenuOpen: WritableSignal<boolean>
  updateAvailable: WritableSignal<boolean>
  localRelay: WritableSignal<LocalRelayStatus>
  deskBusy: WritableSignal<boolean>
  relayBusy: WritableSignal<boolean>
  deskTargetInput: WritableSignal<string>
  deskPinInput: WritableSignal<string>
  deskViewOnly: WritableSignal<boolean>
  addrNameInput: WritableSignal<string>
  addrIdInput: WritableSignal<string>
  addrNotesInput: WritableSignal<string>
  addrRelayInput: WritableSignal<string>
  editingAddressId: WritableSignal<string | null>
  addressQuery: WritableSignal<string>
  newPinInput: WritableSignal<string>
  deskRelayInput: WritableSignal<string>
  relayBindLan: WritableSignal<boolean>
  deskFrameUrl: WritableSignal<string>
  viewerFitMode: WritableSignal<'fit' | 'actual'>
  swapCmdCtrl: WritableSignal<boolean>
  viewerDragOver: WritableSignal<boolean>
  showPairingQr: WritableSignal<boolean>
  pairingQrSvg: WritableSignal<string>
  pairingQrRelayUrl: WritableSignal<string>
  deskFormattedId: ReadonlySignal<string>
  deskAlias: ReadonlySignal<string>
  deskRelayUrl: ReadonlySignal<string>
  deskHosting: ReadonlySignal<boolean>
  deskAccessMode: ReadonlySignal<DeskAccessMode>
  deskHasPin: ReadonlySignal<boolean>
  deskPermissions: ReadonlySignal<DeskSystemPermissions>
  notificationStatus: WritableSignal<NotificationPermissionStatus>
  permissionsPromptDismissed: WritableSignal<boolean>
  needsSystemSetup: ReadonlySignal<boolean>
  deskDefaultQuality: ReadonlySignal<DeskQuality>
  privacyShieldEnabled: ReadonlySignal<boolean>
  activeRoom: ReadonlySignal<DeskRoomSnapshot | null>
  deskActiveDisplay: ReadonlySignal<number>
  deskDisplays: ReadonlySignal<DeskDisplayInfo[]>
  deskTransfers: ReadonlySignal<DeskTransferItem[]>
  deskAddressBook: ReadonlySignal<DeskAddressEntry[]>
  filteredAddressBook: ReadonlySignal<DeskAddressEntry[]>
  deskRecentSessions: ReadonlySignal<DeskRecentSession[]>
  deskPendingIncoming: ReadonlySignal<DeskIncomingRequest | null>
  deskSession: ReadonlySignal<DeskSessionInfo | null>
  deskSessionActive: ReadonlySignal<boolean>
  deskOutgoingActive: ReadonlySignal<boolean>
  deskIncomingActive: ReadonlySignal<boolean>
  deskViewOnlyActive: ReadonlySignal<boolean>
  deskSessionError: ReadonlySignal<string>
  deskSessionElapsed: ReadonlySignal<string>
  deskSessionQuality: ReadonlySignal<DeskQuality>
  deskRelaySummary: ReadonlySignal<string>
  deskViewerStats: ReadonlySignal<string>
  selectTab: (tab: TabId) => void
  goBack: () => void
  goForward: () => void
  toggleSidebar: () => void
  openSettings: (pane?: string) => void
  toggleProfileMenu: () => void
  closeProfileMenu: () => void
  formatDeskCode: (id: string) => string
  formatDuration: (seconds: number) => string
  onDeskIdInput: (value: string) => void
  onAddrIdInput: (value: string) => void
  copyRelayUrl: () => Promise<void>
  copyLanRelayUrl: () => Promise<void>
  toggleViewerFit: () => void
  toggleSwapCmdCtrl: () => void
  toggleFullscreenViewer: () => void
  togglePairingQr: () => Promise<void>
  toggleDeskHosting: () => Promise<void>
  toggleLocalRelay: () => Promise<void>
  toggleRelayBindLan: () => Promise<void>
  copyDeskId: () => Promise<void>
  openDeskPermission: (kind: 'screen-recording' | 'accessibility' | 'notifications') => Promise<void>
  openPermissionHelper: (focus?: 'notifications' | 'screen-recording' | 'accessibility') => void
  requestSystemNotifications: () => Promise<void>
  dismissPermissionsPrompt: () => void
  respondIncoming: (accept: boolean, viewOnly: boolean) => Promise<void>
  connectToDesk: (relayOverride?: string) => Promise<void>
  quickConnectAddress: (entry: { id: string, alias?: string, relayUrl?: string }) => Promise<void>
  disconnectDesk: () => Promise<void>
  dismissSessionError: () => Promise<void>
  saveAddressEntry: () => Promise<void>
  startEditAddress: (entry: DeskAddressEntry) => void
  cancelEditAddress: () => void
  copyInviteLink: () => Promise<void>
  toggleFavoriteAddress: (entry: DeskAddressEntry) => Promise<void>
  removeAddress: (id: string) => Promise<void>
  setDeskAccessMode: (mode: DeskAccessMode) => Promise<void>
  saveUnattendedPin: () => Promise<void>
  clearUnattendedPin: () => Promise<void>
  saveDeskRelay: () => Promise<void>
  setDeskQuality: (quality: DeskQuality) => Promise<void>
  setDeskDisplay: (display: number) => Promise<void>
  togglePrivacyShield: () => Promise<void>
  openSessionHud: () => void
  openAnnotationOverlay: () => void
  startPairingRoom: () => Promise<void>
  leavePairingRoom: () => Promise<void>
  pushDeskClipboard: () => Promise<void>
  triggerDeskFilePicker: () => void
  uploadDeskFile: (event: Event) => Promise<void>
  onViewerDragOver: (event: DragEvent) => void
  onViewerDragLeave: (event: DragEvent) => void
  onViewerDrop: (event: DragEvent) => Promise<void>
  onDeskMouseMove: (event: MouseEvent) => void
  onDeskMouseDown: (event: MouseEvent) => void
  onDeskMouseUp: (event: MouseEvent) => void
  onDeskWheel: (event: WheelEvent) => void
  onDeskKeyDown: (event: KeyboardEvent) => void
  sendDeskShortcut: (key: string, modifiers: DeskKeyModifiers) => void
}

export const MAX_DESKTOP_FILE_BYTES = 20 * 1024 * 1024

export function isActiveSessionState(state?: DeskSessionState | string | null): boolean {
  return state === 'connecting'
    || state === 'awaiting-approval'
    || state === 'connected'
    || state === 'view-only'
}

export function formatDeskCode(id: string): string {
  const digits = String(id || '').replace(/\D+/g, '')
  return digits.length === 9
    ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`
    : (id || '')
}

export function formatPartialDeskCode(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '').slice(0, 9)
  if (digits.length > 6)
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`
  if (digits.length > 3)
    return `${digits.slice(0, 3)} ${digits.slice(3)}`
  return digits
}

export function formatDuration(seconds: number): string {
  const n = Math.max(0, Math.floor(Number(seconds || 0)))
  if (n < 60)
    return `${n}s`
  const m = Math.floor(n / 60)
  const s = n % 60
  return `${m}m ${s}s`
}

export function isValidRelayUrlClient(raw: string): boolean {
  const trimmed = String(raw || '').trim()
  if (!trimmed)
    return false
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && Boolean(parsed.hostname)
  }
  catch {
    return false
  }
}

export function readCsrfToken(): string {
  try {
    if (typeof document === 'undefined')
      return ''
    const match = document.cookie.match(/(?:^|;\s*)X-CSRF-Token=([^;]+)/)
    return match?.[1] ? decodeURIComponent(match[1]) : ''
  }
  catch {
    return ''
  }
}

export async function apiGet<T extends DeskApiResponse = DeskApiResponse>(pathname: string): Promise<T> {
  const res = await fetch(pathname, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const data = await res.json().catch(() => ({})) as T
  if (!res.ok)
    return { ...data, success: false, error: data.error || `Request failed (${res.status})` }
  return data
}

export async function apiPost<T extends DeskApiResponse = DeskApiResponse>(
  pathname: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const csrf = readCsrfToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  }
  if (csrf)
    headers['X-CSRF-Token'] = csrf
  const res = await fetch(pathname, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({})) as T
  if (!res.ok)
    return { ...data, success: false, error: data.error || `Request failed (${res.status})` }
  return data
}

export function encodeFileToBase64(file: File): Promise<string> {
  if (file.size > MAX_DESKTOP_FILE_BYTES)
    return Promise.reject(new Error('File exceeds the 20 MB transfer limit'))

  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      if (comma === -1)
        reject(new Error('Could not encode file'))
      else
        resolve(result.slice(comma + 1))
    }
    reader.onerror = () => reject(new Error('Could not read file'))
    reader.readAsDataURL(file)
  })
}

export function buildMouseMoveEvent(x: number, y: number): DeskInputEvent {
  return { kind: 'mouse-move', x, y }
}

export function buildMouseButtonEvent(
  kind: 'mouse-down' | 'mouse-up' | 'mouse-click' | 'mouse-dblclick',
  x: number,
  y: number,
  button: 'left' | 'right' | 'middle',
): DeskInputEvent {
  return { kind, x, y, button }
}

export function buildScrollEvent(x: number, y: number, dx: number, dy: number): DeskInputEvent {
  return { kind: 'scroll', x, y, dx: Math.round(dx), dy: Math.round(dy) }
}

export function buildKeyEvent(
  key: string,
  modifiers?: DeskKeyModifiers,
  code?: string,
): DeskInputEvent {
  return {
    kind: 'key',
    key,
    code,
    action: 'press',
    modifiers,
  }
}

export function collectKeyModifiers(
  event: {
    metaKey?: boolean
    ctrlKey?: boolean
    altKey?: boolean
    shiftKey?: boolean
  },
  swapCmdCtrl = false,
): DeskKeyModifiers {
  const meta = Boolean(event.metaKey)
  const ctrl = Boolean(event.ctrlKey)
  return {
    meta: swapCmdCtrl ? ctrl : meta,
    ctrl: swapCmdCtrl ? meta : ctrl,
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
  }
}

export function connectDeskStream(handlers: {
  onSnapshot: (payload: { desk?: DeskSnapshot, localRelay?: LocalRelayStatus }) => void
  onFrame: (payload: { frame?: DeskFrame | null, session?: DeskSessionInfo }) => void
  onStateChange?: (connected: boolean) => void
}): () => void {
  if (typeof EventSource !== 'function') {
    handlers.onStateChange?.(false)
    return () => {}
  }

  const es = new EventSource('/api/desk/stream')
  es.onopen = () => {
    handlers.onStateChange?.(true)
  }
  es.onerror = () => {
    handlers.onStateChange?.(false)
  }
  es.addEventListener('snapshot', (ev: MessageEvent<string>) => {
    try {
      const data = JSON.parse(ev.data) as { desk?: DeskSnapshot, localRelay?: LocalRelayStatus }
      handlers.onSnapshot(data)
    }
    catch {}
  })
  es.addEventListener('frame', (ev: MessageEvent<string>) => {
    try {
      const data = JSON.parse(ev.data) as { frame?: DeskFrame | null, session?: DeskSessionInfo }
      handlers.onFrame(data)
    }
    catch {}
  })

  return () => {
    handlers.onStateChange?.(false)
    try {
      es.close()
    }
    catch {}
  }
}
