import type { DesktopConfig } from '@stacksjs/types'

/**
 * Desktop configuration for Remote Desk.
 *
 * - `webview`: Craft desktop window hosting the full STX app at `/app` with a
 *   tight, zero-waste 1060x660 default window and hidden macOS titlebar.
 * - `macos`: Native Craft AppKit host (`resources/native/Main.stx`) backed by
 *   the same loopback API agent (`routes/api.ts` + `app/Desktop/Agent.ts`).
 */
export default {
  macos: {
    appName: 'Remote Desk',
    bundleId: 'com.stacksjs.remote-desk',
    agent: true,
    nativeScreens: ['Main'],
    urlSchemes: ['remotedesk'],
    window: { width: 1060, height: 660, minWidth: 740, minHeight: 540 },
  },
  webview: {
    appName: 'Remote Desk',
    appId: 'com.stacksjs.remote-desk',
    description: 'Self-hosted remote desktop for macOS built with Stacks, STX, Craft, and ts-remote-desk.',
    urlSchemes: ['remotedesk'],
    window: {
      title: 'Remote Desk',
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
