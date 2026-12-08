import { response, route } from '@stacksjs/router'
import { checkDesktopRequest } from '../Support/desk-security'
import { getDeskManager, getLocalRelayStatus } from '../Support/desk-service'

/**
 * Desktop-only routes served on 127.0.0.1 inside the Mac app bundle.
 */
route.get('/api/desktop/status', (request: Request) => {
  const guard = checkDesktopRequest(request)
  if (!guard.allowed)
    return response.json({ ok: false, error: guard.error }, guard.status || 403)

  const snap = getDeskManager().snapshot()
  return response.json({
    app: 'Remote Desk',
    ok: true,
    deskId: snap.formattedDeskId,
    alias: snap.alias,
    hosting: snap.hosting,
    sessionState: snap.session.state,
    incomingRequest: snap.incomingRequest,
    localRelay: getLocalRelayStatus(),
  })
})
