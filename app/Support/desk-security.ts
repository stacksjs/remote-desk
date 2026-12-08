import type { DeskAccessMode, DeskInputEvent, DeskPermissions, DeskQuality } from 'ts-remote-desk'
import * as path from 'node:path'
import process from 'node:process'
import { env } from '@stacksjs/env'

export const VALID_QUALITIES = ['low', 'balanced', 'high', 'lossless'] as const
export const VALID_ACCESS_MODES = ['prompt', 'unattended', 'off'] as const
export const MAX_FILE_TRANSFER_BYTES = 20 * 1024 * 1024 // 20 MiB decoded
const MAX_BASE64_LENGTH = Math.ceil(MAX_FILE_TRANSFER_BYTES / 3) * 4 + 16
const MAX_RELAY_URL_LENGTH = 512

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export interface DesktopControlEnv {
  APP_ENV?: string
  NODE_ENV?: string
  STACKS_DESKTOP_AGENT_MANIFEST?: string
  STACKS_DESKTOP_DATA_DIR?: string
  REMOTE_DESK_LOCAL_API?: string
}

/**
 * Desktop control routes (`/api/desk/*`, `/api/self-update/*`) must NEVER be
 * exposed on the public production web server (`https://desk.localtunnel.dev`).
 *
 * They are enabled only when running inside the packaged Craft desktop agent,
 * explicitly opted in via `REMOTE_DESK_LOCAL_API=true`, or in non-production
 * local development / test environments.
 */
export function isDesktopControlEnabled(runtimeEnv: DesktopControlEnv = process.env): boolean {
  if (runtimeEnv.STACKS_DESKTOP_AGENT_MANIFEST || runtimeEnv.STACKS_DESKTOP_DATA_DIR)
    return true
  if (runtimeEnv.REMOTE_DESK_LOCAL_API === 'true')
    return true

  const appEnv = (runtimeEnv.APP_ENV || env.APP_ENV || '').trim().toLowerCase()
  const nodeEnv = (runtimeEnv.NODE_ENV || '').trim().toLowerCase()
  if (appEnv === 'production' || nodeEnv === 'production')
    return false

  return true
}

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase()
  if (!trimmed)
    return ''
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    return end === -1 ? '' : trimmed.slice(0, end + 1)
  }
  const colonIdx = trimmed.indexOf(':')
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx)
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase()
  if (!normalized)
    return false
  return LOOPBACK_HOSTS.has(normalized) || normalized.endsWith('.localhost')
}

function parseCookie(cookieHeader: string | null, name: string): string {
  if (!cookieHeader)
    return ''
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1)
      continue
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim())
      }
      catch {
        return part.slice(eq + 1).trim()
      }
    }
  }
  return ''
}

export interface DesktopGuardResult {
  allowed: boolean
  status?: 403 | 404 | 415
  error?: string
}

/**
 * Defends desktop control endpoints against:
 * 1. Public web server exposure (`404`)
 * 2. DNS rebinding via non-loopback `Host` header (`403`)
 * 3. Cross-origin / drive-by `no-cors` `text/plain` CSRF attacks (`403`)
 */
export function checkDesktopRequest(
  request: Request,
  runtimeEnv: DesktopControlEnv = process.env,
): DesktopGuardResult {
  if (!isDesktopControlEnabled(runtimeEnv))
    return { allowed: false, status: 404, error: 'Not found' }

  let requestHost = request.headers.get('host') || ''
  if (!requestHost) {
    try {
      requestHost = new URL(request.url).host
    }
    catch {
      requestHost = ''
    }
  }
  const hostname = extractHostname(requestHost)
  if (!isLoopbackHostname(hostname))
    return { allowed: false, status: 403, error: 'Desktop API is only accessible on loopback' }

  const secFetchSite = (request.headers.get('sec-fetch-site') || '').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none')
    return { allowed: false, status: 403, error: 'Cross-site requests are forbidden' }

  const origin = request.headers.get('origin')
  if (origin) {
    let originUrl: URL
    try {
      originUrl = new URL(origin)
    }
    catch {
      return { allowed: false, status: 403, error: 'Invalid request origin' }
    }
    if (!isLoopbackHostname(originUrl.hostname))
      return { allowed: false, status: 403, error: 'Cross-origin requests are forbidden' }
    if (requestHost && originUrl.host.toLowerCase() !== requestHost.trim().toLowerCase())
      return { allowed: false, status: 403, error: 'Origin host mismatch' }
  }

  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const contentType = (request.headers.get('content-type') || '').trim().toLowerCase()
    if (!contentType.startsWith('application/json'))
      return { allowed: false, status: 415, error: 'Content-Type must be application/json' }

    // If a CSRF cookie is present on the request, require the matching X-CSRF-Token header.
    const csrfCookie = parseCookie(request.headers.get('cookie'), 'X-CSRF-Token')
    const csrfHeader = (request.headers.get('x-csrf-token') || '').trim()
    if (csrfCookie && csrfHeader !== csrfCookie)
      return { allowed: false, status: 403, error: 'Invalid CSRF token' }
  }

  return { allowed: true }
}

export function isValidDeskQuality(value: unknown): value is DeskQuality {
  return typeof value === 'string' && (VALID_QUALITIES as readonly string[]).includes(value)
}

export function isValidAccessMode(value: unknown): value is DeskAccessMode {
  return typeof value === 'string' && (VALID_ACCESS_MODES as readonly string[]).includes(value)
}

export function isValidRelayUrl(value: unknown): value is string {
  if (typeof value !== 'string')
    return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_RELAY_URL_LENGTH)
    return false
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && Boolean(parsed.hostname)
  }
  catch {
    return false
  }
}

