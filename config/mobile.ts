import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'
import { env } from '@stacksjs/env'
import { withPairedMobileVersion } from '../app/Support/mobileRelease'
import pkg from '../package.json'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env
const mobileUrl = (envVars.MOBILE_URL || '').trim() || (env.APP_ENV === 'production' ? 'https://desk.localtunnel.dev' : 'http://localhost:3000')
const origin = new URL(mobileUrl).origin

const nativeScreens = {
  '/': 'Desk',
  '/address-book': 'AddressBook',
  '/settings': 'Settings',
} as const

const tabs = [
  { id: '/', title: 'Remote Desk', symbol: 'desktopcomputer' },
  { id: '/address-book', title: 'Address Book', symbol: 'book.closed' },
  { id: '/settings', title: 'Settings', symbol: 'gearshape' },
]

const crashReporting = {
  host: env.BUGHQ_HOST || 'https://bughq.org',
  environment: envVars.BUGHQ_MOBILE_ENVIRONMENT || 'production',
}

const remoteDeskMobile = {
  crashReporting,
  ios: {
    appName: 'Remote Desk',
    bundleId: envVars.IOS_BUNDLE_ID || 'com.stacksjs.remote-desk',
    version: pkg.version,
    buildNumber: envVars.IOS_BUILD_NUMBER || '1',
    deploymentTarget: '16.0',
    teamId: env.APPLE_TEAM_ID || '3JJRNQW6B7',
    testFlightGroups: ['Team'],
    crashReporting: { key: envVars.BUGHQ_IOS_KEY || undefined },
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    associatedDomains: ['applinks:desk.localtunnel.dev'],
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f4f6f7',
    backgroundColorDark: '#0b1016',
    tintColor: '#0f766e',
    appIcon: 'resources/assets/images/app-icon.png',
    splash: {
      accent: '#0f766e',
      size: 96,
      shape: 'rounded',
    },
    orientations: ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'],
    urlSchemes: ['remotedesk'],
    privacy: {
      tracking: false,
      collectedDataTypes: [],
      accessedApiTypes: [
        {
          type: 'NSPrivacyAccessedAPICategoryUserDefaults',
          reasons: ['CA92.1'],
        },
      ],
    },
    usageDescriptions: {
      NSCameraUsageDescription: 'Remote Desk uses the camera to scan a pairing QR code shown on your Mac.',
      NSLocalNetworkUsageDescription: 'Remote Desk connects directly to Macs on your local network for low-latency screen streaming.',
    },
    appShortcuts: [
      {
        id: 'connect',
        title: 'Connect to Computer',
        symbol: 'desktopcomputer',
        url: 'remotedesk:///',
        phrases: ['Connect to my computer in {app}'],
      },
      {
        id: 'address-book',
        title: 'Open Address Book',
        symbol: 'book.closed',
        url: 'remotedesk:///address-book',
        phrases: ['Open saved computers in {app}'],
      },
    ],
    capabilities: {
      haptics: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
      keepAwake: true,
      localNetwork: true,
      qrScanner: true,
      share: true,
    },
  },
  android: {
    appName: 'Remote Desk',
    packageName: envVars.ANDROID_PACKAGE_NAME || 'com.stacksjs.remotedesk',
    version: pkg.version,
    versionCode: 1,
    minSdk: 26,
    targetSdk: 35,
    crashReporting: { key: envVars.BUGHQ_ANDROID_KEY || undefined },
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    trustedOrigins: [...new Set(['https://desk.localtunnel.dev', origin])],
    appLinks: [{ host: 'desk.localtunnel.dev', paths: [{ pattern: '/connect' }, { pattern: '/pair' }] }],
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f4f6f7',
    backgroundColorDark: '#0b1016',
    appIcon: 'resources/assets/images/app-icon.png',
    splash: {
      accent: '#0f766e',
      size: 96,
      shape: 'rounded',
    },
    urlSchemes: ['remotedesk'],
    privacyPolicyUrl: 'https://desk.localtunnel.dev/privacy',
    capabilities: {
      haptics: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
      keepAwake: true,
      localNetwork: true,
      qrScanner: true,
      share: true,
    },
  },
} satisfies MobileConfig

export default withPairedMobileVersion(remoteDeskMobile, envVars)
