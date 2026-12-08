import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { createGitHubUpdateManifest } from '@stacksjs/desktop'

export interface GenerateUpdateManifestOptions {
  repository: string
  version: string
  tag?: string
  darwinArtifact: string
  outputPath: string
  releaseNotes?: string
}

export function generateUpdateManifestFile(options: GenerateUpdateManifestOptions) {
  const manifest = createGitHubUpdateManifest({
    repository: options.repository,
    version: options.version,
    tag: options.tag || `v${options.version}`,
    releaseNotes: options.releaseNotes || `Remote Desk ${options.version}`,
    artifacts: {
      darwin: options.darwinArtifact,
    },
  })
  writeFileSync(options.outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return manifest
}

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  return idx !== -1 ? process.argv[idx + 1] : undefined
}

if (import.meta.main) {
  const repository = readArg('--repository') || process.env.GITHUB_REPOSITORY || 'stacksjs/remote-desk'
  const version = readArg('--version') || process.env.VERSION || ''
  const tag = readArg('--tag') || process.env.RELEASE_TAG || (version ? `v${version}` : '')
  const darwinArtifact = readArg('--darwin') || ''
  const outputPath = readArg('--output') || 'release-macos/update.json'
  const releaseNotes = readArg('--notes')

  if (!version || !darwinArtifact) {
    console.error('Usage: bun scripts/generate-update-manifest.ts --version <ver> --darwin <zip-path> [--tag <tag>] [--repository <owner/repo>] [--output <path>]')
    process.exit(1)
  }

  const manifest = generateUpdateManifestFile({
    repository,
    version,
    tag,
    darwinArtifact,
    outputPath,
    releaseNotes,
  })
  console.log(`Generated ${outputPath} for ${repository}@${tag} (version ${manifest.version})`)
}
