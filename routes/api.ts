import type { DeskPermissions } from 'ts-remote-desk'
import process from 'node:process'
import { env } from '@stacksjs/env'
import { response, route } from '@stacksjs/router'
import { renderSVG } from 'uqr'
import {
  checkDesktopRequest,
  isValidDeskQuality,
  isValidRelayUrl,
  validateBase64FilePayload,
  validateDeskConfigPatch,
  validateDeskInputEvent,
} from '../app/Support/desk-security'
import {
  consumePendingDeepLink,
  createDeskEventStream,
  ensureLocalRelayIfLoopback,
  getDeskManager,
  getLaunchAtLoginStatus,
  getLocalRelayStatus,
  openMacPermissionSettings,
  readAppIconAsset,
  resolveAppBundleInfo,
  revealAppInFinder,
  setLaunchAtLogin,
  startLocalRelay,
  stopLocalRelay,
} from '../app/Support/desk-service'
import { selfUpdater } from '../app/Support/self-update'
import { hqStatusFlags, logEvent, reportError } from '../app/Support/telemetry'
import appConfig from '../config/app'
import pkg from '../package.json'

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json()
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  }
  catch {
    return {}
  }
}

function desktopGuard(request: Request) {
  const check = checkDesktopRequest(request)
  if (!check.allowed)
    return response.json({ success: false, error: check.error || 'Forbidden' }, check.status || 403)
  return null
}

route.get('/health', () => response.json({
  ok: true,
  app: 'Near',
  version: pkg.version,
  environment: env.APP_ENV || 'development',
  hq: hqStatusFlags(),
}))

route.post('/newsletter/subscribe', async (request: Request) => {
  const payload = await readBody(request)
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return response.json({ success: false, error: 'Please enter a valid email address.' }, 400)

  const formUrl = String(process.env.COMMSHQ_SIGNUP_FORM_URL || 'https://commshq.org/forms/47f5f1d0-6490-467e-85b6-30409f1c0976/submit').trim()
  try {
    const res = await fetch(formUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Origin': appConfig.url,
      },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      logEvent('Near newsletter subscribe rejected', { status: res.status })
      return response.json({ success: false, error: 'Could not subscribe right now. Please try again.' }, 502)
    }
    logEvent('Near newsletter subscriber added', { source: 'website' })
    return response.json({ success: true, message: 'You are on the list for Near release updates.' })
  }
  catch (error) {
    reportError(error, { route: '/api/newsletter/subscribe' })
    return response.json({ success: false, error: 'Could not reach CommsHQ right now. Please try again.' }, 502)
  }
}).middleware('throttle:10,1')

function handleDeskStatus(request: Request) {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const manager = getDeskManager()
  return response.json({
    success: true,
    desk: manager.snapshot(),
    localRelay: getLocalRelayStatus(),
  })
}

route.get('/desk/status', handleDeskStatus)
route.post('/desk/status', handleDeskStatus)

function handleDeskQr(request: Request) {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const snap = getDeskManager().snapshot()
  const localRelay = getLocalRelayStatus()
  let effectiveQrRelay = snap.relayUrl
  if (localRelay.running && localRelay.bindLan && localRelay.lanUrl) {
    try {
      const host = snap.relayUrl ? new URL(snap.relayUrl).hostname : '127.0.0.1'
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1')
        effectiveQrRelay = localRelay.lanUrl
    }
    catch {
      effectiveQrRelay = localRelay.lanUrl
    }
  }
  const params = new URLSearchParams()
  if (effectiveQrRelay) params.set('relay', effectiveQrRelay)
  if (snap.alias) params.set('name', snap.alias)
  const url = `near://connect/${snap.deskId}?${params.toString()}`
  const baseWebUrl = (appConfig.url || 'https://near.stacksjs.com').replace(/\/+$/, '')
  const universalUrl = `${baseWebUrl}/connect/${snap.deskId}?${params.toString()}`
  return response.json({
    success: true,
    url,
    universalUrl,
    relayUrl: effectiveQrRelay,
    svg: renderSVG(url, { border: 1 }),
  })
}

route.get('/desk/qr', handleDeskQr)
route.post('/desk/qr', handleDeskQr)

route.get('/desk/stream', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return createDeskEventStream(request)
})

route.get('/desk/pending-link', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return response.json({
    success: true,
    link: consumePendingDeepLink(),
  })
})

