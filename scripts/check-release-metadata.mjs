#!/usr/bin/env node
/**
 * Checks the update metadata electron-builder wrote before a release is published
 * (decision 151): the App installs what latest.yml / latest-mac.yml describe.
 *
 *   node scripts/check-release-metadata.mjs <dir> <version> [--mac-zips]
 *
 * <dir> holds the release files (searched recursively). For every latest*.yml found:
 *   - its version is <version>;
 *   - each file is a plain file name (no URL, no folder) starting with "Hachi-<version>",
 *     that exists in <dir>, with the size and sha512 written in the yml;
 * --mac-zips: latest-mac.yml must exist and list both the arm64 and the x64 zip.
 * At least one latest*.yml must be found.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'yaml'

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name))
}

function sha512(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')))
  })
}

/** Problems found (empty when the metadata is right). */
export async function checkReleaseMetadata(dir, version, options = {}) {
  const problems = []
  const files = await listFiles(dir)
  const byName = new Map(files.map((file) => [path.basename(file), file]))
  const ymls = files.filter((file) => /^latest(-[a-z]+)?\.yml$/.test(path.basename(file)))
  if (ymls.length === 0) problems.push('no latest*.yml found')
  const prefix = `Hachi-${version}`
  for (const yml of ymls) {
    const name = path.basename(yml)
    let info
    try {
      info = parse(await readFile(yml, 'utf8'))
    } catch (error) {
      problems.push(`${name}: not YAML (${error.message})`)
      continue
    }
    if (info?.version !== version) {
      problems.push(`${name}: version ${info?.version} is not ${version}`)
    }
    const entries = Array.isArray(info?.files) ? info.files : []
    if (entries.length === 0) problems.push(`${name}: no files`)
    // `path` (older electron-builder field) names the main file too.
    const names = [...entries.map((entry) => entry?.url), info?.path].filter((n) => n != null)
    for (const fileName of names) {
      if (
        typeof fileName !== 'string' ||
        fileName !== path.basename(fileName) ||
        /[\\/:?#]/.test(fileName) ||
        !fileName.startsWith(prefix)
      ) {
        problems.push(`${name}: "${fileName}" is not a file name starting with ${prefix}`)
      }
    }
    for (const entry of entries) {
      const file = typeof entry?.url === 'string' ? byName.get(entry.url) : undefined
      if (!file) {
        problems.push(`${name}: ${entry?.url} is not among the release files`)
        continue
      }
      const { size } = await stat(file)
      if (entry.size !== size)
        problems.push(`${name}: ${entry.url} is ${size} bytes, not ${entry.size}`)
      if (entry.sha512 !== (await sha512(file)))
        problems.push(`${name}: ${entry.url} sha512 differs`)
    }
    if (options.macZips && name === 'latest-mac.yml') {
      for (const arch of ['arm64', 'x64']) {
        const zip = `${prefix}-${arch}.zip`
        if (!entries.some((entry) => entry?.url === zip)) {
          problems.push(`latest-mac.yml: ${zip} is missing`)
        }
      }
    }
  }
  if (options.macZips && !ymls.some((yml) => path.basename(yml) === 'latest-mac.yml')) {
    problems.push('latest-mac.yml is missing')
  }
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [dir, version] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
  if (!dir || !version) {
    console.error('usage: check-release-metadata.mjs <dir> <version> [--mac-zips]')
    process.exit(2)
  }
  const problems = await checkReleaseMetadata(dir, version, {
    macZips: process.argv.includes('--mac-zips')
  })
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::${problem}`)
    process.exit(1)
  }
  console.log(`Update metadata for ${version} is consistent.`)
}
