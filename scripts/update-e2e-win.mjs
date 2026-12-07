#!/usr/bin/env node
/**
 * Windows update test (decision 151), run by the release workflow after `npm run dist:win`:
 * the path a user takes, on a real installation.
 *
 *   1. builds a second installer that says it is 99.0.0 (out/update-e2e/release/, away from
 *      release/: the workflow uploads release/<version>/ to the GitHub Release);
 *   2. installs this version silently (per user, %LOCALAPPDATA%\Programs\Hachi);
 *   3. starts it against a local server standing in for GitHub (the latest release is
 *      99.0.0, its files are the ones from step 1);
 *   4. Download and Install → Restart Now;
 *   5. waits until the installed Hachi.exe is 99.0.0, then ends every Hachi process.
 *
 *   node scripts/update-e2e-win.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

if (process.platform !== 'win32') {
  console.error('update-e2e-win.mjs runs on Windows only')
  process.exit(2)
}

const root = path.resolve(import.meta.dirname, '..')
const shots = path.join(root, 'out', 'update-e2e')
await mkdir(shots, { recursive: true })
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version
const NEXT = '99.0.0'
const currentDir = path.join(root, 'release', version)
const nextDir = path.join(shots, 'release')
const installed = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Hachi', 'Hachi.exe')
const step = (text) => console.log(`✓ ${text}`)

// 1. The "new version": the same app with another version number.
execFileSync(
  'npx',
  [
    'electron-builder',
    '--config',
    'electron-builder.config.mjs',
    '--win',
    'nsis',
    '--x64',
    '--publish',
    'never',
    `-c.extraMetadata.version=${NEXT}`,
    `-c.directories.output=${nextDir}`
  ],
  { cwd: root, stdio: 'inherit', shell: true }
)
execFileSync('node', ['scripts/check-release-metadata.mjs', nextDir, NEXT], {
  cwd: root,
  stdio: 'inherit'
})
step(`built the ${NEXT} installer`)

// 2. This version, installed the way a user would (silently: no pages to click).
const setup = path.join(currentDir, `Hachi-${version}-setup-x64.exe`)
const install = spawnSync(setup, ['/S'], { stdio: 'inherit' })
assert.equal(install.status, 0, `installer exit code ${install.status}`)
assert.ok(existsSync(installed), `${installed} after the installation`)
const productVersion = () =>
  execFileSync(
    'powershell',
    ['-NoProfile', '-Command', `(Get-Item '${installed}').VersionInfo.ProductVersion`],
    { encoding: 'utf8' }
  ).trim()
assert.ok(productVersion().startsWith(version), `installed ${productVersion()}`)
step(`installed ${version}`)

// 3. GitHub, played by a local server: the latest release and the files of each version.
const server = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/update/latest') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ tag_name: `v${NEXT}`, published_at: '2026-12-10T08:00:00Z' }))
      return
    }
    const match = /^\/dl\/v(\d+\.\d+\.\d+)\/([^/]+)$/.exec(url.pathname)
    const dir = match?.[1] === NEXT ? nextDir : match?.[1] === version ? currentDir : null
    const file = dir && match ? path.join(dir, path.basename(match[2])) : null
    if (!file || !existsSync(file)) {
      res.statusCode = 404
      res.end()
      return
    }
    createReadStream(file).pipe(res)
  })
  s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }))
})
const userData = await mkdtemp(path.join(os.tmpdir(), 'hachi-update-'))

// 4. Download and Install → Restart Now.
const app = await electron.launch({
  executablePath: installed,
  env: {
    ...process.env,
    HACHI_USER_DATA_DIR: userData,
    HACHI_SYSTEM_LANGUAGE: 'zh-TW',
    HACHI_PRODUCTION_MENU: '1',
    HACHI_UPDATE_URL: `${server.url}/update/latest`,
    HACHI_UPDATE_FEED: `${server.url}/dl`
  }
})
const page = await app.firstWindow()
try {
  // First launch: the welcome screen (the update dialog opens over it from the menu).
  await page.getByTestId('welcome-screen').waitFor({ timeout: 60_000 })
  await app.evaluate(({ Menu }) => {
    const find = (items) => {
      for (const item of items) {
        if (item.label === 'Check for Updates…') return item
        const inner = item.submenu && find(item.submenu.items)
        if (inner) return inner
      }
      return null
    }
    find(Menu.getApplicationMenu().items).click()
  })
  const dialog = page.getByTestId('update-dialog')
  const state = (name) => dialog.locator(`[data-testid="update-result"][data-state="${name}"]`)
  await state('newer').waitFor({ timeout: 60_000 })
  await page.getByTestId('update-download-install').click()
  await state('ready').waitFor({ timeout: 5 * 60_000 })
  step(`downloaded ${NEXT}`)
  await page.screenshot({ path: path.join(shots, 'ready.png') })
  await page.getByTestId('update-restart').click()
} catch (error) {
  await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => undefined)
  await app.close().catch(() => undefined)
  server.s.close()
  throw error
}

// 5. The installer replaces the app and starts the new one (outside Playwright's reach).
const deadline = Date.now() + 5 * 60_000
let seen = ''
while (Date.now() < deadline) {
  try {
    seen = productVersion()
    if (seen.startsWith(NEXT)) break
  } catch {
    // The file is being replaced.
  }
  await new Promise((r) => setTimeout(r, 2000))
}
spawnSync('taskkill', ['/IM', 'Hachi.exe', '/F', '/T'], { stdio: 'ignore' })
server.s.close()
assert.ok(seen.startsWith(NEXT), `installed version after the update: ${seen || 'unknown'}`)
step(`Restart Now installed ${NEXT}`)
// Playwright may still hold the connection to the app it started.
process.exit(0)
