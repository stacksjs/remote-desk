import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { print } from '@stacksjs/cli/output'
import { androidSigningValue, withAndroidReleaseSigning } from '../app/Support/androidSigning'
import { androidReleasePlan, mobileReleaseComponents, withPairedMobileVersion } from '../app/Support/mobileRelease'
import pkg from '../package.json'

const root = process.cwd()
const componentEnv = mobileReleaseComponents(root, process.env)
const { values: flags, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: {
    version: { type: 'string' },
    build: { type: 'string' },
    check: { type: 'boolean', default: false },
  },
  allowPositionals: true,
})

const directVersion = flags.version
const directBuild = flags.build !== undefined ? Number(flags.build) : undefined
const requested = positionals[0]

const release = requested
  ? androidReleasePlan(root, requested)
  : {
      iosTag: `v${directVersion || pkg.version}-build.${directBuild || 1}`,
      version: directVersion || pkg.version,
      build: Number.isInteger(directBuild) && (directBuild as number) > 0 ? (directBuild as number) : 1,
      sourceCommit: Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root }).stdout.toString().trim(),
      lockSha256: new Bun.CryptoHasher('sha256').update(await Bun.file(join(root, 'bun.lock')).arrayBuffer()).digest('hex'),
    }

const number = release.build
const paired = withPairedMobileVersion({ ios: { version: release.version, buildNumber: String(number) }, android: {} }, process.env)
if (paired.ios.version !== release.version || paired.android.versionCode !== number)
  throw new Error('Environment overrides do not match the release identity')

if (flags.check) {
  print(JSON.stringify(release, null, 2))
  process.exit(0)
}

