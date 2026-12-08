import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import type { CloudConfig } from '@stacksjs/types'

const SHARED_DATABASE = '/var/www/remote-desk-shared/database/stacks.sqlite'
const EXCLUDE = ['build', '.claude', '.env.prod', '.env.keys', 'storage/framework/mobile', 'storage/logs', 'storage/app']

export const tsCloud: TsCloudConfig = {
  project: {
    name: 'Near',
    slug: 'remote-desk',
    region: 'us-east-1',
  },

  stateDir: 'storage/cloud',

  cloud: {
    provider: 'hetzner',
    attachTo: 'stacks',
  },

  mode: 'server',

  environments: {
    production: {
      type: 'production',
      deployBranch: 'main',
      domain: 'near.stacksjs.com',
      variables: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
      },
    },
  },

  sites: {
    main: {
      root: '.',
      exclude: EXCLUDE,
      path: '/',
      domain: 'near.stacksjs.com',
      aliases: ['desk.localtunnel.dev'],
      start: 'bun node_modules/@stacksjs/buddy/dist/cli.js serve --port 3530',
      port: 3530,
      healthCheck: { path: '/' },
      preStart: [
        'bun install --frozen-lockfile',
        'mkdir -p /var/www/remote-desk-shared/database',
      ],
      env: {
        PORT: '3530',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_URL: 'https://near.stacksjs.com',
        API_URL: 'http://127.0.0.1:3531',
        PORT_API: '3531',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: SHARED_DATABASE,
      },
    },

    api: {
      root: '.',
      exclude: EXCLUDE,
      start: 'bun storage/framework/runtime/production/api.js',
      port: 3531,
      healthCheck: { path: '/api/health' },
      preStart: [
        'bun install --frozen-lockfile',
        'mkdir -p storage/framework/runtime/production /var/www/remote-desk-shared/database',
        'bun build --production --target=bun --packages=external node_modules/@stacksjs/actions/dist/serve/api.js --outfile storage/framework/runtime/production/api.js',
      ],
      env: {
        PORT: '3531',
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_URL: 'https://near.stacksjs.com',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: SHARED_DATABASE,
      },
    },

    relay: {
      root: '.',
      exclude: EXCLUDE,
      domain: 'relay.near.stacksjs.com',
      aliases: ['relay.desk.localtunnel.dev'],
      start: 'bun scripts/desk-relay.ts',
      port: 3532,
      healthCheck: { path: '/health' },
      preStart: [
        'bun install --frozen-lockfile',
      ],
      env: {
        PORT: '3532',
        HOST: '127.0.0.1',
        API_URL: 'http://127.0.0.1:3531',
        PORT_API: '3531',
        APP_ENV: 'production',
        NODE_ENV: 'production',
      },
    },
  },

  infrastructure: {
    dns: {
      provider: 'cloudflare',
      domain: 'stacksjs.com',
    },
  },
}

const config: CloudConfig = {}

export default config
