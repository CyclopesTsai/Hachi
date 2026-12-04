import { create } from 'zustand'
import type { UpdateCheckResult, UpdateStatus } from '@shared/update'
import { errorMessage, unwrap } from '@renderer/lib/ipc'

/** Newer version on GitHub Releases (decision 150): status bar reminder and dialog. */
interface UpdateState {
  status: UpdateStatus | null
  dialogOpen: boolean
  checking: boolean
  /** Why the last check from the dialog failed. */
  error: UpdateCheckResult['error']
  load(): Promise<void>
  statusChanged(status: UpdateStatus): void
  /** Opens the dialog with what is known (the status bar reminder). */
  show(): void
  /** Opens the dialog and asks GitHub now (menu, settings). */
  checkNow(): Promise<void>
  close(): void
  skip(version: string | null): Promise<void>
}

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  status: null,
  dialogOpen: false,
  checking: false,
  error: null,

  async load() {
    const status = await unwrap(window.hachi.update.getStatus()).catch(() => null)
    if (status) set({ status })
  },

  statusChanged(status) {
    set({ status })
  },

  show() {
    set({ dialogOpen: true, checking: false, error: null })
  },

  async checkNow() {
    if (get().checking) return set({ dialogOpen: true })
    set({ dialogOpen: true, checking: true, error: null })
    try {
      const result = await unwrap(window.hachi.update.check())
      set({ status: result.status, error: result.error })
    } catch (error) {
      set({ error: { code: 'network', detail: errorMessage(error) } })
    } finally {
      set({ checking: false })
    }
  },

  close() {
    set({ dialogOpen: false })
  },

  async skip(version) {
    const status = await unwrap(window.hachi.update.skip({ version })).catch(() => null)
    if (status) set({ status })
  }
}))
