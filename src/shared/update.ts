/**
 * Checking for a newer version (GitHub issue #9, decision 150): the latest GitHub Release,
 * read anonymously from the public API. Nothing is downloaded or installed.
 */
import { APP_SOURCE_URL } from './app-info'

/** Owner / name of the GitHub repository, e.g. "CyclopesTsai/Hachi". */
const REPOSITORY = new URL(APP_SOURCE_URL).pathname.replace(/^\/+|\/+$/g, '')

/** GitHub's "latest release" (drafts and pre-releases are never returned). */
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`

/** Automatic checks run at most this often. */
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

export interface ReleaseInfo {
  /** "0.14.0" (no "v"). */
  version: string
  /** The release page, built from the version (never taken from the response). */
  url: string
  /** ISO time, when GitHub says. */
  publishedAt: string | null
}

export interface UpdateStatus {
  /** The running version. */
  current: string
  /** The latest release seen by the last successful check; null before any. */
  latest: ReleaseInfo | null
  /** When that check ran (ISO). */
  checkedAt: string | null
  /** `latest` is newer than `current`. */
  newer: boolean
  /** The user chose to skip `latest` (no reminder in the status bar). */
  skipped: boolean
}

export const UPDATE_CHECK_ERRORS = ['network', 'rateLimited', 'noRelease', 'invalid'] as const
export type UpdateCheckErrorCode = (typeof UPDATE_CHECK_ERRORS)[number]

export interface UpdateCheckResult {
  /** After the check (unchanged when it failed). */
  status: UpdateStatus
  error: { code: UpdateCheckErrorCode; detail: string } | null
}

/** [major, minor, patch] of "1.2.3" or "v1.2.3"; null for anything else (pre-releases too). */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** <0, 0 or >0 like a sort comparator; versions that do not parse compare as equal. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return 0
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

export function releaseUrl(version: string): string {
  return `${APP_SOURCE_URL}/releases/tag/v${version}`
}

/** The version and date of GitHub's "latest release" response; null when it is not one. */
export function parseLatestRelease(
  json: unknown
): { version: string; publishedAt: string | null } | null {
  if (typeof json !== 'object' || json === null) return null
  const release = json as Record<string, unknown>
  if (release.draft === true || release.prerelease === true) return null
  if (typeof release.tag_name !== 'string') return null
  const parsed = parseVersion(release.tag_name)
  if (!parsed) return null
  const published = release.published_at
  return {
    version: parsed.join('.'),
    publishedAt:
      typeof published === 'string' && !Number.isNaN(Date.parse(published)) ? published : null
  }
}
