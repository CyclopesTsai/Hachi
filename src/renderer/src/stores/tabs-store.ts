import { create } from 'zustand'
import type { ContainerSettingsData, HttpResult } from '@shared/http'
import type { VariablesChangedEvent } from '@shared/ipc/api'
import type { HistoryEntry } from '@shared/schemas/history'
import type { MockSettings } from '@shared/schemas/mock'
import { httpRequestSchema, type HttpRequest } from '@shared/schemas/http-request'
import { wsRequestSchema, type WsRequest } from '@shared/schemas/ws-request'
import type { SessionData } from '@shared/schemas/session'
import { findNode, isSelfOrDescendant, type WorkspaceTree } from '@shared/tree'
import {
  ENVIRONMENTS_TAB_KEY,
  collectionIdOf,
  contextParentId,
  createDraftTab,
  createEnvironmentsTab,
  createExampleTab,
  createMockTab,
  exampleTabKey,
  mockSettingsOf,
  mockTabKey,
  createItemTab,
  createRunnerTab,
  fromSession,
  insertTab,
  moveTab,
  isDraftTab,
  isRequestLike,
  isTabDirty,
  itemTabKey,
  nextActiveKey,
  parentIdOf,
  runnerTabKey,
  syncTabsWithTree,
  tabItemId,
  withSubTab,
  type ContainerContent,
  type ContainerTab,
  type EnvironmentsTab,
  type ExampleTab,
  type MockTab,
  type RequestLikeTab,
  type RequestTab,
  type SubTabArea,
  type Tab,
  type TabKey,
  type WsComposer,
  type WsTab
} from '@renderer/features/tabs/tab-model'
import {
  changedSubTabs,
  EditHistory,
  isEditable,
  restoredDraft,
  type EditableTab,
  type EditDirection
} from '@renderer/features/tabs/edit-history'
import { errorMessage, unwrap } from '@renderer/lib/ipc'
import { hasScripts } from '@shared/scripts'
import { useAppStore } from './app-store'
import { useRunnerStore } from './runner-store'
import { useEnvStore } from './env-store'
import { useTreeStore } from './tree-store'
import { isLive, useWsStore } from './ws-store'

export type ReloadScope = { scope: 'workspace' } | { scope: 'item'; id: string }

/** "Save / Don't save / Cancel" (or "Discard / Cancel") about some unsaved tabs. */
export interface UnsavedPrompt {
  keys: TabKey[]
  /** save: closing / leaving. discard: re-reading files replaces the edits. */
  mode: 'save' | 'discard'
  resolve(proceed: boolean): void
}

/** "信任這個 Workspace 的腳本？" before the first script runs (decision 84). */
export type TrustChoice = 'trust' | 'skip' | 'cancel'
export interface TrustPrompt {
  resolve(choice: TrustChoice): void
}

/** "允許讀取 Workspace 外的檔案？" for {{$file:…}} (decision 134). */
export interface FileTrustPrompt {
  files: string[]
  resolve(allow: boolean): void
}

/** The "Save As" dialog for an unsaved request. */
export interface SaveAsRequest {
  key: TabKey
  resolve(saved: boolean): void
}

interface TabsState {
  tabs: Tab[]
  activeKey: TabKey | null
  prompt: UnsavedPrompt | null
  saveAs: SaveAsRequest | null
  trustPrompt: TrustPrompt | null
  fileTrustPrompt: FileTrustPrompt | null
  /** Full text of "large" bodies the user chose to display, by run id. */
  fullBodies: Record<string, string>
  /** Set once the session of the current Workspace was restored (enables saving it). */
  sessionReady: boolean

