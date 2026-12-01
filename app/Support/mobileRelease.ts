import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

type Environment = Record<string, string | undefined>

export function mobileReleaseComponents(root: string, env: Environment): Environment {
  const directory = join(root, 'node_modules/@stacksjs/components/src/ui')
  if (env.STX_COMPONENTS_DIR && resolve(root, env.STX_COMPONENTS_DIR) !== directory)
    throw new Error('Unset STX_COMPONENTS_DIR before releasing; mobile releases use the installed published components')
  return { ...env, NODE_ENV: 'production', APP_ENV: 'production', STX_COMPONENTS_DIR: directory }
}

function sharedOverride(env: Environment, names: string[]): string | undefined {
  const values = names.map(name => env[name]).filter((value): value is string => value !== undefined && value !== '')
  if (new Set(values).size > 1)
    throw new Error(`Mobile release overrides must agree: ${names.join(', ')}`)
  return values[0]
}

function versionNumber(value: string): string {
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value))
    throw new Error('Mobile releases require a stable marketing version such as 0.1.0')
  return value
}

function buildNumber(value: string): number {
  const number = Number(value)
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number) || number > 2100000000)
    throw new Error('Mobile build number must be an integer from 1 to 2100000000')
  return number
}

/** Keep iOS and Android marketing version and build counter strictly paired. */
export function withPairedMobileVersion<T extends { ios: { version: string, buildNumber: string }, android: object }>(config: T, env: Environment): T {
  const version = versionNumber(sharedOverride(env, ['MOBILE_APP_VERSION', 'IOS_APP_VERSION', 'ANDROID_APP_VERSION']) ?? config.ios.version)
  const build = buildNumber(sharedOverride(env, ['MOBILE_BUILD_NUMBER', 'IOS_BUILD_NUMBER', 'ANDROID_VERSION_CODE', 'CI_BUILD_NUMBER']) ?? config.ios.buildNumber)
  return {
    ...config,
    ios: { ...config.ios, version, buildNumber: String(build) },
    android: { ...config.android, version, versionCode: build },
  }
}

export function mobileReleaseTag(tag: string): { version: string, build: number, iosTag: string } {
  const paired = /^v(\d+\.\d+\.\d+)-build\.(\d+)$/.exec(tag)
  if (paired) {
    return {
      version: versionNumber(paired[1]!),
      build: buildNumber(paired[2]!),
      iosTag: tag,
    }
  }
  const simple = /^v(\d+\.\d+\.\d+)$/.exec(tag)
  if (simple) {
    return {
      version: versionNumber(simple[1]!),
      build: 1,
      iosTag: tag,
    }
  }
  throw new Error('Use a paired mobile release tag: v<version>-build.<number> or v<version>')
}

export function androidReleasePlan(root: string, requested: string): {
  version: string
  build: number
  iosTag: string
  sourceCommit: string
  lockSha256: string
} {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  if (git('status', '--porcelain', '--untracked-files=no'))
    throw new Error('Mobile release source must be clean before building Android')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const release = mobileReleaseTag(/^\d+$/.test(requested) ? `v${pkg.version}-build.${requested}` : requested)
  const sourceCommit = git('rev-parse', 'HEAD')
  if (pkg.version !== release.version)
    throw new Error('The release tag and committed marketing version differ')
  return {
    ...release,
    sourceCommit,
    lockSha256: createHash('sha256').update(readFileSync(join(root, 'bun.lock'))).digest('hex'),
  }
}

export function pendingMobileReleaseAssets(
  local: Array<{ name: string, sha256: string }>,
  published: Array<{ name: string, digest?: string }>,
): string[] {
  return local.filter((artifact) => {
    const existing = published.find(item => item.name === artifact.name)
    if (!existing)
      return true
    if (existing.digest && existing.digest !== `sha256:${artifact.sha256}`)
      throw new Error(`Published artifact differs: ${artifact.name}; signed release assets are immutable`)
    return false
  }).map(artifact => artifact.name)
}
