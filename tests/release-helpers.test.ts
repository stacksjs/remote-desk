import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { generateUpdateManifestFile } from '../scripts/generate-update-manifest'
import {
  appleExportDownloadUrl,
  appleStoreExport,
  pairedAppleRun,
  safeArchiveEntries,
  verifyAppleReleaseIdentity,
} from '../app/Support/iosRelease'
import {
  mobileReleaseTag,
  pendingMobileReleaseAssets,
  withPairedMobileVersion,
} from '../app/Support/mobileRelease'

describe('mobileRelease helpers', () => {
  it('parses paired and simple semantic release tags', () => {
    expect(mobileReleaseTag('v0.2.1-build.14')).toEqual({
      version: '0.2.1',
      build: 14,
      iosTag: 'v0.2.1-build.14',
    })
    expect(mobileReleaseTag('v1.0.0')).toEqual({
      version: '1.0.0',
      build: 1,
      iosTag: 'v1.0.0',
    })
    expect(() => mobileReleaseTag('v1.0.0-beta.1')).toThrow()
    expect(() => mobileReleaseTag('v1.0.0-build.0')).toThrow()
  })

  it('keeps iOS and Android versions paired and rejects conflicting env overrides', () => {
    const base = { ios: { version: '0.1.0', buildNumber: '1' }, android: { version: '0.1.0', versionCode: 1 } }
    const paired = withPairedMobileVersion(base, { MOBILE_APP_VERSION: '0.2.0', MOBILE_BUILD_NUMBER: '9' })
    expect(paired.ios).toEqual({ version: '0.2.0', buildNumber: '9' })
    expect(paired.android).toEqual({ version: '0.2.0', versionCode: 9 })

    expect(() => withPairedMobileVersion(base, { IOS_APP_VERSION: '0.2.0', ANDROID_APP_VERSION: '0.3.0' })).toThrow()
    expect(() => withPairedMobileVersion(base, { IOS_BUILD_NUMBER: '4', ANDROID_VERSION_CODE: '5' })).toThrow()
  })

  it('detects pending release assets and blocks immutable digest mismatches', () => {
    const local = [
      { name: 'a.apk', sha256: '111' },
      { name: 'b.aab', sha256: '222' },
    ]
    expect(pendingMobileReleaseAssets(local, [{ name: 'a.apk', digest: 'sha256:111' }])).toEqual(['b.aab'])
    expect(() => pendingMobileReleaseAssets(local, [{ name: 'a.apk', digest: 'sha256:999' }])).toThrow()
  })
})

describe('iosRelease helpers', () => {
  it('matches only canonical Xcode Cloud runs for the tagged commit', () => {
    const okRun = {
      id: 'run-1',
      attributes: { number: 7, sourceCommit: { commitSha: 'abc123' }, executionProgress: 'COMPLETE', completionStatus: 'SUCCEEDED' },
    }
    expect(pairedAppleRun([okRun], 7, 'abc123')).toEqual(okRun)
    expect(() => pairedAppleRun([okRun], 7, 'different')).toThrow()
    expect(() => pairedAppleRun([{
      id: 'run-2',
      attributes: { number: 7, sourceCommit: { commitSha: 'abc123' }, executionProgress: 'COMPLETE', completionStatus: 'FAILED' },
    }], 7, 'abc123')).toThrow()
  })

  it('validates Apple export artifacts, download hosts, archive paths, and App Store identity', () => {
    const validExport = {
      id: 'exp-1',
      attributes: { fileType: 'ARCHIVE_EXPORT', fileName: 'Remote Desk app-store.zip', fileSize: 1024, downloadUrl: 'https://files.icloud-content.com/pkg.zip' },
    }
    expect(appleStoreExport([validExport])).toEqual(validExport)
    expect(() => appleExportDownloadUrl('https://evil.example/pkg.zip')).toThrow()
    expect(appleExportDownloadUrl('https://files.icloud-content.com/pkg.zip')).toBe('https://files.icloud-content.com/pkg.zip')

    expect(safeArchiveEntries('Payload/Remote Desk.app/Info.plist\n')).toEqual(['Payload/Remote Desk.app/Info.plist'])
    expect(() => safeArchiveEntries('../escape.ipa')).toThrow()
    expect(() => safeArchiveEntries('/abs/path.ipa')).toThrow()

    expect(() => verifyAppleReleaseIdentity(
      { CFBundleIdentifier: 'com.stacksjs.remote-desk', CFBundleShortVersionString: '0.1.0', CFBundleVersion: '3' },
      { 'application-identifier': 'TEAM123.com.stacksjs.remote-desk', 'com.apple.developer.team-identifier': 'TEAM123', 'get-task-allow': false, 'beta-reports-active': true },
      {},
      { version: '0.1.0', build: 3 },
      'TEAM123',
    )).not.toThrow()

    expect(() => verifyAppleReleaseIdentity(
      { CFBundleIdentifier: 'com.stacksjs.remote-desk', CFBundleShortVersionString: '0.1.0', CFBundleVersion: '3' },
      { 'application-identifier': 'TEAM123.com.stacksjs.remote-desk', 'com.apple.developer.team-identifier': 'TEAM123', 'get-task-allow': true, 'beta-reports-active': true },
      {},
      { version: '0.1.0', build: 3 },
      'TEAM123',
    )).toThrow()
  })

  it('generates a SHA-256 update.json manifest pointing at the GitHub release darwin zip', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rd-manifest-'))
    try {
      const zipPath = join(dir, 'Remote-Desk-0.2.0-darwin-arm64.zip')
      const outPath = join(dir, 'update.json')
      writeFileSync(zipPath, 'fake-zip-payload')

      const manifest = generateUpdateManifestFile({
        repository: 'stacksjs/remote-desk',
        version: '0.2.0',
        tag: 'v0.2.0',
        darwinArtifact: zipPath,
        outputPath: outPath,
      })

      const written = JSON.parse(readFileSync(outPath, 'utf8'))
      expect(manifest.version).toBe('0.2.0')
      expect(written.version).toBe('0.2.0')
      expect(written.platforms?.darwin?.url).toBe(
        'https://github.com/stacksjs/remote-desk/releases/download/v0.2.0/Remote-Desk-0.2.0-darwin-arm64.zip',
      )
      expect(written.platforms?.darwin?.sha256).toMatch(/^[a-f0-9]{64}$/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
