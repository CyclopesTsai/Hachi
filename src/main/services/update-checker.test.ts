import { describe, expect, it, vi } from 'vitest'
import { updateSettingsSchema, type UpdateSettings } from '@shared/schemas/app-config'
import {
  compareVersions,
  IDLE_INSTALL_STATUS,
  parseFeedOverride,
  parseLatestRelease,
  parseVersion,
  releaseFeedUrl,
  RELEASE_DOWNLOAD_BASE,
  releaseUrl
} from '@shared/update'
import { UpdateChecker } from './update-checker'

describe('versions', () => {
  it('parses x.y.z with or without v, nothing else', () => {
    expect(parseVersion('v0.13.0')).toEqual([0, 13, 0])
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('1.2')).toBeNull()
    expect(parseVersion('1.2.3-beta.1')).toBeNull()
    expect(parseVersion('latest')).toBeNull()
  })

  it('compares numerically', () => {
    expect(compareVersions('0.13.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('0.13.0', '0.13.0')).toBe(0)
    expect(compareVersions('0.13.0', '0.13.1')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareVersions('junk', '0.1.0')).toBe(0)
  })

  it('reads the latest release, never a draft or a pre-release', () => {
    expect(
      parseLatestRelease({ tag_name: 'v0.14.0', published_at: '2026-12-10T08:00:00Z' })
    ).toEqual({ version: '0.14.0', publishedAt: '2026-12-10T08:00:00Z' })
    expect(parseLatestRelease({ tag_name: 'v0.14.0', published_at: 'soon' })).toEqual({
      version: '0.14.0',
      publishedAt: null
    })
    expect(parseLatestRelease({ tag_name: 'v0.14.0', prerelease: true })).toBeNull()
    expect(parseLatestRelease({ tag_name: 'v0.14.0', draft: true })).toBeNull()
    expect(parseLatestRelease({ tag_name: 'nightly' })).toBeNull()
    expect(parseLatestRelease([])).toBeNull()
    expect(parseLatestRelease(null)).toBeNull()
  })

  it('links to the release page of the repository', () => {
    expect(releaseUrl('0.14.0')).toBe('https://github.com/CyclopesTsai/Hachi/releases/tag/v0.14.0')
  })

  it('downloads update files from the release of that version (decision 151)', () => {
    expect(releaseFeedUrl(RELEASE_DOWNLOAD_BASE, '0.15.0')).toBe(
      'https://github.com/CyclopesTsai/Hachi/releases/download/v0.15.0/'
    )
    expect(releaseFeedUrl('http://127.0.0.1:4000/dl/', '99.0.0')).toBe(
      'http://127.0.0.1:4000/dl/v99.0.0/'
    )
  })

  it('takes a test feed over https, or http to this machine only', () => {
    expect(parseFeedOverride('https://mirror.example/dl/')).toBe('https://mirror.example/dl')
    expect(parseFeedOverride('http://127.0.0.1:4000/dl')).toBe('http://127.0.0.1:4000/dl')
    expect(parseFeedOverride('http://localhost:4000')).toBe('http://localhost:4000')
    expect(parseFeedOverride('http://[::1]:4000')).toBe('http://[::1]:4000')
    expect(parseFeedOverride('http://example.com/dl')).toBeNull()
    expect(parseFeedOverride('file:///tmp/dl')).toBeNull()
    expect(parseFeedOverride('https://user:pw@mirror.example/dl')).toBeNull()
    expect(parseFeedOverride('https://mirror.example/dl?x=1')).toBeNull()
    expect(parseFeedOverride('not a url')).toBeNull()
  })
})

function setup(
  options: {
    settings?: Partial<UpdateSettings>
    response?: { status: number; text: string } | Error
    now?: string
    install?: () => typeof IDLE_INSTALL_STATUS
    checked?: () => void
  } = {}
) {
  let settings = updateSettingsSchema.parse(options.settings ?? {})
  const fetch = vi.fn((_url: string) =>
    options.response instanceof Error
      ? Promise.reject(options.response)
      : Promise.resolve(
          options.response ?? {
            status: 200,
            text: JSON.stringify({ tag_name: 'v0.14.0', published_at: '2026-12-10T08:00:00Z' })
          }
        )
  )
  const emit = vi.fn()
  const log = vi.fn()
  const checker = new UpdateChecker({
    currentVersion: '0.13.0',
    url: 'https://api.example/latest',
    fetch,
    getSettings: () => settings,
    saveSettings: (patch) => {
      settings = { ...settings, ...patch }
      return Promise.resolve()
    },
    emit,
    log,
    install: options.install,
    checked: options.checked,
    now: () => new Date(options.now ?? '2026-12-11T00:00:00Z')
  })
  return { checker, fetch, emit, log, settings: () => settings }
}

describe('UpdateChecker', () => {
  it('knows nothing before the first check', () => {
    expect(setup().checker.status()).toEqual({
      current: '0.13.0',
      latest: null,
      checkedAt: null,
      newer: false,
      skipped: false,
      install: IDLE_INSTALL_STATUS
    })
  })

  it('includes the installer status and tells after a successful check', async () => {
    const install = { ...IDLE_INSTALL_STATUS, blocker: null }
    const checked = vi.fn()
    const { checker } = setup({ install: () => install, checked })
    expect(checker.status().install).toBe(install)
    await checker.check()
    expect(checked).toHaveBeenCalledTimes(1)
    const failing = setup({ response: new Error('offline'), checked })
    await failing.checker.check()
    expect(checked).toHaveBeenCalledTimes(1)
  })

  it('saves and announces a newer release', async () => {
    const { checker, emit, settings } = setup()
    const result = await checker.check()
    expect(result.error).toBeNull()
    expect(result.status).toMatchObject({
      newer: true,
      skipped: false,
      checkedAt: '2026-12-11T00:00:00.000Z',
      latest: {
        version: '0.14.0',
        url: 'https://github.com/CyclopesTsai/Hachi/releases/tag/v0.14.0',
        publishedAt: '2026-12-10T08:00:00Z'
      }
    })
    expect(settings().lastCheck?.version).toBe('0.14.0')
    expect(emit).toHaveBeenCalledWith(result.status)
  })

  it('is up to date when the latest release is this one (or older)', async () => {
    const { checker } = setup({
      response: { status: 200, text: JSON.stringify({ tag_name: 'v0.13.0' }) }
    })
    expect((await checker.check()).status.newer).toBe(false)
  })

  it.each([
    [{ status: 404, text: '' }, 'noRelease'],
    [{ status: 403, text: '' }, 'rateLimited'],
    [{ status: 429, text: '' }, 'rateLimited'],
    [{ status: 500, text: '' }, 'network'],
    [{ status: 200, text: '<html>' }, 'invalid'],
    [{ status: 200, text: '{"tag_name":"nightly"}' }, 'invalid'],
    [new Error('ENOTFOUND api.github.com'), 'network']
  ] as const)('reports a failure (%#) and keeps the last answer', async (response, code) => {
    const lastCheck = { at: '2026-12-01T00:00:00Z', version: '0.13.0', publishedAt: null }
    const { checker, emit, settings } = setup({ response, settings: { lastCheck } })
    const result = await checker.check()
    expect(result.error?.code).toBe(code)
    expect(result.status.latest?.version).toBe('0.13.0')
    expect(settings().lastCheck).toEqual(lastCheck)
    expect(emit).not.toHaveBeenCalled()
  })

  it('sends one request at a time', async () => {
    const { checker, fetch } = setup()
    await Promise.all([checker.check(), checker.check()])
    expect(fetch).toHaveBeenCalledTimes(1)
    await checker.check()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('checks automatically at most once a day, and not when turned off', async () => {
    const recent = { at: '2026-12-10T12:00:00Z', version: '0.13.0', publishedAt: null }
    expect((await run({ lastCheck: recent })).fetch).not.toHaveBeenCalled()
    const old = { ...recent, at: '2026-12-09T23:59:59Z' }
    expect((await run({ lastCheck: old })).fetch).toHaveBeenCalledTimes(1)
    // A clock set back: the saved time is in the future, check again.
    const future = { ...recent, at: '2027-01-01T00:00:00Z' }
    expect((await run({ lastCheck: future })).fetch).toHaveBeenCalledTimes(1)
    expect((await run({})).fetch).toHaveBeenCalledTimes(1)
    expect((await run({ autoCheck: false })).fetch).not.toHaveBeenCalled()

    async function run(settings: Partial<UpdateSettings>) {
      const s = setup({ settings })
      await s.checker.autoCheck()
      return s
    }
  })

  it('only logs a failed automatic check', async () => {
    const { checker, log } = setup({ response: new Error('offline') })
    await checker.autoCheck()
    expect(log).toHaveBeenCalledWith('[update] network: offline')
  })

  it('skips a version until a newer one comes out', async () => {
    const { checker, emit } = setup()
    await checker.check()
    expect((await checker.skip('0.14.0')).skipped).toBe(true)
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ skipped: true }))
    expect((await checker.skip(null)).skipped).toBe(false)
    await checker.skip('0.14.0')
    const next = setup({
      settings: {
        skippedVersion: '0.14.0',
        lastCheck: { at: '2026-12-01T00:00:00Z', version: '0.15.0', publishedAt: null }
      }
    })
    expect(next.checker.status()).toMatchObject({ newer: true, skipped: false })
  })
})
