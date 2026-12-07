import type { UpdateSettings } from '@shared/schemas/app-config'
import {
  AUTO_CHECK_INTERVAL_MS,
  compareVersions,
  IDLE_INSTALL_STATUS,
  parseLatestRelease,
  releaseUrl,
  type UpdateCheckResult,
  type UpdateStatus
} from '@shared/update'

export interface UpdateCheckerDeps {
  /** The running version (app.getVersion()). */
  currentVersion: string
  /** GitHub's latest-release API (tests point it at a local server). */
  url: string
  /** GETs `url` anonymously; rejects when no response came back. */
  fetch(url: string): Promise<{ status: number; text: string }>
  getSettings(): UpdateSettings
  saveSettings(patch: Partial<UpdateSettings>, notify: boolean): Promise<void>
  /** The status changed (pushed to the renderer). */
  emit(status: UpdateStatus): void
  /** Downloading / installing (decision 151); `IDLE_INSTALL_STATUS` without an installer. */
  install?(): UpdateStatus['install']
  /**
   * After every successful check, before the new status is announced (clears a failed
   * download, starts the automatic one when it is on).
   */
  checked?(): void
  log?(message: string): void
  now?(): Date
}

/**
 * Asks GitHub which release is the latest (decision 150): at startup at most once a day
 * (when enabled), or when the user asks. Remembers the answer and the skipped version.
 */
export class UpdateChecker {
  private running: Promise<UpdateCheckResult> | null = null

  constructor(private readonly deps: UpdateCheckerDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  status(): UpdateStatus {
    const { lastCheck, skippedVersion } = this.deps.getSettings()
    const current = this.deps.currentVersion
    const install = this.deps.install?.() ?? IDLE_INSTALL_STATUS
    if (!lastCheck) {
      return { current, latest: null, checkedAt: null, newer: false, skipped: false, install }
    }
    return {
      current,
      latest: {
        version: lastCheck.version,
        url: releaseUrl(lastCheck.version),
        publishedAt: lastCheck.publishedAt
      },
      checkedAt: lastCheck.at,
      newer: compareVersions(lastCheck.version, current) > 0,
      skipped: skippedVersion === lastCheck.version,
      install
    }
  }

  /** Asks GitHub now; one request at a time. */
  check(): Promise<UpdateCheckResult> {
    this.running ??= this.request().finally(() => {
      this.running = null
    })
    return this.running
  }

  /** The startup check: only when enabled and the last one is a day old (or in the future). */
  async autoCheck(): Promise<void> {
    const { autoCheck, lastCheck } = this.deps.getSettings()
    if (!autoCheck) return
    if (lastCheck) {
      const age = this.now().getTime() - Date.parse(lastCheck.at)
      if (age >= 0 && age < AUTO_CHECK_INTERVAL_MS) return
    }
    // Nothing is shown for a failed automatic check; the next startup tries again.
    try {
      const { error } = await this.check()
      if (error) this.deps.log?.(`[update] ${error.code}: ${error.detail}`)
    } catch (error) {
      this.deps.log?.(`[update] ${String(error)}`)
    }
  }

  /** No status-bar reminder for this version (null: remind again). */
  async skip(version: string | null): Promise<UpdateStatus> {
    await this.deps.saveSettings({ skippedVersion: version }, true)
    const status = this.status()
    this.deps.emit(status)
    return status
  }

  private async request(): Promise<UpdateCheckResult> {
    const failed = (code: NonNullable<UpdateCheckResult['error']>['code'], detail: string) => ({
      status: this.status(),
      error: { code, detail }
    })
    let response: { status: number; text: string }
    try {
      response = await this.deps.fetch(this.deps.url)
    } catch (error) {
      return failed('network', error instanceof Error ? error.message : String(error))
    }
    if (response.status === 404) return failed('noRelease', 'HTTP 404')
    // Anonymous requests: 60 an hour for each IP address.
    if (response.status === 403 || response.status === 429) {
      return failed('rateLimited', `HTTP ${response.status}`)
    }
    if (response.status !== 200) return failed('network', `HTTP ${response.status}`)
    let json: unknown
    try {
      json = JSON.parse(response.text)
    } catch {
      return failed('invalid', 'not JSON')
    }
    const release = parseLatestRelease(json)
    if (!release) return failed('invalid', 'no version')
    await this.deps.saveSettings({ lastCheck: { at: this.now().toISOString(), ...release } }, false)
    this.deps.checked?.()
    const status = this.status()
    this.deps.emit(status)
    return { status, error: null }
  }
}
