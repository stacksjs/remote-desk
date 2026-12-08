import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'
import { env } from '@stacksjs/env'
import { withPairedMobileVersion } from '../app/Support/mobileRelease'
import pkg from '../package.json'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env
const mobileUrl = (envVars.MOBILE_URL || '').trim() || (env.APP_ENV === 'production' ? 'https://near.stacksjs.com' : 'http://localhost:3000')
const origin = new URL(mobileUrl).origin

const nativeScreens = {
  '/': 'Desk',
  '/address-book': 'AddressBook',
  '/settings': 'Settings',
} as const

const tabs = [
  { id: '/', title: 'Near', symbol: 'desktopcomputer' },
  { id: '/address-book', title: 'Macs', symbol: 'macbook.and.iphone' },
  { id: '/settings', title: 'Settings', symbol: 'gearshape' },
]

const crashReporting = {
  host: env.BUGHQ_HOST || 'https://bughq.org',
  environment: envVars.BUGHQ_MOBILE_ENVIRONMENT || 'production',
}

const remoteDeskMobile = {
  crashReporting,
  ios: {
    appName: 'Near',
    bundleId: envVars.IOS_BUNDLE_ID || 'com.stacksjs.remote-desk',
    version: pkg.version,
    buildNumber: envVars.IOS_BUILD_NUMBER || '1',
    deploymentTarget: '16.0',
    teamId: env.APPLE_TEAM_ID || '3JJRNQW6B7',
    testFlightGroups: ['Internal Testers'],
    crashReporting: { key: envVars.BUGHQ_IOS_KEY || undefined },
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    associatedDomains: [
      'applinks:near.stacksjs.com',
      'applinks:getnear.org',
      'applinks:desk.localtunnel.dev',
    ],
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f5f5f2',
    backgroundColorDark: '#0b0e11',
    tintColor: '#0d9488',
    appIcon: 'resources/assets/images/app-icon.png',
    splash: {
      accent: '#0d9488',
      size: 96,
      shape: 'rounded',
    },
    orientations: ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'],
    urlSchemes: ['near', 'remotedesk'],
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
      NSCameraUsageDescription: 'Near uses the camera to scan a pairing QR code shown on your Mac.',
      NSLocalNetworkUsageDescription: 'Near connects directly to Macs on your local network for low-latency screen streaming.',
      NSFaceIDUsageDescription: 'Near uses Face ID to unlock saved unattended access PINs for your Macs.',
    },
    appShortcuts: [
      {
        id: 'connect',
        title: 'Connect to Desktop',
        symbol: 'desktopcomputer',
        url: 'near:///',
        phrases: ['Connect to my desktop in {app}', 'Open {app}'],
      },
      {
        id: 'address-book',
        title: 'Open Saved Computers',
        symbol: 'list.bullet.rectangle',
        url: 'near:///address-book',
        phrases: ['Open saved computers in {app}'],
      },
    ],
    capabilities: {
      haptics: true,
      secureStorage: true,
      biometric: true,
      clipboard: true,
      deepLinks: true,
      keepAwake: true,
      localNetwork: true,
      qrScanner: true,
      share: true,
    },
  },
  android: {
    appName: 'Near',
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
    trustedOrigins: [...new Set(['https://near.stacksjs.com', 'https://getnear.org', 'https://desk.localtunnel.dev', origin])],
    appLinks: [
      { host: 'near.stacksjs.com', paths: [{ pattern: '/connect' }, { pattern: '/pair' }, { pattern: '/join' }] },
      { host: 'getnear.org', paths: [{ pattern: '/connect' }, { pattern: '/pair' }, { pattern: '/join' }] },
      { host: 'desk.localtunnel.dev', paths: [{ pattern: '/connect' }, { pattern: '/pair' }, { pattern: '/join' }] },
    ],
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f5f5f2',
    backgroundColorDark: '#0b0e11',
    appIcon: 'resources/assets/images/app-icon.png',
    splash: {
      accent: '#0d9488',
      size: 96,
      shape: 'rounded',
    },
    urlSchemes: ['near', 'remotedesk'],
    privacyPolicyUrl: 'https://near.stacksjs.com/privacy',
    capabilities: {
      haptics: true,
      secureStorage: true,
      biometric: true,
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