  reset(): void
  restore(session: SessionData): void
  activate(key: TabKey): void
  /** Opens a tree item; `preview` (single click) reuses the preview tab. */
  openItem(id: string, options?: { preview?: boolean }): void
  openEnvironments(): void
  /** Opens (or shows) a Mock Server's tab (decision 133). */
  openMock(id: string): void
  updateMock(key: TabKey, change: (draft: MockSettings) => MockSettings): void
  /** Closes the tab of a deleted Mock Server without asking. */
  dropMock(id: string): void
  /** New unsaved HTTP or WebSocket request ("+" button). */
  newRequest(type?: 'http' | 'websocket'): void
  /** Opens the Collection Runner for a Collection / folder (Phase 5c). */
  openRunner(targetId: string): void
  /** Opens a saved result (decision 140); a single click gives a preview tab. */
  openExample(id: string, options?: { preview?: boolean }): void
  /** Opens a request (e.g. from a cURL import) as a new unsaved tab. */
  openDraft(request: HttpRequest): void
  /** Opens a history entry as a new unsaved request. */
  /**
   * Opens a history entry as an unsaved request: a preview tab on a single click
   * (decision 137), pinned with `preview: false` (double click). Reuses its tab.
   */
  openHistoryEntry(entry: HistoryEntry, options?: { preview?: boolean }): Promise<void>
  pin(key: TabKey): void
  /** Remembers the selected sub-tab of a tab (decision 148). */
  setSubTab(key: TabKey, area: SubTabArea, value: string): void
  /** Moves a tab within the strip (dragged, issue #8). */
  move(key: TabKey, toIndex: number): void
  /** Closes a tab, asking first if it has unsaved changes. Resolves false if cancelled. */
  close(key: TabKey): Promise<boolean>
  closeOthers(key: TabKey): Promise<void>
  closeAll(): Promise<boolean>
  /** CmdOrCtrl+W: the active tab, or the window when no tab is open. */
  closeActive(): Promise<void>

  updateRequest(key: TabKey, change: (draft: HttpRequest) => HttpRequest): void
  updateWs(key: TabKey, change: (draft: WsRequest) => WsRequest): void
  /** The message being written in a WebSocket tab (does not make the tab dirty). */
  updateComposer(key: TabKey, composer: WsComposer): void
  updateContainer(key: TabKey, change: (draft: ContainerContent) => ContainerContent): void
  updateEnvironment(
    key: TabKey,
    change: (draft: NonNullable<EnvironmentsTab['draft']>) => NonNullable<EnvironmentsTab['draft']>
  ): void
  /** Undoes / redoes the last edit of the active tab (issue #10). */
  stepEdit(direction: EditDirection): void
  /** Shows another environment in the manager tab (asks about unsaved edits first). */
  selectEnvironment(id: string | null): Promise<void>
  createEnvironment(name: string): Promise<void>
  duplicateEnvironment(id: string): Promise<void>
  deleteEnvironment(id: string): Promise<void>

  /** Saves a tab (the active one by default). Unsaved requests open "Save As". */
  save(key?: TabKey | null): Promise<boolean>
  requestSaveAs(key: TabKey): Promise<boolean>
  /** Called by the Save As dialog; throws so the dialog can show the error. */
  commitSaveAs(parentId: string, name: string): Promise<void>
  cancelSaveAs(): void

  send(key: TabKey): Promise<void>
  resolveTrust(choice: TrustChoice): void
  cancel(key: TabKey): Promise<void>
  showFullBody(key: TabKey, runId: string): Promise<void>
  downloadResponse(key: TabKey, runId: string): Promise<string | null>

  /** Re-reads files from disk, asking first if that replaces unsaved edits. */
  /**
   * Re-reads files. `keepUnsaved`: tabs with unsaved edits keep them without asking
   * (after a Git branch switch, where the user was already asked).
   */
  reload(target: ReloadScope, options?: { keepUnsaved?: boolean }): Promise<void>
  /** Asks to save unsaved tabs first (switching a Git branch). False when cancelled. */
  askSaveUnsaved(): Promise<boolean>
  /** Before switching / closing the Workspace or the window. Resolves false if cancelled. */
  guardLeave(): Promise<boolean>
  resolvePrompt(choice: 'save' | 'discard' | 'cancel'): Promise<void>
  /** Re-reads inherited headers / auth of every open tab (after containers changed). */
  refreshInherited(): Promise<void>
  /** Re-reads environment / Collection tabs (without unsaved edits) a script changed. */
  variablesChanged(event: VariablesChangedEvent): void
  /** Applies a tree change (deleted / renamed items). */
  treeChanged(tree: WorkspaceTree): void
}

const tree = () => useTreeStore.getState().tree

/** Whether the current Workspace's scripts are trusted on this computer (decision 84). */
export function scriptsTrusted(): boolean {
  const { config, currentWorkspace } = useAppStore.getState()
  return !!currentWorkspace && !!config?.scripts.trustedWorkspaces.includes(currentWorkspace.path)
}

function newHttpRequest(): HttpRequest {
  return httpRequestSchema.parse({
    version: 1,
    id: crypto.randomUUID(),
    type: 'http',
    name: 'New Request'
  })
}

function newWsRequest(): WsRequest {
  return wsRequestSchema.parse({
    version: 1,
    id: crypto.randomUUID(),
    type: 'websocket',
    name: 'New WebSocket'
  })
}

