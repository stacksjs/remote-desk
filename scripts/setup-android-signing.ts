import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { print } from '@stacksjs/cli/output'
import { ensureAndroidReleaseSigning } from '../app/Support/androidSigning'

const root = process.cwd()
const fingerprint = await ensureAndroidReleaseSigning(root)
const wellKnownDir = join(root, 'public/.well-known')
mkdirSync(wellKnownDir, { recursive: true })

const assetLinks = [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'org.stacksjs.remotedesk',
      sha256_cert_fingerprints: [fingerprint],
    },
  },
]

const aasa = {
  applinks: {
    details: [
      {
        appIDs: ['3JJRNQW6B7.org.stacksjs.remote-desk'],
        components: [
          { '/': '/connect*' },
          { '/': '/pair*' },
        ],
      },
    ],
  },
}

await Bun.write(join(wellKnownDir, 'assetlinks.json'), `${JSON.stringify(assetLinks, null, 2)}\n`)
await Bun.write(join(wellKnownDir, 'apple-app-site-association'), `${JSON.stringify(aasa, null, 2)}\n`)
print('Android release identity saved and verified in encrypted .env.prod; private key remains in ignored .env.keys.')
print(`Public certificate SHA-256: ${fingerprint}`)
