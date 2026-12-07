import type { ProxyConfig } from 'electron'
import type { ProxySettings } from '@shared/schemas/app-config'
import {
  compareVersions,
  parseVersion,
  releaseFeedUrl,
  type SelfUpdateBlocker,
  type UpdateInstallErrorCode,
  type UpdateInstallStatus
} from '@shared/update'

/** What the installer needs from electron-updater (a fake in the unit tests). */
export interface UpdaterBackend {
  /**
   * Reads the release metadata (latest.yml / latest-mac.yml) in `feedUrl`: its version, whether
   * it is newer than the running one, and where its files are (absolute URLs).
   */
  fetchInfo(feedUrl: string): Promise<{ version: string; newer: boolean; fileUrls: string[] }>
  /** Downloads the files of the last `fetchInfo`, checked against its sha512. */
  download(onProgress: (percent: number) => void): Promise<void>
  /** Stops the download: `download` rejects with an error `isCancellation` recognizes. */
  cancel(): void
  isCancellation(error: unknown): boolean
  /** True when the download did not match the metadata's sha512. */
  isChecksumError(error: unknown): boolean
  /** Starts the installer and quits; false (or a throw) when it could not be started. */
  quitAndInstall(): boolean
}

export interface UpdateInstallerDeps {
  /** Null: this copy can update itself (src/main/platform/self-update.ts). */
  blocker: SelfUpdateBlocker | null
  currentVersion: string
  /** RELEASE_DOWNLOAD_BASE, or HACHI_UPDATE_FEED in tests. */
  feedBase: string
  /** Created on first use: electron-updater is only loaded where it is needed. */
  backend(): UpdaterBackend
  /** Before each download (the App proxy is applied to the updater's session). */
  prepare?(): Promise<void>
  /** The status changed (pushed to the renderer with the check status). */
  emit(): void
  log?(message: string): void
}

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Downloads and installs the version the checker found (decision 151). The checker stays the
 * only source of "which version": the metadata must be for exactly that version, newer than
 * this one, with its files in that release. Installing happens on Restart Now, or when Hachi
 * quits normally (electron-updater's autoInstallOnAppQuit).
 */
export class UpdateInstaller {
  private state: UpdateInstallStatus
  private running: { version: string; cancelled: boolean; background: boolean } | null = null

  constructor(private readonly deps: UpdateInstallerDeps) {
    this.state = { blocker: deps.blocker, phase: 'idle', version: null, percent: 0, error: null }
  }

  status(): UpdateInstallStatus {
    return this.state
  }

  private set(next: Partial<UpdateInstallStatus>): void {
    this.state = { ...this.state, ...next }
    this.deps.emit()
  }

  /**
   * Downloads `version`. In the background (the automatic download) a failure is only
   * logged: the reminder stays, and the user may try from the dialog.
   */
  async download(version: string, options: { background?: boolean } = {}): Promise<void> {
    if (this.state.blocker || this.running) return
    if (this.state.phase === 'ready' && this.state.version === version) return
    if (!parseVersion(version) || compareVersions(version, this.deps.currentVersion) <= 0) return
    const run = { version, cancelled: false, background: !!options.background }
    this.running = run
    this.set({ phase: 'downloading', version, percent: 0, error: null })
    const fail = (code: UpdateInstallErrorCode, detail: string): void => {
      this.deps.log?.(`[update] download of ${version} failed (${code}): ${detail}`)
      if (run.background) this.set({ phase: 'idle', version: null, percent: 0, error: null })
      else this.set({ phase: 'error', percent: 0, error: { code, detail } })
    }
    try {
      const feed = releaseFeedUrl(this.deps.feedBase, version)
      await this.deps.prepare?.()
      const backend = this.deps.backend()
      let info: Awaited<ReturnType<UpdaterBackend['fetchInfo']>>
      try {
        info = await backend.fetchInfo(feed)
      } catch (error) {
        if (run.cancelled) return
        return fail('network', describe(error))
      }
      if (run.cancelled) return
      if (info.version !== version || !info.newer) {
        return fail('versionMismatch', `metadata is for ${info.version}`)
      }
      const outside = info.fileUrls.find((url) => !url.startsWith(feed))
      if (outside || info.fileUrls.length === 0) {
        return fail('versionMismatch', outside ? `file outside the release: ${outside}` : 'no file')
      }
      let shown = 0
      try {
        await backend.download((percent) => {
          const whole = Math.max(0, Math.min(99, Math.floor(percent)))
          if (run.cancelled || whole === shown) return
          shown = whole
          this.set({ percent: whole })
        })
      } catch (error) {
        if (run.cancelled || backend.isCancellation(error)) return
        return fail(backend.isChecksumError(error) ? 'checksum' : 'network', describe(error))
      }
      if (run.cancelled) return
      this.set({ phase: 'ready', percent: 100, error: null })
    } finally {
      if (this.running === run) this.running = null
    }
  }

  /** Stops the download in progress; nothing is kept. */
  cancel(): void {
    const run = this.running
    if (!run) return
    run.cancelled = true
    this.running = null
    try {
      this.deps.backend().cancel()
    } catch (error) {
      this.deps.log?.(`[update] cancel: ${describe(error)}`)
    }
    this.set({ phase: 'idle', version: null, percent: 0, error: null })
  }

  /**
   * Starts the installer of the downloaded version and quits. Call it once the quit is
   * settled (unsaved tabs answered, files written). False: nothing happened, Hachi keeps
   * running and the dialog shows the error.
   */
  install(): boolean {
    if (this.state.phase !== 'ready') return false
    let started = false
    let detail = 'the installer did not start'
    try {
      started = this.deps.backend().quitAndInstall()
    } catch (error) {
      detail = describe(error)
    }
    if (!started) this.installFailed(detail)
    return started
  }

  /** A new check after a failed download: offer Download and Install again. */
  clearError(): void {
    if (this.state.phase !== 'error' || this.running) return
    this.set({ phase: 'idle', version: null, percent: 0, error: null })
  }

  /** The installer reported a failure after `install` (e.g. Squirrel.Mac). */
  installFailed(detail: string): void {
    this.deps.log?.(`[update] install failed: ${detail}`)
    this.set({ phase: 'error', error: { code: 'install', detail } })
  }
}

/** The App's proxy setting for the updater's own session (electron-updater uses Chromium). */
export function updaterProxyConfig(proxy: ProxySettings): ProxyConfig {
  if (proxy.mode === 'system') return { mode: 'system' }
  if (proxy.mode === 'custom') {
    try {
      const url = new URL(proxy.url)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        return {
          mode: 'fixed_servers',
          proxyRules: `${url.protocol}//${url.host}`,
          proxyBypassRules: proxy.bypass.join(',')
        }
      }
    } catch {
      // An unusable address: the same as no proxy (the request settings show the error).
    }
  }
  return { mode: 'direct' }
}
