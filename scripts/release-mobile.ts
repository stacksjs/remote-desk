import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { print } from '@stacksjs/cli/output'
import { androidSigningValue } from '../app/Support/androidSigning'
import { androidReleasePlan, mobileReleaseComponents, pendingMobileReleaseAssets } from '../app/Support/mobileRelease'

const root = process.cwd()
const args = process.argv.slice(2)
const resumeIndex = args.indexOf('--android-only')
const resumeTag = resumeIndex === -1 ? undefined : args[resumeIndex + 1]
const dryRun = args.includes('--dry-run')

if (args.includes('--help')) {
  print('bun run release:mobile [--dry-run] [--notes "What to test"]\nbun run release:mobile --android-only v0.1.0-build.1 [--dry-run]')
  process.exit(0)
}

const releaseEnv = mobileReleaseComponents(root, process.env)
if (resumeIndex !== -1 && (!resumeTag || resumeTag.startsWith('--')))
  throw new Error('--android-only requires the exact iOS release tag')

const git = (...values: string[]) => execFileSync('git', values, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
async function run(command: string[]) {
  const child = Bun.spawn(command, { cwd: root, env: releaseEnv, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
  if (await child.exited !== 0)
    throw new Error(`Paired mobile release stopped at ${command[0]}; resume with --android-only <tag>`)
}

let tag = resumeTag
if (!tag) {
  for (const name of ['APP_STORE_CONNECT_KEY_ID', 'APP_STORE_CONNECT_ISSUER_ID']) {
    if (!process.env[name])
      throw new Error(`Paired releases require ${name} to allocate the TestFlight build number`)
  }
  if (!process.env.APP_STORE_CONNECT_PRIVATE_KEY && !process.env.APP_STORE_CONNECT_PRIVATE_KEY_PATH)
    throw new Error('Paired releases require an App Store Connect private key')
  await run([process.execPath, join(import.meta.dir, 'check-observability.ts'), '--mobile'])
  if (!dryRun) {
    for (const name of ['ANDROID_RELEASE_KEYSTORE_BASE64', 'ANDROID_RELEASE_KEYSTORE_PASSWORD', 'ANDROID_RELEASE_KEY_ALIAS', 'ANDROID_APP_LINKS_SHA256'])
      androidSigningValue(root, name)
  }
  const before = new Set(git('tag', '--list', 'v*-build.*').split('\n'))
  await run(['./buddy', 'release:ios', ...args.filter(value => value !== '--no-testflight-notes')])
  if (dryRun) {
    print('Android will use the exact iOS tag, build number, and source commit selected above. No build was started.')
    process.exit(0)
  }
  const created = git('tag', '--points-at', 'HEAD', '--list', 'v*-build.*').split('\n').filter(value => value && !before.has(value))
  if (created.length !== 1)
    throw new Error('Cannot identify one newly created iOS release tag')
  tag = created[0]!
}

const plan = androidReleasePlan(root, tag)
if (dryRun) {
  await run([process.execPath, 'scripts/build-android-release.ts', plan.iosTag, '--check'])
  print(`Would attach Android assets to ${plan.iosTag} from ${plan.sourceCommit}.`)
  process.exit(0)
}

await run([process.execPath, 'scripts/build-android-release.ts', plan.iosTag])
const output = join(root, 'build/android')
const prefix = `remote-desk-${plan.version}-build.${plan.build}`
const receipt = await Bun.file(join(output, `${prefix}.json`)).json()
if (receipt.sourceCommit !== plan.sourceCommit || receipt.lockSha256 !== plan.lockSha256 || receipt.iosTag !== plan.iosTag)
  throw new Error('The signed Android receipt does not match the paired iOS release')

const published = JSON.parse(execFileSync('gh', ['release', 'view', plan.iosTag, '--json', 'tagName,isDraft,body,assets'], { cwd: root, encoding: 'utf8' }))
if (published.tagName !== plan.iosTag || published.isDraft)
  throw new Error('The canonical mobile release is unavailable')

const files = [`${prefix}.apk`, `${prefix}.aab`, `${prefix}.json`]
const local = await Promise.all(files.map(async name => ({
  name,
  sha256: new Bun.CryptoHasher('sha256').update(await Bun.file(join(output, name)).arrayBuffer()).digest('hex'),
})))
const missing = pendingMobileReleaseAssets(local, published.assets || [])
if (missing.length)
  await run(['gh', 'release', 'upload', plan.iosTag, ...missing.map(name => join(output, name))])

await run([process.execPath, 'scripts/publish-ios-release.ts', plan.iosTag])
print(`Published paired iOS IPA and Android APK/AAB for ${plan.iosTag}.`)
