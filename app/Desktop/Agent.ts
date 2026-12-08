import { response, route } from '@stacksjs/router'
import { checkDesktopRequest } from '../Support/desk-security'
import { getDeskManager, getLocalRelayStatus, setPendingDeepLink } from '../Support/desk-service'

/**
 * Desktop-only routes served on 127.0.0.1 inside the Mac app bundle.
 */
route.get('/api/desktop/status', (request: Request) => {
  const guard = checkDesktopRequest(request)
  if (!guard.allowed)
    return response.json({ ok: false, error: guard.error }, guard.status || 403)

  const snap = getDeskManager().snapshot()
  return response.json({
    app: 'Near',
    ok: true,
    deskId: snap.formattedDeskId,
    alias: snap.alias,
    hosting: snap.hosting,
    sessionState: snap.session.state,
    incomingRequest: snap.incomingRequest,
    localRelay: getLocalRelayStatus(),
  })
})

/**
 * Webview desktop lifecycle hooks (handled by `@stacksjs/desktop` launcher):
 * captures `near://` and legacy `remotedesk://` URLs on first launch and
 * second-instance handoffs so the app immediately opens and pre-fills the
 * target Near ID, room, or relay.
 */
export default {
  start(context: { launch?: { url?: string } }) {
    if (context?.launch?.url)
      setPendingDeepLink(context.launch.url)
  },
  secondInstance(launch: { url?: string }) {
    if (launch?.url)
      setPendingDeepLink(launch.url)
  },
}
