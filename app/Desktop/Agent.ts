import { response, route } from '@stacksjs/router'
import { getDeskManager, getLocalRelayStatus } from '../Support/desk-service'

/**
 * Desktop-only routes served on 127.0.0.1 inside the Mac app bundle.
 */
route.get('/api/desktop/status', () => {
  const snap = getDeskManager().snapshot()
  return response.json({
    app: 'Remote Desk',
    ok: true,
    deskId: snap.formattedDeskId,
    alias: snap.alias,
    hosting: snap.hosting,
    sessionState: snap.session.state,
    localRelay: getLocalRelayStatus(),
  })
})
