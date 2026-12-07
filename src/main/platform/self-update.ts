/**
 * Whether this copy of Hachi can replace itself with a new version (decision 151).
 * The facts are gathered here (every platform branch lives in this folder); the rule is
 * `selfUpdateBlocker`, kept pure for the unit tests.
 */
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { app } from 'electron'
import type { SelfUpdateBlocker } from '@shared/update'

/**
 * Put next to app-update.yml (in Resources) by electron-builder.config.mjs, only for Developer
 * ID builds of macOS: Squirrel.Mac refuses ad-hoc signed apps.
 */
export const SELF_UPDATE_MARKER = 'self-update.json'

export interface SelfUpdateFacts {
  platform: NodeJS.Platform
  isPackaged: boolean
  /** Windows: the portable exe sets PORTABLE_EXECUTABLE_DIR. */
  portable: boolean
  /** macOS: the Developer ID marker file is in Resources. */
  signedForUpdates: boolean
  /** macOS: /Applications or ~/Applications (not the dmg, not App Translocation). */
  inApplicationsFolder: boolean
  /** macOS: the folder holding Hachi.app can be written (the update replaces the bundle). */
  folderWritable: boolean
}

export function selfUpdateBlocker(facts: SelfUpdateFacts): SelfUpdateBlocker | null {
  if (!facts.isPackaged) return 'dev'
  if (facts.platform === 'win32') return facts.portable ? 'portable' : null
  if (facts.platform === 'darwin') {
    if (!facts.signedForUpdates) return 'unsigned'
    if (!facts.inApplicationsFolder || !facts.folderWritable) return 'readOnly'
    return null
  }
  return 'unsupported'
}

async function exists(file: string, mode: number): Promise<boolean> {
  try {
    await access(file, mode)
    return true
  } catch {
    return false
  }
}

/** The facts of the running app. */
export async function currentSelfUpdateFacts(): Promise<SelfUpdateFacts> {
  const darwin = process.platform === 'darwin'
  // …/Hachi.app/Contents/MacOS/Hachi → …/
  const bundleParent = path.resolve(path.dirname(app.getPath('exe')), '..', '..', '..')
  return {
    platform: process.platform,
    isPackaged: app.isPackaged,
    portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
    signedForUpdates:
      darwin &&
      (await exists(path.join(process.resourcesPath, SELF_UPDATE_MARKER), constants.R_OK)),
    inApplicationsFolder: darwin && app.isInApplicationsFolder(),
    folderWritable: darwin && (await exists(bundleParent, constants.W_OK))
  }
}
