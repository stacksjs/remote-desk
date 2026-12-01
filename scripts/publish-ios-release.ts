import type { AppleArchiveExport, AppleBuildRun } from '../app/Support/iosRelease'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { AppStoreConnect, appStoreConnectCredentials, appStoreConnectToken } from '@stacksjs/buddy/app-store-connect'
import { print } from '@stacksjs/cli/output'
import { appleExportDownloadUrl, appleStoreExport, pairedAppleRun, safeArchiveEntries, verifyAppleReleaseIdentity } from '../app/Support/iosRelease'
import { androidReleasePlan, pendingMobileReleaseAssets } from '../app/Support/mobileRelease'
import mobile from '../config/mobile'

const root = process.cwd()
const tag = process.argv[2]
if (!tag)
  throw new Error('Pass the canonical mobile release tag, e.g. v0.1.0-build.1')

const plan = androidReleasePlan(root, tag)
const bundleId = mobile.ios?.bundleId || 'org.stacksjs.remote-desk'
const credentials = appStoreConnectCredentials()
if (!credentials)
  throw new Error('App Store Connect credentials are required to retrieve the signed IPA')

const api = await AppStoreConnect.connect(credentials)
const app = await api.appId(bundleId)
const command = (program: string, args: string[], input?: Buffer) =>
  execFileSync(program, args, { cwd: root, input, maxBuffer: 512 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })

async function get<T>(path: string): Promise<T[]> {
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    headers: { Authorization: `Bearer ${await appStoreConnectToken(credentials!)}` },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok)
    throw new Error(`Apple artifact request failed (${response.status})`)
  return (await response.json() as { data: T[] }).data
}

const products = await get<{ id: string }>(`/v1/ciProducts?filter[app]=${app}&limit=2`)
if (products.length !== 1)
  throw new Error(`Expected one Xcode Cloud product for ${bundleId}`)

const deadline = Date.now() + 45 * 60_000
let selected: { run: AppleBuildRun, artifact: AppleArchiveExport } | undefined
let reported = false
while (!selected && Date.now() < deadline) {
  const runs = await get<AppleBuildRun>(`/v1/ciProducts/${products[0]!.id}/buildRuns?sort=-number&limit=100`)
  const run = pairedAppleRun(runs, plan.build, plan.sourceCommit)
  if (run?.attributes.executionProgress === 'COMPLETE') {
    const actions = await get<{ id: string, attributes: { actionType: string, executionProgress: string, completionStatus: string } }>(`/v1/ciBuildRuns/${run.id}/actions?limit=100`)
    const artifacts: AppleArchiveExport[] = []
    for (const action of actions) {
      if (action.attributes.actionType === 'ARCHIVE' && action.attributes.completionStatus === 'SUCCEEDED')
        artifacts.push(...await get<AppleArchiveExport>(`/v1/ciBuildActions/${action.id}/artifacts?limit=100`))
    }
    const artifact = appleStoreExport(artifacts)
    if (artifact)
      selected = { run, artifact }
  }
  if (!selected) {
    if (!reported) {
      print(`Waiting for Xcode Cloud signed App Store IPA for ${tag}.`)
      reported = true
    }
    await Bun.sleep(30_000)
  }
}
if (!selected)
  throw new Error(`Apple export is not ready; resume with bun scripts/publish-ios-release.ts ${tag}`)

