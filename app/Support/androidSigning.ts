import { getEnv, setEnv } from '@stacksjs/env'
import { randomBytes, X509Certificate } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Kept separate from .env.production, which is decrypted onto application servers. */
export const ANDROID_SIGNING_FILE = '.env.prod'
const options = (cwd: string) => ({ cwd, file: ANDROID_SIGNING_FILE, keysFile: '.env.keys' })

export function androidSigningValue(cwd: string, key: string): string {
  const fromEnv = process.env[key]?.trim()
  if (fromEnv && !fromEnv.startsWith('encrypted:'))
    return fromEnv
  const result = getEnv(key, options(cwd))
  if (!result.success || !result.output || result.output.startsWith('encrypted:'))
    throw new Error(`Cannot decrypt Android signing setting ${key}`)
  return result.output
}

async function keytool(args: string[], password: string): Promise<Buffer> {
  const child = Bun.spawn(['keytool', ...args], {
    env: { ...process.env, DESK_ANDROID_SIGNING_PASSWORD: password },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output] = await Promise.all([new Response(child.stdout).arrayBuffer(), new Response(child.stderr).arrayBuffer()])
  if (await child.exited !== 0)
    throw new Error('Android release keytool operation failed')
  return Buffer.from(output)
}

/** Idempotent: never replace an identity already used to sign distributed APKs. */
export async function ensureAndroidReleaseSigning(cwd: string): Promise<string> {
  const existing = getEnv('ANDROID_RELEASE_KEYSTORE_BASE64', options(cwd))
  if (existing.success)
    return androidSigningValue(cwd, 'ANDROID_APP_LINKS_SHA256')
  const directory = mkdtempSync(join(tmpdir(), 'desk-android-key-'))
  const store = join(directory, 'release.p12')
  const password = randomBytes(32).toString('base64url')
  const alias = 'remote-desk-release'
  try {
    await keytool([
      '-genkeypair',
      '-keystore', store,
      '-storetype', 'PKCS12',
      '-alias', alias,
      '-keyalg', 'RSA',
      '-keysize', '4096',
      '-validity', '10000',
      '-dname', 'CN=Remote Desk,O=Stacks,C=US',
      '-storepass:env', 'DESK_ANDROID_SIGNING_PASSWORD',
      '-keypass:env', 'DESK_ANDROID_SIGNING_PASSWORD',
      '-noprompt',
    ], password)
    const certificate = await keytool([
      '-exportcert',
      '-keystore', store,
      '-alias', alias,
      '-storepass:env', 'DESK_ANDROID_SIGNING_PASSWORD',
    ], password)
    const fingerprint = new X509Certificate(certificate).fingerprint256
    const values = {
      ANDROID_RELEASE_KEYSTORE_BASE64: readFileSync(store).toString('base64'),
      ANDROID_RELEASE_KEYSTORE_PASSWORD: password,
      ANDROID_RELEASE_KEY_ALIAS: alias,
      ANDROID_APP_LINKS_SHA256: fingerprint,
    }
    for (const [key, value] of Object.entries(values)) {
      if (!setEnv(key, value, options(cwd)).success)
        throw new Error(`Could not encrypt Android signing setting ${key}`)
      if (androidSigningValue(cwd, key) !== value)
        throw new Error(`Android signing round trip failed for ${key}`)
    }
    chmodSync(join(cwd, '.env.keys'), 0o600)
    return fingerprint
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** Only the build subprocess receives plaintext signing settings; the keystore is temporary. */
export async function withAndroidReleaseSigning<T>(
  cwd: string,
  run: (env: Record<string, string | undefined>) => Promise<T>,
): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), 'desk-android-build-'))
  const store = join(directory, 'release.p12')
  try {
    writeFileSync(store, Buffer.from(androidSigningValue(cwd, 'ANDROID_RELEASE_KEYSTORE_BASE64'), 'base64'), { mode: 0o600 })
    const password = androidSigningValue(cwd, 'ANDROID_RELEASE_KEYSTORE_PASSWORD')
    return await run({
      ...process.env,
      CRAFT_ANDROID_KEYSTORE: store,
      CRAFT_ANDROID_KEYSTORE_PASSWORD: password,
      CRAFT_ANDROID_KEY_ALIAS: androidSigningValue(cwd, 'ANDROID_RELEASE_KEY_ALIAS'),
      CRAFT_ANDROID_KEY_PASSWORD: password,
    })
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
