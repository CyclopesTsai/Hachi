import { describe, expect, it, vi } from 'vitest'
import { proxySettingsSchema } from '@shared/schemas/app-config'
import { selfUpdateBlocker, type SelfUpdateFacts } from '../platform/self-update'
import { UpdateInstaller, updaterProxyConfig, type UpdaterBackend } from './update-installer'

const FEED = 'http://127.0.0.1:4000/dl'

class CancellationError extends Error {}
class ChecksumError extends Error {}

/** A controllable electron-updater: `download` waits until `finish` / `fail` is called. */
function fakeBackend(info: { version: string; newer?: boolean; fileUrls?: string[] }) {
  let settle: { resolve: () => void; reject: (error: unknown) => void } | null = null
  let progress: ((percent: number) => void) | null = null
  const backend = {
    fetchInfo: vi.fn((feed: string) =>
      Promise.resolve({
        version: info.version,
        newer: info.newer ?? true,
        fileUrls: info.fileUrls ?? [`${feed}Hachi-${info.version}-setup-x64.exe`]
      })
    ),
    download: vi.fn(
      (onProgress: (percent: number) => void) =>
        new Promise<void>((resolve, reject) => {
          progress = onProgress
          settle = { resolve, reject }
        })
    ),
    cancel: vi.fn(() => settle?.reject(new CancellationError('cancelled'))),
    isCancellation: (error: unknown) => error instanceof CancellationError,
    isChecksumError: (error: unknown) => error instanceof ChecksumError,
    quitAndInstall: vi.fn(() => true)
  } satisfies UpdaterBackend
  return {
    backend,
    progress: (percent: number) => progress?.(percent),
    finish: () => settle?.resolve(),
    fail: (error: unknown) => settle?.reject(error)
  }
}

function setup(fake = fakeBackend({ version: '0.15.0' }), blocker: 'dev' | null = null) {
  const emit = vi.fn()
  const log = vi.fn()
  const prepare = vi.fn(() => Promise.resolve())
  const installer = new UpdateInstaller({
    blocker,
    currentVersion: '0.14.0',
    feedBase: FEED,
    backend: () => fake.backend,
    prepare,
    emit,
    log
  })
  return { installer, emit, log, prepare, ...fake }
}

