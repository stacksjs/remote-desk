import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'
import { env } from '@stacksjs/env'

const mobileUrl = process.env.MOBILE_URL || (env.APP_ENV === 'production' ? 'https://remotedesk.stacksjs.org' : 'http://localhost:3000')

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

export default {
  ios: {
    appName: 'Remote Desk',
    bundleId: 'org.stacksjs.remote-desk',
    version: '0.1.0',
    buildNumber: '1',
    deploymentTarget: '16.0',
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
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
    orientations: ['portrait', 'landscape-left', 'landscape-right'],
    urlSchemes: ['remotedesk'],
    appShortcuts: [
      {
        id: 'connect',
        title: 'Connect to Mac',
        symbol: 'desktopcomputer',
        url: 'remotedesk:///',
        phrases: ['Connect to my Mac in {app}'],
      },
      {
        id: 'address-book',
        title: 'Open Address Book',
        symbol: 'book.closed',
        url: 'remotedesk:///address-book',
        phrases: ['Open saved Macs in {app}'],
      },
    ],
    capabilities: {
      haptics: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
      keepAwake: true,
      localNetwork: true,
    },
  },
  android: {
    appName: 'Remote Desk',
    packageName: 'org.stacksjs.remotedesk',
    version: '0.1.0',
    versionCode: 1,
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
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
    capabilities: {
      haptics: true,
      secureStorage: true,
      deepLinks: true,
      keepAwake: true,
      localNetwork: true,
    },
  },
} satisfies MobileConfig
