import type { DeskInputEvent, DeskPermissions, DeskQuality } from 'ts-remote-desk'
import { response, route } from '@stacksjs/router'
import { renderSVG } from 'uqr'
import {
  ensureLocalRelayIfLoopback,
  getDeskManager,
  getLocalRelayStatus,
  startLocalRelay,
  stopLocalRelay,
} from '../app/Support/desk-service'
import { selfUpdater } from '../app/Support/self-update'

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json()
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  }
  catch {
    return {}
  }
}

route.get('/health', () => response.json({ ok: true, app: 'Remote Desk' }))

route.post('/desk/status', () => {
  const manager = getDeskManager()
  return response.json({
    success: true,
    desk: manager.snapshot(),
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/qr', () => {
  const snap = getDeskManager().snapshot()
  const params = new URLSearchParams()
  if (snap.relayUrl) params.set('relay', snap.relayUrl)
  if (snap.alias) params.set('name', snap.alias)
  const url = `remotedesk://connect/${snap.deskId}?${params.toString()}`
  return response.json({
    success: true,
    url,
    svg: renderSVG(url, { border: 1 }),
  })
})

route.post('/desk/frame', () => {
  const manager = getDeskManager()
  return response.json({
    success: true,
    frame: manager.getLatestFrame(),
    session: manager.snapshot().session,
  })
})

route.post('/desk/config', async (request: Request) => {
  const payload = await readBody(request)
  const manager = getDeskManager()
  return response.json({
    success: true,
    desk: manager.updateConfig(payload as Parameters<typeof manager.updateConfig>[0]),
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/pin', async (request: Request) => {
  const payload = await readBody(request)
  const pin = typeof payload.pin === 'string' ? payload.pin : null
  return response.json({
    success: true,
    desk: getDeskManager().setUnattendedPin(pin),
  })
})

route.post('/desk/host/start', async () => {
  ensureLocalRelayIfLoopback()
  const result = await getDeskManager().startHosting()
  return response.json({
    ...result,
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/host/stop', () => {
  return response.json({
    success: true,
    desk: getDeskManager().stopHosting(),
    localRelay: getLocalRelayStatus(),
  })
})

route.post('/desk/incoming/respond', async (request: Request) => {
  const payload = await readBody(request)
  return response.json({
    success: true,
    desk: getDeskManager().respondToIncoming({
      requestId: String(payload.requestId || ''),
      accept: payload.accept === true,
      viewOnly: payload.viewOnly === true,
      permissions: payload.permissions as Partial<DeskPermissions> | undefined,
    }),
  })
})

route.post('/desk/connect', async (request: Request) => {
  const payload = await readBody(request)
  return response.json(await getDeskManager().connect({
    targetDeskId: String(payload.targetDeskId || ''),
    pin: typeof payload.pin === 'string' ? payload.pin : undefined,
    relayUrl: typeof payload.relayUrl === 'string' ? payload.relayUrl : undefined,
    viewOnly: payload.viewOnly === true,
  }))
})

route.post('/desk/disconnect', () => {
  return response.json({
    success: true,
    desk: getDeskManager().disconnectSession(),
  })
})

route.post('/desk/input', async (request: Request) => {
  const payload = await readBody(request)
  const ok = payload.event ? getDeskManager().sendInput(payload.event as DeskInputEvent) : false
  return response.json({ success: ok })
})

route.post('/desk/quality', async (request: Request) => {
  const payload = await readBody(request)
  const quality = payload.quality
  if (typeof quality !== 'string')
    return response.json({ success: false, error: 'Missing quality' }, 400)
  return response.json({
    success: true,
    desk: getDeskManager().setSessionQuality(quality as DeskQuality),
  })
})

route.post('/desk/clipboard', async (request: Request) => {
  const payload = await readBody(request)
  return response.json(getDeskManager().pushClipboard(typeof payload.text === 'string' ? payload.text : undefined))
})

route.post('/desk/file', async (request: Request) => {
  const payload = await readBody(request)
  if (typeof payload.filename !== 'string' || typeof payload.base64 !== 'string')
    return response.json({ success: false, error: 'Missing filename or base64 data' }, 400)
  const manager = getDeskManager()
  return response.json({
    ...manager.sendFile(payload.filename, payload.base64),
    desk: manager.snapshot(),
  })
})

route.post('/desk/address/upsert', async (request: Request) => {
  const payload = await readBody(request)
  const manager = getDeskManager()
  return response.json(manager.upsertAddress(payload as Parameters<typeof manager.upsertAddress>[0]))
})

route.post('/desk/address/remove', async (request: Request) => {
  const payload = await readBody(request)
  const id = payload.id
  if (typeof id !== 'string')
    return response.json({ success: false, error: 'Missing Desk ID' }, 400)
  return response.json({
    success: true,
    addressBook: getDeskManager().removeAddress(id),
  })
})

route.post('/desk/permissions/open', async (request: Request) => {
  const payload = await readBody(request)
  const kind = payload.kind === 'accessibility' ? 'accessibility' : 'screen-recording'
  return response.json({ success: getDeskManager().openPermission(kind) })
})

route.post('/desk/relay/start', async (request: Request) => {
  const payload = await readBody(request)
  const rawPort = Number(payload.port ?? 4443)
  const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 4443
  try {
    const localRelay = startLocalRelay(port)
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

route.post('/desk/relay/stop', () => {
  const localRelay = stopLocalRelay()
  return response.json({
    success: true,
    localRelay,
    desk: getDeskManager().snapshot(),
  })
})

route.post('/self-update/status', async () => {
  return response.json({ success: true, ...(await selfUpdater.getStatus()) })
})

route.post('/self-update/check', async () => {
  return response.json({ success: true, ...(await selfUpdater.check()) })
})

route.post('/self-update/install', async () => {
  return response.json({ success: true, ...(await selfUpdater.downloadAndInstall()) })
})

route.post('/self-update/relaunch', async () => {
  return response.json({ success: true, ...(await selfUpdater.relaunch()) })
})