/** Lets the installer reach `download` (fetchInfo and prepare are awaited first). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('UpdateInstaller', () => {
  it('downloads the version the check found, from that release, with progress', async () => {
    const s = setup()
    const done = s.installer.download('0.15.0')
    expect(s.installer.status()).toMatchObject({ phase: 'downloading', version: '0.15.0' })
    await settle()
    expect(s.prepare).toHaveBeenCalled()
    expect(s.backend.fetchInfo).toHaveBeenCalledWith(`${FEED}/v0.15.0/`)
    s.progress(41.7)
    s.progress(41.9) // same whole percent: no update
    expect(s.installer.status().percent).toBe(41)
    const emitted = s.emit.mock.calls.length
    s.finish()
    await done
    expect(s.installer.status()).toMatchObject({ phase: 'ready', version: '0.15.0', percent: 100 })
    expect(s.emit.mock.calls.length).toBe(emitted + 1)
  })

  it('does nothing where the App cannot update itself, or for an older version', async () => {
    const blocked = setup(undefined, 'dev')
    await blocked.installer.download('0.15.0')
    expect(blocked.backend.fetchInfo).not.toHaveBeenCalled()
    expect(blocked.installer.status()).toMatchObject({ blocker: 'dev', phase: 'idle' })
    const older = setup()
    await older.installer.download('0.14.0')
    await older.installer.download('junk')
    expect(older.backend.fetchInfo).not.toHaveBeenCalled()
  })

  it.each([
    [{ version: '0.15.1' }, 'metadata is for 0.15.1'],
    [{ version: '0.15.0', newer: false }, 'metadata is for 0.15.0'],
    [
      { version: '0.15.0', fileUrls: ['https://evil.example/Hachi.exe'] },
      'file outside the release'
    ],
    [{ version: '0.15.0', fileUrls: [] }, 'no file']
  ])('refuses metadata that does not match (%#)', async (info, detail) => {
    const s = setup(fakeBackend(info))
    await s.installer.download('0.15.0')
    expect(s.backend.download).not.toHaveBeenCalled()
    expect(s.installer.status()).toMatchObject({
      phase: 'error',
      error: { code: 'versionMismatch', detail: expect.stringContaining(detail) }
    })
  })

  it('reports a wrong checksum and a network failure differently', async () => {
    const checksum = setup()
    const first = checksum.installer.download('0.15.0')
    await settle()
    checksum.fail(new ChecksumError('sha512 checksum mismatch'))
    await first
    expect(checksum.installer.status().error?.code).toBe('checksum')

    const network = setup()
    network.backend.fetchInfo.mockRejectedValueOnce(new Error('HTTP 404'))
    await network.installer.download('0.15.0')
    expect(network.installer.status()).toMatchObject({
      phase: 'error',
      error: { code: 'network', detail: 'HTTP 404' }
    })
    // Try again from the dialog.
    const retry = network.installer.download('0.15.0')
    await settle()
    network.finish()
    await retry
    expect(network.installer.status().phase).toBe('ready')
  })

  it('only logs a failed background download', async () => {
    const s = setup()
    const done = s.installer.download('0.15.0', { background: true })
    await settle()
    s.fail(new Error('ECONNRESET'))
    await done
    expect(s.installer.status()).toMatchObject({ phase: 'idle', version: null, error: null })
    expect(s.log).toHaveBeenCalledWith(expect.stringContaining('ECONNRESET'))
  })

  it('cancels a download and keeps nothing', async () => {
    const s = setup()
    const done = s.installer.download('0.15.0')
    await settle()
    s.installer.cancel()
    expect(s.installer.status()).toMatchObject({ phase: 'idle', version: null })
    await done
    expect(s.backend.cancel).toHaveBeenCalled()
    expect(s.installer.status().phase).toBe('idle')
  })

  it('runs one download at a time and keeps a finished one', async () => {
    const s = setup()
    const done = s.installer.download('0.15.0')
    await s.installer.download('0.15.0')
    await settle()
    s.finish()
    await done
    await s.installer.download('0.15.0')
    expect(s.backend.fetchInfo).toHaveBeenCalledTimes(1)
  })

  it('installs only a downloaded version; a failure keeps the App running', async () => {
    const s = setup()
    expect(s.installer.install()).toBe(false)
    expect(s.backend.quitAndInstall).not.toHaveBeenCalled()
    const done = s.installer.download('0.15.0')
    await settle()
    s.finish()
    await done
    expect(s.installer.install()).toBe(true)

    const failing = setup()
    failing.backend.quitAndInstall.mockImplementation(() => {
      throw new Error('spawn EACCES')
    })
    const downloaded = failing.installer.download('0.15.0')
    await settle()
    failing.finish()
    await downloaded
    expect(failing.installer.install()).toBe(false)
    expect(failing.installer.status()).toMatchObject({
      phase: 'error',
      error: { code: 'install', detail: 'spawn EACCES' }
    })
    // A new check offers the download again.
    failing.installer.clearError()
    expect(failing.installer.status()).toMatchObject({ phase: 'idle', error: null })
  })
})

describe('updaterProxyConfig', () => {
  const proxy = (patch: object) => proxySettingsSchema.parse(patch)

  it('follows the App proxy setting', () => {
    expect(updaterProxyConfig(proxy({}))).toEqual({ mode: 'direct' })
    expect(updaterProxyConfig(proxy({ mode: 'system' }))).toEqual({ mode: 'system' })
    expect(
      updaterProxyConfig(
        proxy({ mode: 'custom', url: 'http://proxy.corp:8080/', bypass: ['localhost', '.corp'] })
      )
    ).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http://proxy.corp:8080',
      proxyBypassRules: 'localhost,.corp'
    })
    expect(updaterProxyConfig(proxy({ mode: 'custom', url: 'socks5://x:1' }))).toEqual({
      mode: 'direct'
    })
    expect(updaterProxyConfig(proxy({ mode: 'custom', url: '' }))).toEqual({ mode: 'direct' })
  })
})

describe('selfUpdateBlocker', () => {
  const facts = (patch: Partial<SelfUpdateFacts>): SelfUpdateFacts => ({
    platform: 'win32',
    isPackaged: true,
    portable: false,
    signedForUpdates: false,
    inApplicationsFolder: false,
    folderWritable: false,
    ...patch
  })

  it('lets the Windows installer version update itself, not the portable exe', () => {
    expect(selfUpdateBlocker(facts({}))).toBeNull()
    expect(selfUpdateBlocker(facts({ portable: true }))).toBe('portable')
  })

  it('needs a Developer ID build in a writable Applications folder on macOS', () => {
    const mac = { platform: 'darwin' as const }
    expect(selfUpdateBlocker(facts({ ...mac }))).toBe('unsigned')
    expect(selfUpdateBlocker(facts({ ...mac, signedForUpdates: true }))).toBe('readOnly')
    expect(
      selfUpdateBlocker(
        facts({ ...mac, signedForUpdates: true, inApplicationsFolder: true, folderWritable: false })
      )
    ).toBe('readOnly')
    expect(
      selfUpdateBlocker(
        facts({ ...mac, signedForUpdates: true, inApplicationsFolder: true, folderWritable: true })
      )
    ).toBeNull()
  })

  it('never updates a development build or an unsupported platform', () => {
    expect(selfUpdateBlocker(facts({ isPackaged: false }))).toBe('dev')
    expect(selfUpdateBlocker(facts({ platform: 'linux' }))).toBe('unsupported')
  })
})