/** A connected (or connecting) WebSocket tab: closing it drops the connection and its log. */
function isLiveTab(tab: Tab): boolean {
  return tab.kind === 'websocket' && isLive(useWsStore.getState().sessions[tab.uid])
}

/** Tabs that need a confirmation before they go away: unsaved or connected. */
const attentionKeys = (tabs: readonly Tab[]) =>
  tabs.filter((t) => isTabDirty(t) || isLiveTab(t)).map((t) => t.key)

/** What the container editor edits, from what main returns. */
const containerContent = (data: ContainerSettingsData): ContainerContent => ({
  headers: data.headers,
  auth: data.auth,
  variables: data.variables,
  scripts: data.scripts,
  scriptFlow: data.scriptFlow
})

/**
 * Undo / redo of each tab by `uid` (decision 149): only in memory, and outside the tab list
 * so it never affects saving, the session or re-rendering.
 */
const histories = new Map<string, EditHistory<unknown>>()
let composing = false

/** The next edit of every tab is an undo step of its own. */
export function sealEdits(): void {
  for (const history of histories.values()) history.seal()
}

/** An input method started / finished composing (its input is one undo step). */
export function setComposing(value: boolean): void {
  composing = value
}

export const useTabsStore = create<TabsState>()((set, get) => {
  const find = (key: TabKey) => get().tabs.find((t) => t.key === key)

  /** Replaces a tab (looked up by key) with `change(tab)`. */
  function patch<T extends Tab>(key: TabKey, change: (tab: T) => T): void {
    set((s) => ({ tabs: s.tabs.map((t) => (t.key === key ? change(t as T) : t)) }))
  }

  /** Edits a tab's draft (if it is that kind and loaded), remembering it for undo. */
  function edit<T extends EditableTab>(
    key: TabKey,
    kind: T['kind'],
    change: (draft: NonNullable<T['draft']>) => T['draft']
  ): void {
    const tab = find(key) as T | undefined
    if (tab?.kind !== kind || !tab.draft) return
    const draft = change(tab.draft as NonNullable<T['draft']>)
    let history = histories.get(tab.uid)
    if (!history) histories.set(tab.uid, (history = new EditHistory()))
    history.record(tab.draft, draft, { now: Date.now(), composing })
    patch<T>(key, (t) => ({ ...t, preview: false, draft }))
  }

  function setActive(key: TabKey | null): void {
    sealEdits()
    set({ activeKey: key })
    const tab = key ? find(key) : undefined
    const itemId = tab ? tabItemId(tab) : null
    // Keep the tree selection in step with the active tab (without opening anything).
    if (itemId && useTreeStore.getState().selectedId !== itemId) {
      useTreeStore.getState().reveal(itemId)
    }
    if (tab && tab.status === 'idle') void load(tab.key)
  }

  function ensureCollectionVariables(tab: Tab): void {
    const id = tab.kind === 'container' ? tab.itemId : contextParentId(tab, tree())
    const collectionId = collectionIdOf(tree(), id)
    if (collectionId) void useEnvStore.getState().ensureCollectionVariables(collectionId)
  }

  async function load(key: TabKey): Promise<void> {
    const tab = find(key)
    if (!tab || tab.kind === 'static' || tab.kind === 'runner') return
    if (isRequestLike(tab) && !tab.itemId) return
    patch(key, (t) => ({ ...t, status: 'loading', loadError: null }))
    try {
      if (isRequestLike(tab)) {
        const id = tab.itemId as string
        const { request, inherited } = await unwrap(window.hachi.request.get({ id }))
        if (request.type !== (tab.kind === 'request' ? 'http' : 'websocket')) {
          throw new Error('The request type changed; reload the Workspace')
        }
        patch<RequestLikeTab>(
          key,
          (t) =>
            ({
              ...t,
              status: 'ready',
              saved: request,
              draft: request,
              inherited,
              version: t.version + 1
            }) as RequestLikeTab
        )
      } else if (tab.kind === 'container') {
        const data = await unwrap(window.hachi.container.get({ id: tab.itemId }))
        const content = containerContent(data)
        if (data.kind === 'collection') {
          useEnvStore.getState().setCollectionVariables(tab.itemId, data.variables)
        }
        patch<ContainerTab>(key, (t) => ({
          ...t,
          status: 'ready',
          containerKind: data.kind,
          saved: content,
          draft: content,
          inherited: data.inherited,
          version: t.version + 1
        }))
      } else if (tab.kind === 'example') {
        const data = await unwrap(window.hachi.example.get({ id: tab.exampleId }))
        patch<ExampleTab>(key, (t) => ({ ...t, status: 'ready', data, version: t.version + 1 }))
      } else if (tab.kind === 'mock') {
        const mock = await unwrap(window.hachi.mock.get({ id: tab.mockId }))
        const settings = mockSettingsOf(mock)
        patch<MockTab>(key, (t) => ({
          ...t,
          status: 'ready',
          saved: settings,
          draft: settings,
          version: t.version + 1
        }))
      } else {
        const list = await useEnvStore.getState().loadList()
        const valid = list.filter((e) => !e.error)
        const keep = valid.find((e) => e.id === tab.selectedId)
        const activeId = useEnvStore.getState().activeId
        const selectedId =
          keep?.id ?? valid.find((e) => e.id === activeId)?.id ?? valid[0]?.id ?? null
        const env = selectedId ? await unwrap(window.hachi.env.get({ id: selectedId })) : null
        patch<EnvironmentsTab>(key, (t) => ({
          ...t,
          status: 'ready',
          selectedId,
          saved: env,
          draft: env,
          version: t.version + 1
        }))
      }
      // What was read replaces the edits: nothing to go back to.
      histories.delete(tab.uid)
      const loaded = find(key)
      if (loaded) ensureCollectionVariables(loaded)
    } catch (error) {
      patch(key, (t) => ({ ...t, status: 'error', loadError: errorMessage(error) }))
    }
  }

  function addTab(tab: Tab): void {
    set((s) => ({ tabs: insertTab(s.tabs, tab, s.activeKey) }))
    setActive(tab.key)
  }

  function removeTab(key: TabKey): void {
    const tab = find(key)
    if (tab?.kind === 'request' && tab.runId) void window.hachi.http.cancel({ runId: tab.runId })
    if (tab?.kind === 'websocket') useWsStore.getState().remove(tab.uid)
    if (tab?.kind === 'runner') useRunnerStore.getState().remove(tab.uid)
    const next = nextActiveKey(get().tabs, key, get().activeKey)
    set((s) => ({ tabs: s.tabs.filter((t) => t.key !== key) }))
    setActive(next)
  }

  /** Shows the unsaved-changes prompt. Resolves true to go ahead. */
  function ask(keys: TabKey[], mode: UnsavedPrompt['mode']): Promise<boolean> {
    if (keys.length === 0) return Promise.resolve(true)
    if (get().prompt || get().saveAs) return Promise.resolve(false)
    if (!keys.includes(get().activeKey ?? '')) setActive(keys[0] as TabKey)
    return new Promise((resolve) => set({ prompt: { keys, mode, resolve } }))
  }

  const dirtyKeys = (tabs: readonly Tab[]) => tabs.filter(isTabDirty).map((t) => t.key)

  /** After saving, keep edits typed meanwhile: only the saved snapshot moves forward. */
  function afterSave<T extends Tab & { saved: unknown; draft: unknown }>(
    key: TabKey,
    sent: unknown,
    saved: T['saved']
  ): void {
    sealEdits()
    patch<T>(key, (t) => {
      const unchanged = JSON.stringify(t.draft) === JSON.stringify(sent)
      return { ...t, saving: false, saved, draft: unchanged ? saved : t.draft }
    })
  }

  return {
    tabs: [],
    activeKey: null,
    prompt: null,
    saveAs: null,
    trustPrompt: null,
    fileTrustPrompt: null,
    fullBodies: {},
    sessionReady: false,

    reset() {
      get().prompt?.resolve(false)
      get().saveAs?.resolve(false)
      get().trustPrompt?.resolve('cancel')
      get().fileTrustPrompt?.resolve(false)
      set({
        tabs: [],
        activeKey: null,
        prompt: null,
        saveAs: null,
        trustPrompt: null,
        fileTrustPrompt: null,
        fullBodies: {},
        sessionReady: false
      })
    },

    restore(session) {
      const { tabs, activeKey } = fromSession(session, tree())
      set({ tabs, activeKey: null, sessionReady: true })
      setActive(activeKey)
    },

    activate(key) {
      if (find(key)) setActive(key)
    },

    openItem(id, options = {}) {
      const preview = options.preview ?? true
      const node = findNode(tree(), id)?.node
      if (!node) return
      const existing = find(itemTabKey(id))
      if (existing) {
        if (!preview) get().pin(existing.key)
        setActive(existing.key)
        return
      }
      addTab(createItemTab(node, preview))
    },

    openEnvironments() {
      const existing = find(ENVIRONMENTS_TAB_KEY)
      if (existing) setActive(existing.key)
      else addTab(createEnvironmentsTab())
    },

    openMock(id) {
      const existing = find(mockTabKey(id))
      if (existing) setActive(existing.key)
      else addTab(createMockTab(id))
    },

    updateMock(key, change) {
      edit<MockTab>(key, 'mock', change)
    },

    dropMock(id) {
      if (find(mockTabKey(id))) removeTab(mockTabKey(id))
    },

    newRequest(type = 'http') {
      addTab(
        type === 'websocket'
          ? createDraftTab(newWsRequest(), { parentId: null })
          : createDraftTab(newHttpRequest(), { parentId: null })
      )
    },

    openRunner(targetId) {
      const existing = find(runnerTabKey(targetId))
      if (existing) {
        setActive(existing.key)
        return
      }
      const tab = createRunnerTab(targetId)
      useRunnerStore.getState().open(tab.uid, targetId)
      addTab(tab)
    },

    openExample(id, options = {}) {
      const preview = options.preview ?? true
      const existing = find(exampleTabKey(id))
      if (existing) {
        if (!preview) get().pin(existing.key)
        setActive(existing.key)
        return
      }
      addTab(createExampleTab(id, preview))
    },

    openDraft(request) {
      addTab(createDraftTab(request, { parentId: null }))
    },

    async openHistoryEntry(entry, options = {}) {
      const preview = options.preview ?? true
      const opened = () => get().tabs.find((t) => t.historyId === entry.id)
      const reuse = (tab: Tab) => {
        if (!preview) get().pin(tab.key)
        setActive(tab.key)
      }
      const existing = opened()
      if (existing) return reuse(existing)
      const source = entry.requestId ? findNode(tree(), entry.requestId) : undefined
      const parentId = source ? parentIdOf(tree(), entry.requestId as string) : null
      const inherited = await unwrap(window.hachi.request.getInherited({ parentId })).catch(
        () => undefined
      )
      // A click while this was loading may have opened it already (double click).
      const meanwhile = opened()
      if (meanwhile) return reuse(meanwhile)
      const request = { ...entry.request, id: crypto.randomUUID() }
      addTab(createDraftTab(request, { parentId, inherited, preview, historyId: entry.id }))
    },

    pin(key) {
      if (find(key)?.preview) patch(key, (t) => ({ ...t, preview: false }))
    },

    setSubTab(key, area, value) {
      const tab = find(key)
      if (tab && withSubTab(tab, area, value) !== tab) {
        patch(key, (t) => withSubTab(t, area, value))
      }
    },

    move(key, toIndex) {
      set((s) => ({ tabs: moveTab(s.tabs, key, toIndex) }))
    },

    async close(key) {
      const tab = find(key)
      if (!tab) return true
      if ((isTabDirty(tab) || isLiveTab(tab)) && !(await ask([key], 'save'))) return false
      removeTab(key)
      return true
    },

    async closeOthers(key) {
      const others = get().tabs.filter((t) => t.key !== key)
      if (!(await ask(attentionKeys(others), 'save'))) return
      for (const t of others) removeTab(t.key)
      setActive(key)
    },

    async closeAll() {
      if (!(await ask(attentionKeys(get().tabs), 'save'))) return false
      for (const t of get().tabs) removeTab(t.key)
      return true
    },

    async closeActive() {
      const key = get().activeKey
      if (key) await get().close(key)
      else window.close()
    },

    updateRequest(key, change) {
      edit<RequestTab>(key, 'request', change)
    },

    updateWs(key, change) {
      edit<WsTab>(key, 'websocket', change)
    },

    updateComposer(key, composer) {
      patch<WsTab>(key, (t) => (t.kind === 'websocket' ? { ...t, composer } : t))
    },

    updateContainer(key, change) {
      edit<ContainerTab>(key, 'container', change)
    },

    updateEnvironment(key, change) {
      edit<EnvironmentsTab>(key, 'environments', change)
    },

    stepEdit(direction) {
      const tab = find(get().activeKey ?? '')
      if (!tab || !isEditable(tab) || tab.status !== 'ready' || !tab.draft) return
      const before = tab.draft
      const next = histories
        .get(tab.uid)
        ?.step(direction, before, (d) => restoredDraft(tab, d as typeof before))
      if (!next) return
      patch<EditableTab>(tab.key, (t) => ({ ...t, preview: false, draft: next }) as EditableTab)
      // Show what changed: its sub-tab, and which script.
      const { editor, scriptPhase } = changedSubTabs(tab.kind, before, next)
      if (editor[0] && !editor.includes(tab.subTabs.editor ?? '')) {
        get().setSubTab(tab.key, 'editor', editor[0])
      }
      if (scriptPhase) get().setSubTab(tab.key, 'scriptPhase', scriptPhase)
    },

    async selectEnvironment(id) {
      const tab = find(ENVIRONMENTS_TAB_KEY)
      if (!tab || tab.kind !== 'environments' || tab.selectedId === id) return
      if (isTabDirty(tab) && !(await ask([tab.key], 'save'))) return
      patch<EnvironmentsTab>(tab.key, (t) => ({ ...t, selectedId: id }))
      await load(tab.key)
    },

    async createEnvironment(name) {
      const { id, list } = await unwrap(window.hachi.env.create({ name }))
      useEnvStore.getState().setList(list)
      await get().selectEnvironment(id)
    },

    async duplicateEnvironment(id) {
      const result = await unwrap(window.hachi.env.duplicate({ id }))
      useEnvStore.getState().setList(result.list)
      await get().selectEnvironment(result.id)
    },

    async deleteEnvironment(id) {
      const list = await unwrap(window.hachi.env.delete({ id }))
      useEnvStore.getState().setList(list)
      const tab = find(ENVIRONMENTS_TAB_KEY)
      if (tab?.kind === 'environments' && tab.selectedId === id) {
        // The deleted environment's edits are gone with it.
        patch<EnvironmentsTab>(tab.key, (t) => ({
          ...t,
          selectedId: null,
          saved: null,
          draft: null
        }))
        await load(tab.key)
      }
    },

    async save(keyInput) {
      const key = keyInput ?? get().activeKey
      const tab = key ? find(key) : undefined
      if (!tab || tab.kind === 'static' || tab.status !== 'ready') return true
      if (isDraftTab(tab)) return get().requestSaveAs(tab.key)
      patch(tab.key, (t) => ({ ...t, saving: true, saveError: null, preview: false }))
      try {
        if (isRequestLike(tab) && tab.draft && tab.itemId) {
          const sent = tab.draft
          const { request, tree: next } = await unwrap(
            window.hachi.request.save({ id: tab.itemId, request: sent })
          )
          useTreeStore.getState().applyTree(next)
          afterSave<RequestLikeTab>(tab.key, sent, request as RequestLikeTab['saved'])
        } else if (tab.kind === 'container' && tab.draft) {
          const sent = tab.draft
          const data = await unwrap(window.hachi.container.save({ id: tab.itemId, ...sent }))
          const saved = containerContent(data)
          afterSave<ContainerTab>(tab.key, sent, saved)
          if (data.kind === 'collection') {
            useEnvStore.getState().setCollectionVariables(tab.itemId, data.variables)
          }
          void get().refreshInherited()
        } else if (tab.kind === 'mock' && tab.draft) {
          const sent = tab.draft
          const saved = await unwrap(window.hachi.mock.save({ id: tab.mockId, settings: sent }))
          afterSave<MockTab>(tab.key, sent, mockSettingsOf(saved))
        } else if (tab.kind === 'environments' && tab.draft) {
          const sent = tab.draft
          const saved = await unwrap(window.hachi.env.save(sent))
          afterSave<EnvironmentsTab>(tab.key, sent, saved)
          const list = await useEnvStore.getState().loadList()
          useEnvStore.getState().environmentChanged(saved, list)
        } else {
          patch(tab.key, (t) => ({ ...t, saving: false }))
        }
        return true
      } catch (error) {
        patch(tab.key, (t) => ({ ...t, saving: false, saveError: errorMessage(error) }))
        return false
      }
    },

    requestSaveAs(key) {
      if (get().saveAs) return Promise.resolve(false)
      setActive(key)
      return new Promise((resolve) => set({ saveAs: { key, resolve } }))
    },

    async commitSaveAs(parentId, name) {
      const pending = get().saveAs
      const tab = pending ? find(pending.key) : undefined
      if (!pending || !tab || !isRequestLike(tab) || !tab.draft) return
      const sent = tab.draft
      const result = await unwrap(window.hachi.request.saveAs({ parentId, name, request: sent }))
      useTreeStore.getState().applyTree(result.tree)
      const inherited = await unwrap(window.hachi.request.getInherited({ parentId })).catch(
        () => tab.inherited
      )
      const newKey = itemTabKey(result.id)
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.key !== pending.key || !isRequestLike(t)) return t
          const unchanged = JSON.stringify(t.draft) === JSON.stringify(sent)
          return {
            ...t,
            key: newKey,
            itemId: result.id,
            draftParentId: null,
            draftName: result.request.name,
            preview: false,
            saved: result.request,
            draft: unchanged ? result.request : t.draft,
            inherited
          } as RequestLikeTab
        }),
        activeKey: s.activeKey === pending.key ? newKey : s.activeKey,
        saveAs: null
      }))
      useTreeStore.getState().reveal(result.id)
      pending.resolve(true)
    },

    cancelSaveAs() {
      const pending = get().saveAs
      set({ saveAs: null })
      pending?.resolve(false)
    },

    async send(key) {
      const tab = find(key)
      if (tab?.kind !== 'request' || !tab.draft || tab.runId) return
      const request = tab.draft
      let skipScripts = false
      if ((hasScripts(request.scripts) || tab.inherited.scripts.length > 0) && !scriptsTrusted()) {
        const choice = await askScriptTrust()
        if (choice === 'cancel') return
        skipScripts = choice === 'skip'
      }
      const current = find(key)
      if (current?.kind !== 'request' || current.runId) return
      const runId = crypto.randomUUID()
      patch<RequestTab>(key, (t) => ({ ...t, runId, preview: false }))
      let result: HttpResult
      try {
        result = await unwrap(
          window.hachi.http.send({
            runId,
            requestId: tab.itemId,
            parentId: contextParentId(tab, tree()),
            environmentId: useEnvStore.getState().activeId,
            request,
            skipScripts
          })
        )
      } catch (error) {
        result = {
          kind: 'error',
          runId,
          code: 'UNKNOWN',
          message: errorMessage(error),
          url: request.url,
          timings: { totalMs: 0 },
          unresolvedVariables: []
        }
      }
      // The tab may have been renamed (Save As) or closed while the request ran.
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.kind === 'request' && t.runId === runId ? { ...t, runId: null, result } : t
        )
      }))
      // {{$file:…}} outside the Workspace: ask once, then send again (decision 134).
      if (result.kind === 'error' && result.untrustedFiles?.length) {
        if (await askFileTrust(result.untrustedFiles)) await get().send(key)
      }
    },

    variablesChanged(event) {
      for (const t of get().tabs) {
        if (isTabDirty(t)) continue
        if (
          t.kind === 'environments' &&
          event.environmentId &&
          t.selectedId === event.environmentId
        ) {
          void load(t.key)
        }
        if (t.kind === 'container' && event.collectionId && t.itemId === event.collectionId) {
          void load(t.key)
        }
      }
    },

    resolveTrust(choice) {
      get().trustPrompt?.resolve(choice)
    },

    async cancel(key) {
      const tab = find(key)
      if (tab?.kind === 'request' && tab.runId) {
        await window.hachi.http.cancel({ runId: tab.runId })
      }
    },

    async showFullBody(key, runId) {
      try {
        const text = await unwrap(window.hachi.http.getBody({ runId }))
        set((s) => ({ fullBodies: { ...s.fullBodies, [runId]: text } }))
      } catch (error) {
        patch(key, (t) => ({ ...t, saveError: errorMessage(error) }))
      }
    },

    async downloadResponse(key, runId) {
      try {
        return await unwrap(window.hachi.http.saveResponse({ runId }))
      } catch (error) {
        patch(key, (t) => ({ ...t, saveError: errorMessage(error) }))
        return null
      }
    },

    async reload(target, options) {
      const node = target.scope === 'item' ? findNode(tree(), target.id)?.node : undefined
      const affected = get().tabs.filter((t) => {
        if (options?.keepUnsaved && isTabDirty(t)) return false
        if (target.scope === 'workspace') return !isDraftTab(t)
        const id = tabItemId(t)
        return id !== null && (node ? isSelfOrDescendant(node, id) : id === target.id)
      })
      if (!(await ask(dirtyKeys(affected), 'discard'))) return
      try {
        useTreeStore.getState().applyTree(await unwrap(window.hachi.tree.reload(target)))
      } catch (error) {
        useTreeStore.setState({ error: errorMessage(error) })
        return
      }
      if (target.scope === 'workspace') {
        const env = useEnvStore.getState()
        env.clearCollectionVariables()
        await env.loadList()
        await env.setActive(env.activeId)
      }
      // Tabs of items that still exist re-read their files.
      for (const t of affected) {
        const current = find(t.key)
        if (!current) continue
        patch(t.key, (x) => ({ ...x, status: 'idle' }))
        if (get().activeKey === t.key || current.status !== 'idle') await load(t.key)
      }
    },

    askSaveUnsaved() {
      return ask(dirtyKeys(get().tabs), 'save')
    },

    guardLeave() {
      return ask(attentionKeys(get().tabs), 'save')
    },

    async resolvePrompt(choice) {
      const prompt = get().prompt
      if (!prompt) return
      set({ prompt: null })
      if (choice === 'cancel') return prompt.resolve(false)
      if (choice === 'discard') return prompt.resolve(true)
      // Connected-but-saved tabs only need the confirmation, not a save.
      for (const key of prompt.keys) {
        const tab = find(key)
        if (tab && isTabDirty(tab) && !(await get().save(key))) return prompt.resolve(false)
      }
      prompt.resolve(true)
    },

    async refreshInherited() {
      for (const tab of get().tabs) {
        if ((tab.kind !== 'request' && tab.kind !== 'container') || tab.status !== 'ready') continue
        const parentId = contextParentId(tab, tree())
        try {
          const inherited = await unwrap(window.hachi.request.getInherited({ parentId }))
          patch<RequestTab | ContainerTab>(tab.key, (t) => ({ ...t, inherited }))
        } catch {
          // The parent may have just been deleted; the next tree change syncs the tab.
        }
      }
    },

    treeChanged(next) {
      const before = get().tabs
      const tabs = syncTabsWithTree(before, next)
      const keys = new Set(tabs.map((t) => t.key))
      let activeKey = get().activeKey
      if (activeKey && !keys.has(activeKey)) {
        const index = before.findIndex((t) => t.key === activeKey)
        const survivor = [...before.slice(index + 1), ...before.slice(0, index).reverse()].find(
          (t) => keys.has(t.key)
        )
        activeKey = survivor?.key ?? null
      }
      set({ tabs })
      if (activeKey !== get().activeKey) setActive(activeKey)
      else if (activeKey && find(activeKey)?.status === 'idle') void load(activeKey)
      void get().refreshInherited()
    }
  }
})