function handleDeskFrame(request: Request) {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const manager = getDeskManager()
  const latest = manager.getLatestFrame()
  const session = manager.snapshot().session

  let sinceSeq = -1
  try {
    const rawSeq = new URL(request.url).searchParams.get('sinceSeq')
    if (rawSeq !== null) {
      const parsed = Number.parseInt(rawSeq, 10)
      if (Number.isInteger(parsed) && parsed >= 0)
        sinceSeq = parsed
    }
  }
  catch {}

  if (latest && sinceSeq >= 0 && latest.seq === sinceSeq) {
    return response.json({
      success: true,
      unchanged: true,
      seq: latest.seq,
      session,
    })
  }

  return response.json({
    success: true,
    unchanged: false,
    frame: latest,
    session,
  })
}

route.get('/desk/frame', handleDeskFrame)
route.post('/desk/frame', handleDeskFrame)

route.post('/desk/config', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const validated = validateDeskConfigPatch(payload)
  if (!validated.ok)
    return response.json({ success: false, error: validated.error }, 400)

  const manager = getDeskManager()
  return response.json({
    success: true,
    desk: manager.updateConfig(validated.patch),
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/pin', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (payload.pin !== null && payload.pin !== undefined && typeof payload.pin !== 'string')
    return response.json({ success: false, error: 'PIN must be a string or null' }, 400)

  const pin = typeof payload.pin === 'string' ? payload.pin.trim() : null
  if (pin !== null && pin.length > 0 && pin.length < 4)
    return response.json({ success: false, error: 'PIN must be at least 4 characters' }, 400)
  if (pin !== null && pin.length > 64)
    return response.json({ success: false, error: 'PIN must be 64 characters or fewer' }, 400)

  return response.json({
    success: true,
    desk: getDeskManager().setUnattendedPin(pin || null),
  })
})

route.post('/desk/host/start', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  try {
    ensureLocalRelayIfLoopback()
    const result = await getDeskManager().startHosting()
    return response.json({
      ...result,
      localRelay: getLocalRelayStatus(),
    }, result.success ? 200 : 502)
  }
  catch (error) {
    reportError(error, { route: '/api/desk/host/start' })
    return response.json({
      success: false,
      error: error instanceof Error ? error.message : 'Could not start hosting',
      localRelay: getLocalRelayStatus(),
    }, 500)
  }
})

route.post('/desk/host/stop', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return response.json({
    success: true,
    desk: getDeskManager().stopHosting(),
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/incoming/respond', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : ''
  if (!requestId)
    return response.json({ success: false, error: 'Missing requestId' }, 400)

  const rawPerms = payload.permissions && typeof payload.permissions === 'object' && !Array.isArray(payload.permissions)
    ? (payload.permissions as Record<string, unknown>)
    : undefined
  const permissions: Partial<DeskPermissions> | undefined = rawPerms
    ? {
        ...(typeof rawPerms.control === 'boolean' ? { control: rawPerms.control } : {}),
        ...(typeof rawPerms.clipboard === 'boolean' ? { clipboard: rawPerms.clipboard } : {}),
        ...(typeof rawPerms.fileTransfer === 'boolean' ? { fileTransfer: rawPerms.fileTransfer } : {}),
        ...(typeof rawPerms.audio === 'boolean' ? { audio: rawPerms.audio } : {}),
      }
    : undefined

  return response.json({
    success: true,
    desk: getDeskManager().respondToIncoming({
      requestId,
      accept: payload.accept === true,
      viewOnly: payload.viewOnly === true,
      permissions,
    }),
  })
})

route.post('/desk/connect', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (payload.relayUrl !== undefined && !isValidRelayUrl(payload.relayUrl))
    return response.json({ success: false, error: 'Relay URL must be a valid ws:// or wss:// address' }, 400)

  try {
    const result = await getDeskManager().connect({
      targetDeskId: String(payload.targetDeskId || ''),
      pin: typeof payload.pin === 'string' ? payload.pin : undefined,
      relayUrl: typeof payload.relayUrl === 'string' ? payload.relayUrl.trim() : undefined,
      viewOnly: payload.viewOnly === true,
    })
    return response.json(result, result.success ? 200 : 400)
  }
  catch (error) {
    reportError(error, { route: '/api/desk/connect' })
    return response.json({
      success: false,
      error: error instanceof Error ? error.message : 'Could not connect to remote desk',
    }, 500)
  }
})

route.post('/desk/disconnect', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return response.json({
    success: true,
    desk: getDeskManager().disconnectSession(),
  })
})

route.post('/desk/input', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const event = validateDeskInputEvent(payload.event)
  if (!event)
    return response.json({ success: false, error: 'Invalid input event payload' }, 400)
  const ok = getDeskManager().sendInput(event)
  return response.json({ success: ok })
})

route.post('/desk/quality', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (!isValidDeskQuality(payload.quality))
    return response.json({ success: false, error: 'Quality must be one of: low, balanced, high, lossless' }, 400)
  return response.json({
    success: true,
    desk: getDeskManager().setSessionQuality(payload.quality),
  })
})