const android = join(root, 'storage/framework/mobile/android')
await withAndroidReleaseSigning(root, async (signingEnv) => {
  const env: Record<string, string | undefined> = {
    ...signingEnv,
    NODE_ENV: componentEnv.NODE_ENV,
    APP_ENV: componentEnv.APP_ENV,
    STX_COMPONENTS_DIR: componentEnv.STX_COMPONENTS_DIR,
    ANDROID_VERSION_CODE: String(number),
    IOS_BUILD_NUMBER: String(number),
    MOBILE_BUILD_NUMBER: String(number),
    ANDROID_APP_VERSION: release.version,
    IOS_APP_VERSION: release.version,
    MOBILE_APP_VERSION: release.version,
    GRADLE_OPTS: `${signingEnv.GRADLE_OPTS || ''} -Dorg.gradle.configuration-cache=false -Dorg.gradle.daemon=false`.trim(),
  }

  async function run(command: string[], cwd = root, capture = false, mergeStderr = false): Promise<string> {
    const child = Bun.spawn(command, { cwd, env, stdout: capture ? 'pipe' : 'inherit', stderr: capture ? 'pipe' : 'inherit' })
    const [stdout, stderr] = capture ? await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]) : ['', '']
    if (await child.exited !== 0)
      throw new Error(`Android release step failed: ${command[0]}${stderr ? `\n${stderr.trim()}` : ''}`)
    return mergeStderr ? `${stdout}\n${stderr}` : stdout
  }

  await run(['./buddy', 'build:android', '--bundle'])
  const generated = await Bun.file(join(android, 'craft.config.json')).json()
  if (generated.version !== release.version || generated.versionCode !== number)
    throw new Error('The generated Android identity differs from the release identity')

  const manifest = await Bun.file(join(android, 'app/src/main/AndroidManifest.xml')).text()
  if (!generated.appLinks?.some((link: { host?: string }) => link.host === 'desk.localtunnel.dev') || !manifest.includes('android:autoVerify="true"') || !manifest.includes('android:host="desk.localtunnel.dev"'))
    throw new Error('Generated Android manifest is missing verified App Links for desk.localtunnel.dev')

  await run(['./gradlew', 'assembleRelease', '--no-daemon', '--no-configuration-cache'], android)
  const apk = join(android, 'app/build/outputs/apk/release/app-release.apk')
  const aab = join(android, 'app/build/outputs/bundle/release/app-release.aab')
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk')
  const tools = readdirSync(join(sdk, 'build-tools')).filter(value => /^\d+\.\d+\.\d+$/.test(value)).sort((a, b) => Bun.semver.order(b, a))[0]
  if (!tools)
    throw new Error('Android build-tools with apksigner are required')

  const badging = await run([join(sdk, 'build-tools', tools, 'aapt2'), 'dump', 'badging', apk], root, true)
  if (!badging.includes(`versionCode='${number}'`) || !badging.includes(`versionName='${release.version}'`))
    throw new Error('Compiled APK identity differs from the release identity')

  const certificate = await run([join(sdk, 'build-tools', tools, 'apksigner'), 'verify', '--verbose', '--print-certs', apk], root, true, true)
  const rawDigest = /certificate SHA-256 digest:\s*([a-f0-9:]{64,95})/i.exec(certificate)?.[1]?.replace(/:/g, '')
  const fingerprint = rawDigest?.match(/../g)?.join(':').toUpperCase()
  const expected = androidSigningValue(root, 'ANDROID_APP_LINKS_SHA256').trim().toUpperCase()
  const statements = await Bun.file(join(root, 'public/.well-known/assetlinks.json')).json()
  const declared = statements.find((entry: { target?: { package_name?: string, sha256_cert_fingerprints?: string[] } }) => entry.target?.package_name === 'com.stacksjs.remotedesk')?.target?.sha256_cert_fingerprints
  if (!fingerprint || fingerprint !== expected || !declared?.includes(fingerprint))
    throw new Error(`APK signing certificate (${fingerprint || 'unparsed'} via build-tools/${tools}) does not match expected (${expected}) or public/.well-known/assetlinks.json (${JSON.stringify(declared)}).\napksigner output:\n${certificate.trim().slice(0, 800)}`)

  const jar = await run(['jarsigner', '-verify', aab], root, true)
  if (!jar.includes('jar verified.'))
    throw new Error('The Android App Bundle is not signed')

  const privateValues = [androidSigningValue(root, 'ANDROID_RELEASE_KEYSTORE_BASE64'), androidSigningValue(root, 'ANDROID_RELEASE_KEYSTORE_PASSWORD')]
  const shipped = (await run(['unzip', '-Z1', apk], root, true)).split('\n')
    .filter(entry => entry === 'assets/native-screen.js' || (entry.startsWith('assets/native-screens/') && /\.(?:js|json)$/.test(entry)))
  if (!shipped.length)
    throw new Error('The APK carries no native screens')

  for (const asset of ['assets/craft.config.json', ...shipped]) {
    const extracted = Bun.spawnSync(['unzip', '-p', apk, asset], { stdout: 'pipe', stderr: 'pipe' })
    if (extracted.exitCode !== 0)
      throw new Error('Could not inspect native asset')
    const bytes = extracted.stdout
    const body = (bytes[0] === 0x1F && bytes[1] === 0x8B ? gunzipSync(bytes) : bytes).toString('utf8')
    if (privateValues.some(value => body.includes(value)) || /x25519-private:|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(body))
      throw new Error('Signing material appeared in native client assets')
  }

  const output = join(root, 'build/android')
  mkdirSync(output, { recursive: true })
  const artifacts: Array<{ name: string, sha256: string }> = []
  for (const [source, extension] of [[apk, 'apk'], [aab, 'aab']] as const) {
    const destination = join(output, `remote-desk-${generated.version}-build.${number}.${extension}`)
    copyFileSync(source, destination)
    artifacts.push({
      name: destination.slice(output.length + 1),
      sha256: new Bun.CryptoHasher('sha256').update(await Bun.file(destination).arrayBuffer()).digest('hex'),
    })
    print(`Verified signed Android artifact: ${destination}`)
  }

  await Bun.write(join(output, `remote-desk-${release.version}-build.${number}.json`), `${JSON.stringify({ ...release, artifacts }, null, 2)}\n`)
  print(`Release certificate matches website App Links: ${fingerprint}`)
})