// Follow tree changes (renames, deletions, moves) of the current Workspace.
useTreeStore.subscribe((state, prev) => {
  if (state.tree === prev.tree || !state.loaded) return
  if (state.tree.workspaceId !== prev.tree.workspaceId) return
  useTabsStore.getState().treeChanged(state.tree)
})

// Closed tabs take their undo history with them.
useTabsStore.subscribe((state, prev) => {
  if (state.tabs === prev.tabs || histories.size === 0) return
  const open = new Set(state.tabs.map((t) => t.uid))
  for (const uid of histories.keys()) if (!open.has(uid)) histories.delete(uid)
})

export { isTabDirty }

/** Asks to let this Workspace read files outside its folder; stores the answer if yes. */
export async function askFileTrust(files: string[]): Promise<boolean> {
  const allow = await new Promise<boolean>((resolve) =>
    useTabsStore.setState({ fileTrustPrompt: { files, resolve } })
  )
  useTabsStore.setState({ fileTrustPrompt: null })
  if (!allow) return false
  try {
    const config = await unwrap(window.hachi.workspace.setFileTrust({ trusted: true }))
    useAppStore.getState().configChanged(config)
    return true
  } catch (error) {
    useAppStore.getState().setNotice(errorMessage(error))
    return false
  }
}

/**
 * "信任這個 Workspace 的腳本？" (decision 84). "trust" stores the trust before resolving;
 * resolves "cancel" if storing it failed.
 */
export async function askScriptTrust(): Promise<TrustChoice> {
  const choice = await new Promise<TrustChoice>((resolve) =>
    useTabsStore.setState({ trustPrompt: { resolve } })
  )
  useTabsStore.setState({ trustPrompt: null })
  if (choice !== 'trust') return choice
  try {
    const config = await unwrap(window.hachi.workspace.setScriptTrust({ trusted: true }))
    useAppStore.getState().configChanged(config)
    return 'trust'
  } catch (error) {
    useAppStore.getState().setNotice(errorMessage(error))
    return 'cancel'
  }
}