route.post('/desk/display', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const display = Number(payload.display)
  if (!Number.isInteger(display) || display < 1 || display > 16)
    return response.json({ success: false, error: 'Display index must be an integer between 1 and 16' }, 400)
  return response.json({
    success: true,
    desk: getDeskManager().setDisplay(display),
  })
})

route.post('/desk/privacy-shield', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const patch: { enabled?: boolean, excludedApps?: string[] } = {}
  if (typeof payload.enabled === 'boolean')
    patch.enabled = payload.enabled
  if (Array.isArray(payload.excludedApps))
    patch.excludedApps = payload.excludedApps.map(v => String(v).trim()).filter(Boolean).slice(0, 64)
  return response.json({
    success: true,
    desk: getDeskManager().setPrivacyShield(patch),
  })
})

route.post('/desk/presence', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const deskIds = Array.isArray(payload.deskIds)
    ? payload.deskIds.map(v => String(v).trim()).filter(Boolean).slice(0, 64)
    : undefined
  const online = await getDeskManager().queryPresence(deskIds)
  return response.json({
    success: true,
    online,
    desk: getDeskManager().snapshot(),
  })
})

route.post('/desk/rooms/join', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim() : ''
  if (!roomId)
    return response.json({ success: false, error: 'Missing roomId' }, 400)
  if (payload.relayUrl !== undefined && payload.relayUrl !== '' && !isValidRelayUrl(payload.relayUrl))
    return response.json({ success: false, error: 'Relay URL must be a valid ws:// or wss:// address' }, 400)
  const role = payload.role === 'host' ? 'host' : 'viewer'
  const result = await getDeskManager().joinRoom(roomId, {
    role,
    relayUrl: typeof payload.relayUrl === 'string' ? payload.relayUrl.trim() : undefined,
  })
  return response.json({
    ...result,
    desk: getDeskManager().snapshot(),
  }, result.success ? 200 : 400)
})

route.post('/desk/rooms/leave', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return response.json({
    success: true,
    desk: getDeskManager().leaveRoom(),
  })
})

route.post('/desk/rooms/swap', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const targetPeerId = typeof payload.targetPeerId === 'string' ? payload.targetPeerId.trim() : ''
  if (!targetPeerId)
    return response.json({ success: false, error: 'Missing targetPeerId' }, 400)
  const ok = getDeskManager().swapControl(targetPeerId)
  return response.json({ success: ok, desk: getDeskManager().snapshot() }, ok ? 200 : 400)
})

route.post('/desk/annotations', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const tool = payload.tool === 'laser' ? 'laser' : payload.tool === 'clear' ? 'clear' : 'pen'
  if (tool === 'clear') {
    getDeskManager().clearAnnotations()
    return response.json({ success: true, desk: getDeskManager().snapshot() })
  }
  const rawPoints = Array.isArray(payload.points) ? payload.points : []
  const points = rawPoints
    .filter((p): p is { x: number, y: number } => Boolean(p && typeof p === 'object' && Number.isFinite(Number((p as any).x)) && Number.isFinite(Number((p as any).y))))
    .slice(0, 256)
    .map(p => ({ x: Math.max(0, Math.min(1, Number(p.x))), y: Math.max(0, Math.min(1, Number(p.y))) }))
  const stroke = getDeskManager().sendAnnotation({
    tool,
    points,
    color: typeof payload.color === 'string' ? payload.color.slice(0, 24) : undefined,
    ttlMs: Number.isFinite(Number(payload.ttlMs)) ? Math.max(500, Math.min(60_000, Number(payload.ttlMs))) : undefined,
  })
  return response.json({ success: Boolean(stroke), stroke, desk: getDeskManager().snapshot() })
})

route.post('/desk/cursor', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const ok = getDeskManager().sendCursorPresence({
    x: Number(payload.x ?? 0),
    y: Number(payload.y ?? 0),
    visible: payload.visible !== false,
    color: typeof payload.color === 'string' ? payload.color.slice(0, 24) : undefined,
  })
  return response.json({ success: ok })
})

route.get('/desk/autostart', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  return response.json({ success: true, ...getLaunchAtLoginStatus() })
})

route.post('/desk/autostart', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const result = setLaunchAtLogin(payload.enabled === true)
  return response.json(result, result.success ? 200 : 400)
})

route.post('/desk/clipboard', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (payload.text !== undefined && typeof payload.text !== 'string')
    return response.json({ success: false, error: 'Clipboard text must be a string' }, 400)
  const text = typeof payload.text === 'string' ? payload.text.slice(0, 1024 * 1024) : undefined
  return response.json(getDeskManager().pushClipboard(text))
})

