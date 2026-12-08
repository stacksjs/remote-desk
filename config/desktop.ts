import type { DesktopConfig } from '@stacksjs/types'

/**
 * Desktop configuration for Near (keeps `com.stacksjs.remote-desk` bundle ID
 * for seamless macOS updater and keychain continuity).
 *
 * - `webview`: Craft desktop window hosting the full STX app at `/app` with a
 *   tight, zero-waste 1060x660 default window and hidden macOS titlebar.
 * - `macos`: Native Craft AppKit host (`resources/native/Main.stx`) backed by
 *   the same loopback API agent (`routes/api.ts` + `app/Desktop/Agent.ts`).
 */
export default {
  macos: {
    appName: 'Near',
    bundleId: 'com.stacksjs.remote-desk',
    agent: true,
    nativeScreens: ['Main'],
    urlSchemes: ['near', 'remotedesk'],
    window: { width: 1060, height: 660, minWidth: 740, minHeight: 540 },
  },
  webview: {
    appName: 'Near',
    appId: 'com.stacksjs.remote-desk',
    description: 'Near — calm, native screen sharing, pair collaboration, and personal Mac control for macOS.',
    urlSchemes: ['near', 'remotedesk'],
    window: {
      title: 'Near',
      width: 1060,
      height: 660,
      titlebarHidden: true,
    },
    agent: {
      startPath: '/app',
      appRoutes: true,
      views: 'resources/views',
      components: ['resources/components'],
    },
    macos: {
      bundleId: 'com.stacksjs.remote-desk',
      minimumSystemVersion: '13.0',
      category: 'public.app-category.utilities',
    },
  },
} satisfies DesktopConfig