const temporary = mkdtempSync(join(tmpdir(), 'desk-apple-export-'))
try {
  const archive = join(temporary, 'export.zip')
  const response = await fetch(appleExportDownloadUrl(selected.artifact.attributes.downloadUrl), { signal: AbortSignal.timeout(120_000) })
  if (!response.ok)
    throw new Error(`Apple export download failed (${response.status})`)
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength !== selected.artifact.attributes.fileSize)
    throw new Error('Apple export download size differs from its receipt')
  await Bun.write(archive, bytes)

  const candidates = safeArchiveEntries(command('unzip', ['-Z1', archive]).toString()).filter(entry => entry.endsWith('.ipa'))
  if (candidates.length !== 1)
    throw new Error('Expected exactly one IPA in the App Store export')

  const ipa = join(temporary, 'release.ipa')
  await Bun.write(ipa, command('unzip', ['-p', archive, candidates[0]!]))
  const entries = safeArchiveEntries(command('unzip', ['-Z1', ipa]).toString())
  const infos = entries.filter(entry => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry))
  if (infos.length !== 1 || /^l/m.test(command('zipinfo', ['-l', ipa]).toString()))
    throw new Error('Unexpected IPA bundle layout')

  const bundle = infos[0]!.slice(0, -'/Info.plist'.length)
  command('unzip', ['-q', ipa, 'Payload/*', '-d', temporary])
  const application = join(temporary, bundle)
  command('codesign', ['--verify', '--deep', '--strict', application])
  const plist = (data: Uint8Array) => JSON.parse(command('plutil', ['-convert', 'json', '-o', '-', '-'], Buffer.from(data)).toString())
  const info = plist(await Bun.file(join(application, 'Info.plist')).bytes())
  const entitlements = plist(command('codesign', ['-d', '--entitlements', ':-', application]))
  const profileData = command('security', ['cms', '-D', '-i', join(application, 'embedded.mobileprovision')])
  command('plutil', ['-lint', '-'], profileData)
  const profile: Record<string, unknown> = {}
  for (const key of ['ProvisionedDevices', 'ProvisionsAllDevices']) {
    try {
      profile[key] = command('plutil', ['-extract', key, key === 'ProvisionedDevices' ? 'xml1' : 'raw', '-o', '-', '-'], profileData).toString().trim() === 'true'
    }
    catch {}
  }
  verifyAppleReleaseIdentity(info, entitlements, profile, plan, mobile.ios!.teamId!, bundleId)

  const sources = entries.filter(entry => entry.startsWith(`${bundle}/dist/`) && /\.(?:js|json)$/.test(entry))
  if (!sources.length)
    throw new Error('The IPA contains no compiled native sources')
  for (const source of sources) {
    const raw = await Bun.file(join(temporary, source)).bytes()
    const text = (raw[0] === 0x1F && raw[1] === 0x8B ? gunzipSync(raw) : Buffer.from(raw)).toString()
    if (/x25519-private:|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(text))
      throw new Error('Private signing material appeared in native client assets')
  }

  const output = join(root, 'build/ios')
  mkdirSync(output, { recursive: true })
  const name = `remote-desk-${plan.version}-build.${plan.build}.ipa`
  const ipaBytes = await Bun.file(ipa).arrayBuffer()
  await Bun.write(join(output, name), ipaBytes)
  const sha256 = new Bun.CryptoHasher('sha256').update(ipaBytes).digest('hex')
  const receiptName = name.replace(/\.ipa$/, '-ios.json')
  await Bun.write(join(output, receiptName), `${JSON.stringify({
    ...plan,
    xcodeCloudRun: selected.run.id,
    appleArtifact: selected.artifact.id,
    distribution: 'app-store',
    artifacts: [{ name, sha256, bytes: ipaBytes.byteLength }],
  }, null, 2)}\n`)

  if (!process.argv.includes('--check')) {
    const published = JSON.parse(command('gh', ['release', 'view', tag, '--json', 'tagName,isDraft,assets']).toString())
    if (published.tagName !== tag || published.isDraft)
      throw new Error('The canonical release is unavailable')
    const local = [
      { name, sha256 },
      { name: receiptName, sha256: new Bun.CryptoHasher('sha256').update(await Bun.file(join(output, receiptName)).arrayBuffer()).digest('hex') },
    ]
    const missing = pendingMobileReleaseAssets(local, published.assets || [])
    if (missing.length)
      command('gh', ['release', 'upload', tag, ...missing.map(file => join(output, file))])
  }
  print(`Verified App Store IPA ${plan.version} (${plan.build}) for ${tag}.`)
}
finally {
  rmSync(temporary, { recursive: true, force: true })
}