export function sanitizeFilename(raw: string): string | null {
  const withoutNulls = raw.replace(/\0/g, '').trim()
  if (!withoutNulls)
    return null
  const base = path.posix.basename(withoutNulls.replace(/\\/g, '/'))
  const cleaned = base
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 255)
  if (!cleaned || cleaned === '.' || cleaned === '..')
    return null
  return cleaned
}

export function validateBase64FilePayload(
  filename: unknown,
  base64: unknown,
): { ok: true, filename: string, base64: string } | { ok: false, error: string } {
  if (typeof filename !== 'string' || typeof base64 !== 'string')
    return { ok: false, error: 'Missing filename or base64 data' }

  const safeName = sanitizeFilename(filename)
  if (!safeName)
    return { ok: false, error: 'Invalid filename' }

  const trimmed = base64.trim()
  if (!trimmed)
    return { ok: false, error: 'File payload is empty' }

  if (trimmed.length > MAX_BASE64_LENGTH)
    return { ok: false, error: 'File exceeds the 20 MB transfer limit' }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed))
    return { ok: false, error: 'Invalid base64 payload' }

  return { ok: true, filename: safeName, base64: trimmed }
}

export interface ValidatedConfigPatch {
  alias?: string
  relayUrl?: string
  accessMode?: DeskAccessMode
  quality?: DeskQuality
  defaultPermissions?: Partial<DeskPermissions>
}

export function validateDeskConfigPatch(
  payload: Record<string, unknown>,
): { ok: true, patch: ValidatedConfigPatch } | { ok: false, error: string } {
  const patch: ValidatedConfigPatch = {}

  if (payload.alias !== undefined) {
    if (typeof payload.alias !== 'string' || !payload.alias.trim())
      return { ok: false, error: 'Machine name must be a non-empty string' }
    patch.alias = payload.alias.trim().slice(0, 64)
  }

  if (payload.relayUrl !== undefined) {
    if (!isValidRelayUrl(payload.relayUrl))
      return { ok: false, error: 'Relay URL must be a valid ws:// or wss:// address' }
    patch.relayUrl = payload.relayUrl.trim()
  }

  if (payload.accessMode !== undefined) {
    if (!isValidAccessMode(payload.accessMode))
      return { ok: false, error: 'Invalid access mode' }
    patch.accessMode = payload.accessMode
  }

  if (payload.quality !== undefined) {
    if (!isValidDeskQuality(payload.quality))
      return { ok: false, error: 'Invalid stream quality preset' }
    patch.quality = payload.quality
  }

  if (payload.defaultPermissions !== undefined) {
    if (!payload.defaultPermissions || typeof payload.defaultPermissions !== 'object' || Array.isArray(payload.defaultPermissions))
      return { ok: false, error: 'Invalid defaultPermissions object' }
    const rawPerms = payload.defaultPermissions as Record<string, unknown>
    const perms: Partial<DeskPermissions> = {}
    if (typeof rawPerms.control === 'boolean') perms.control = rawPerms.control
    if (typeof rawPerms.clipboard === 'boolean') perms.clipboard = rawPerms.clipboard
    if (typeof rawPerms.fileTransfer === 'boolean') perms.fileTransfer = rawPerms.fileTransfer
    if (typeof rawPerms.audio === 'boolean') perms.audio = rawPerms.audio
    patch.defaultPermissions = perms
  }

  return { ok: true, patch }
}

function isFiniteUnit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function validateDeskInputEvent(raw: unknown): DeskInputEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return null
  const ev = raw as Record<string, unknown>

  switch (ev.kind) {
    case 'mouse-move':
      if (!isFiniteUnit(ev.x) || !isFiniteUnit(ev.y))
        return null
      return { kind: 'mouse-move', x: ev.x, y: ev.y }

    case 'mouse-down':
    case 'mouse-up':
    case 'mouse-click':
    case 'mouse-dblclick': {
      if (!isFiniteUnit(ev.x) || !isFiniteUnit(ev.y))
        return null
      const button = ev.button === 'right' || ev.button === 'middle' ? ev.button : 'left'
      return { kind: ev.kind, x: ev.x, y: ev.y, button }
    }

    case 'scroll':
      if (!isFiniteUnit(ev.dx) || !isFiniteUnit(ev.dy))
        return null
      return {
        kind: 'scroll',
        x: isFiniteUnit(ev.x) ? ev.x : 0.5,
        y: isFiniteUnit(ev.y) ? ev.y : 0.5,
        dx: ev.dx,
        dy: ev.dy,
      }

    case 'key': {
      if (typeof ev.key !== 'string' || !ev.key || ev.key.length > 32)
        return null
      const action = ev.action === 'down' || ev.action === 'up' || ev.action === 'press' ? ev.action : 'press'
      const rawMods = ev.modifiers && typeof ev.modifiers === 'object' && !Array.isArray(ev.modifiers)
        ? (ev.modifiers as Record<string, unknown>)
        : undefined
      const modifiers = rawMods
        ? {
            shift: rawMods.shift === true,
            ctrl: rawMods.ctrl === true,
            alt: rawMods.alt === true,
            meta: rawMods.meta === true,
          }
        : undefined
      return {
        kind: 'key',
        key: ev.key,
        code: typeof ev.code === 'string' ? ev.code.slice(0, 32) : undefined,
        action,
        modifiers,
      }
    }

    case 'text':
      if (typeof ev.text !== 'string' || !ev.text)
        return null
      return { kind: 'text', text: ev.text.slice(0, 512) }

    default:
      return null
  }
}