route.post('/desk/file', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const validated = validateBase64FilePayload(payload.filename, payload.base64)
  if (!validated.ok)
    return response.json({ success: false, error: validated.error }, 400)
  const manager = getDeskManager()
  const result = manager.sendFile(validated.filename, validated.base64)
  return response.json({
    ...result,
    desk: manager.snapshot(),
  }, result.success ? 200 : 400)
})

route.post('/desk/address/upsert', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (payload.relayUrl !== undefined && payload.relayUrl !== '' && !isValidRelayUrl(payload.relayUrl))
    return response.json({ success: false, error: 'Relay URL must be a valid ws:// or wss:// address' }, 400)
  const manager = getDeskManager()
  const entry = {
    id: String(payload.id || ''),
    alias: typeof payload.alias === 'string' ? payload.alias.trim().slice(0, 64) : undefined,
    notes: typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 240) : undefined,
    favorite: typeof payload.favorite === 'boolean' ? payload.favorite : undefined,
    relayUrl: typeof payload.relayUrl === 'string' ? payload.relayUrl.trim() : undefined,
  }
  const result = manager.upsertAddress(entry)
  return response.json(result, result.success ? 200 : 400)
})

route.post('/desk/address/remove', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const id = payload.id
  if (typeof id !== 'string' || !id.trim())
    return response.json({ success: false, error: 'Missing Desk ID' }, 400)
  return response.json({
    success: true,
    addressBook: getDeskManager().removeAddress(id),
  })
})

route.post('/desk/permissions/open', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  if (payload.kind !== 'accessibility' && payload.kind !== 'screen-recording' && payload.kind !== 'notifications')
    return response.json({ success: false, error: 'Invalid permission kind' }, 400)
  return response.json({ success: openMacPermissionSettings(payload.kind) })
})

route.get('/desk/permissions/app-info', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const info = resolveAppBundleInfo()
  return response.json({
    success: true,
    ...info,
    permissions: getDeskManager().snapshot().systemPermissions,
  })
})

route.post('/desk/permissions/reveal-app', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const result = revealAppInFinder()
  return response.json(result, result.success ? 200 : 400)
})

route.get('/desk/app-icon', () => {
  const asset = readAppIconAsset()
  return new Response(asset.body, {
    status: 200,
    headers: {
      'content-type': asset.contentType,
      'cache-control': 'public, max-age=86400',
    },
  })
})

route.post('/desk/relay/start', async (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const payload = await readBody(request)
  const rawPort = Number(payload.port ?? 4443)
  const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 4443
  const bindLan = payload.bindLan === true
  try {
    const localRelay = startLocalRelay(port, { bindLan })
    return response.json({
      success: true,
      localRelay,
      desk: getDeskManager().snapshot(),
    })
  }
  catch (error) {
    return response.json({
      success: false,
      error: error instanceof Error ? error.message : String(error),
      localRelay: getLocalRelayStatus(),
    }, 400)
  }
})

route.post('/desk/relay/stop', (request: Request) => {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  const localRelay = stopLocalRelay()
  return response.json({
    success: true,
    localRelay,
    desk: getDeskManager().snapshot(),
  })
})

async function handleSelfUpdate(request: Request, action: () => Promise<Record<string, unknown>>, routePath: string) {
  const denied = desktopGuard(request)
  if (denied)
    return denied
  try {
    const result = await action()
    return response.json({ success: true, ...result })
  }
  catch (error) {
    reportError(error, { route: routePath })
    return response.json({
      success: false,
      error: error instanceof Error ? error.message : 'Update service unavailable',
    }, 500)
  }
}

route.get('/self-update/status', (request: Request) =>
  handleSelfUpdate(request, () => selfUpdater.getStatus() as unknown as Promise<Record<string, unknown>>, '/api/self-update/status'))

route.post('/self-update/status', (request: Request) =>
  handleSelfUpdate(request, () => selfUpdater.getStatus() as unknown as Promise<Record<string, unknown>>, '/api/self-update/status'))

route.post('/self-update/check', (request: Request) =>
  handleSelfUpdate(request, () => selfUpdater.check() as unknown as Promise<Record<string, unknown>>, '/api/self-update/check'))

route.post('/self-update/install', (request: Request) =>
  handleSelfUpdate(request, () => selfUpdater.downloadAndInstall() as unknown as Promise<Record<string, unknown>>, '/api/self-update/install'))

route.post('/self-update/relaunch', (request: Request) =>
  handleSelfUpdate(request, () => selfUpdater.relaunch() as unknown as Promise<Record<string, unknown>>, '/api/self-update/relaunch'))
