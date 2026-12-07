import electronUpdater, { type AppUpdater } from 'electron-updater'
import type { UpdaterBackend } from './update-installer'

const { CancellationToken } = electronUpdater

export interface ElectronUpdaterOptions {
  /** Proxy credentials when the App proxy asks for them (`login` event). */
  proxyCredentials(): { username: string; password: string } | null
  /** Install on a normal quit when the download is ready (false in the smoke test). */
  installOnQuit: boolean
  /** An error from the installer after quitAndInstall (Squirrel.Mac reports later). */
  installFailed(detail: string): void
  log(message: string): void
}

/**
 * electron-updater, configured for decision 151: only the release the checker found (the
 * feed is set for each download), no pre-releases, no downgrades, nothing downloaded until
 * asked, no web installer. Its requests go through its own session ('electron-updater'),
 * which gets the App proxy (update-installer.ts `updaterProxyConfig`).
 */
export function createElectronUpdaterBackend(options: ElectronUpdaterOptions): UpdaterBackend {
  const updater: AppUpdater = electronUpdater.autoUpdater
  updater.logger = {
    info: () => undefined,
    warn: (message) => options.log(`[update] ${String(message)}`),
    error: (message) => options.log(`[update] ${String(message)}`)
  }
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = options.installOnQuit
  updater.allowPrerelease = false
  updater.allowDowngrade = false
  updater.disableWebInstaller = true
  updater.fullChangelog = false
  // No staged rollouts: every copy takes the release (and no per-install id is consulted).
  updater.isUserWithinRollout = () => true

  let progress: ((percent: number) => void) | null = null
  let token: InstanceType<typeof CancellationToken> | null = null
  let installing = false
  updater.on('download-progress', (info: { percent: number }) => progress?.(info.percent))
  updater.on('login', (authInfo, callback) => {
    const credentials = authInfo.isProxy ? options.proxyCredentials() : null
    if (credentials) callback(credentials.username, credentials.password)
    // No arguments: cancel the authentication (Electron's login callback).
    else (callback as () => void)()
  })
  updater.on('error', (error: Error) => {
    if (installing) {
      installing = false
      options.installFailed(error.message)
    }
  })

  return {
    async fetchInfo(feedUrl) {
      updater.setFeedURL({ provider: 'generic', url: feedUrl })
      const result = await updater.checkForUpdates()
      if (!result) throw new Error('the updater is not active')
      const files = result.updateInfo.files ?? []
      return {
        version: result.updateInfo.version,
        newer: result.isUpdateAvailable,
        fileUrls: files.map((file) => new URL(file.url, feedUrl).href)
      }
    },
    async download(onProgress) {
      token = new CancellationToken()
      progress = onProgress
      try {
        await updater.downloadUpdate(token)
      } finally {
        progress = null
        token = null
      }
    },
    cancel() {
      token?.cancel()
    },
    isCancellation(error) {
      // builder-util-runtime's CancellationError keeps the default name "Error".
      return error instanceof Error && error.constructor.name === 'CancellationError'
    },
    isChecksumError(error) {
      return (error as { code?: unknown } | null)?.code === 'ERR_CHECKSUM_MISMATCH'
    },
    quitAndInstall() {
      let failed: Error | null = null
      const onError = (error: Error) => {
        failed = error
      }
      updater.once('error', onError)
      try {
        // Silent (the NSIS installer shows no pages), then start the new version.
        updater.quitAndInstall(true, true)
      } finally {
        updater.removeListener('error', onError)
      }
      if (failed) throw failed
      // Later errors (Squirrel.Mac) are reported through `installFailed`.
      installing = true
      return true
    }
  }
}
