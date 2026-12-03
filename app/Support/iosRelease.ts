export interface AppleBuildRun {
  id: string
  attributes: { number: number, sourceCommit?: { commitSha?: string }, executionProgress: string, completionStatus?: string }
}

export interface AppleArchiveExport {
  id: string
  attributes: { fileType: string, fileName: string, fileSize: number, downloadUrl?: string }
}

/** A store counter alone is insufficient: the export must come from our tagged commit. */
export function pairedAppleRun(runs: AppleBuildRun[], build: number, sourceCommit: string): AppleBuildRun | undefined {
  const matching = runs.filter(run => run.attributes.number === build)
  if (matching.length > 1 || matching.some(run => run.attributes.sourceCommit?.commitSha !== sourceCommit))
    throw new Error('Xcode Cloud source does not match the canonical release')
  const run = matching[0]
  if (run?.attributes.executionProgress === 'COMPLETE' && run.attributes.completionStatus !== 'SUCCEEDED')
    throw new Error('The paired Xcode Cloud build did not succeed')
  return run
}

/** Publish the App Store export only; development/ad-hoc profiles contain device identifiers. */
export function appleStoreExport(artifacts: AppleArchiveExport[]): AppleArchiveExport | undefined {
  const exports = artifacts.filter(item => item.attributes.fileType === 'ARCHIVE_EXPORT' && / app-store\.zip$/.test(item.attributes.fileName))
  if (exports.length > 1)
    throw new Error('Apple returned ambiguous App Store exports')
  const artifact = exports[0]
  if (artifact && (!Number.isSafeInteger(artifact.attributes.fileSize) || artifact.attributes.fileSize <= 0 || artifact.attributes.fileSize > 512 * 1024 * 1024))
    throw new Error('Apple export size is invalid')
  return artifact
}

export function appleExportDownloadUrl(value: string | undefined): string {
  const url = value ? new URL(value) : undefined
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !['.icloud-content.com', '.apple.com'].some(suffix => url.hostname.endsWith(suffix)))
    throw new Error('Apple export download host is invalid')
  return url.href
}

export function safeArchiveEntries(list: string): string[] {
  const entries = list.trim().split('\n').filter(Boolean)
  if (!entries.length || entries.some(entry => entry.startsWith('/') || entry.includes('\\') || entry.split('/').some(part => part === '..' || part === '.')))
    throw new Error('Unsafe release archive path')
  return entries
}

export function verifyAppleReleaseIdentity(
  info: Record<string, unknown>,
  entitlements: Record<string, unknown>,
  profile: Record<string, unknown>,
  release: { version: string, build: number },
  team: string,
  bundleId = 'com.stacksjs.remote-desk',
): void {
  if (info.CFBundleIdentifier !== bundleId || info.CFBundleShortVersionString !== release.version || info.CFBundleVersion !== String(release.build))
    throw new Error('The IPA identity differs from the paired release')
  if (entitlements['application-identifier'] !== `${team}.${bundleId}` || entitlements['com.apple.developer.team-identifier'] !== team || entitlements['get-task-allow'] !== false || entitlements['beta-reports-active'] !== true)
    throw new Error('The IPA is not signed for App Store distribution')
  if ('ProvisionedDevices' in profile || profile.ProvisionsAllDevices === true)
    throw new Error('Only an App Store profile may be attached to the public release')
}
