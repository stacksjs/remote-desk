import process from 'node:process'
import { env, requireEnv } from '@stacksjs/env'

// Run before starting a production release so missing HQ ingest keys fail early.
const isMobile = process.argv.includes('--mobile')
const keys = isMobile
  ? (['BUGHQ_IOS_KEY', 'BUGHQ_ANDROID_KEY'] as const)
  : (['BUGHQ_KEY', 'LOGHQ_KEY', 'ANALYTICSHQ_SITE_ID', 'COMMSHQ_KEY'] as const)

requireEnv(keys)
for (const key of keys) {
  if (!String(env[key] || '').trim())
    throw new Error(`${key} is required for production observability. Configure it in .env.production before releasing.`)
}
