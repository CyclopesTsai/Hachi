/**
 * Pure helpers for the tab list (no store access, unit-tested).
 */
import type { HttpResult, InheritedSettings } from '@shared/http'
import type { EnvironmentData } from '@shared/ipc/api'
import type {
  Auth,
  KeyValue,
  RequestScripts,
  ScriptFlow,
  Variable
} from '@shared/schemas/collection'
import type { HttpRequest } from '@shared/schemas/http-request'
import type { ExampleFile } from '@shared/schemas/example'
import type { MockSettings } from '@shared/schemas/mock'
import type { AnyRequest } from '@shared/schemas/request'
import type { WsMessageFormat, WsRequest } from '@shared/schemas/ws-request'
import type { SessionData, SessionTab } from '@shared/schemas/session'
import { findExample, findNode, isContainer, type TreeNode, type WorkspaceTree } from '@shared/tree'
import { msg } from '@shared/i18n'

export type TabKey = string
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

/** Parts of an editor with their own sub-tabs. */
export type SubTabArea = 'editor' | 'response' | 'responseError' | 'scriptPhase'

interface TabBase {
  key: TabKey
  /** Never changes, even when an unsaved request is saved (its key changes then). */
  uid: string
  /** Preview tabs (italic) are replaced by the next single-clicked item. */
  preview: boolean
  status: LoadStatus
  loadError: string | null
  saving: boolean
  saveError: string | null
  /** Bumped whenever content is (re)loaded from disk; editors remount on change. */
  version: number
  /** History entry an unsaved request was opened from (clicking it again reuses the tab). */
  historyId?: string
  /**
   * Selected sub-tabs (decision 148), so they survive switching tabs and re-reading files.
   * Only in memory: never makes the tab dirty or pins a preview, not in the session.
   */
  subTabs: Partial<Record<SubTabArea, string>>
}

export interface RequestTab extends TabBase {
  kind: 'request'
  /** Saved request item; null for an unsaved request (new tab, history, deleted item). */
  itemId: string | null
  /** For unsaved requests: where inherited settings / collection variables come from. */
  draftParentId: string | null
  /** For unsaved requests: tab title and default name when saving. */
  draftName: string
  /** Last saved content; null = never saved (always counts as unsaved). */
  saved: HttpRequest | null
  draft: HttpRequest | null
  inherited: InheritedSettings
  runId: string | null
  result: HttpResult | null
}

export interface ContainerContent {
  headers: KeyValue[]
  auth: Auth
  variables: Variable[]
  scripts: RequestScripts
  /** The collection's script order (shown read-only in folders). */
  scriptFlow: ScriptFlow
}

export interface ContainerTab extends TabBase {
  kind: 'container'
  itemId: string
  containerKind: 'collection' | 'folder'
  saved: ContainerContent | null
  draft: ContainerContent | null
  inherited: InheritedSettings
}

export interface EnvironmentsTab extends TabBase {
  kind: 'environments'
  /** Environment shown in the editor. */
  selectedId: string | null
  saved: EnvironmentData | null
  draft: EnvironmentData | null
}

export interface WsComposer {
  format: WsMessageFormat
  content: string
}

/**
 * A WebSocket request. The connection and its message log live in the ws store
 * (keyed by `uid`), so streaming messages don't re-render the tab list.
 */
export interface WsTab extends TabBase {
  kind: 'websocket'
  itemId: string | null
  draftParentId: string | null
  draftName: string
  saved: WsRequest | null
  draft: WsRequest | null
  inherited: InheritedSettings
  /** The message being written (not saved, never makes the tab dirty). */
  composer: WsComposer
}

/** Unreadable items: nothing to edit, the view comes from the tree. */
export interface StaticTab extends TabBase {
  kind: 'static'
  itemId: string
}

/**
 * Collection Runner for a Collection / folder (Phase 5c). Its settings and results live
 * in the runner store (keyed by `uid`); the tab is never dirty and not remembered.
 */
export interface RunnerTab extends TabBase {
  kind: 'runner'
  /** The Collection / folder that is run. */
  itemId: string
}

/** A Mock Server (decision 133): settings saved to `mocks/<name>.json`; not remembered. */
export interface MockTab extends TabBase {
  kind: 'mock'
  mockId: string
  saved: MockSettings | null
  draft: MockSettings | null
}

/** A saved result (decision 140): read-only, loaded from its file; not remembered. */
export interface ExampleTab extends TabBase {
  kind: 'example'
  exampleId: string
  data: ExampleFile | null
}

export type Tab =
  RequestTab | ContainerTab | EnvironmentsTab | StaticTab | WsTab | RunnerTab | MockTab | ExampleTab

/** Tabs that edit a request file (HTTP or WebSocket), saved or not. */
export type RequestLikeTab = RequestTab | WsTab

export function isRequestLike(tab: Tab): tab is RequestLikeTab {
  return tab.kind === 'request' || tab.kind === 'websocket'
}

export const ENVIRONMENTS_TAB_KEY = 'environments'
export const EMPTY_INHERITED: InheritedSettings = { headers: [], auth: null, scripts: [] }

export const itemTabKey = (id: string): TabKey => `item:${id}`
export const runnerTabKey = (id: string): TabKey => `runner:${id}`
export const mockTabKey = (id: string): TabKey => `mock:${id}`
export const exampleTabKey = (id: string): TabKey => `example:${id}`

export function createExampleTab(exampleId: string, preview: boolean): ExampleTab {
  return { ...tabBase(exampleTabKey(exampleId), preview), kind: 'example', exampleId, data: null }
}

export function createMockTab(mockId: string): MockTab {
  return { ...tabBase(mockTabKey(mockId), false), kind: 'mock', mockId, saved: null, draft: null }
}

/** The settings part of a Mock Server file (what its tab edits). */
export function mockSettingsOf(mock: MockSettings): MockSettings {
  const { port, lan, cors, routes, websockets } = mock
  return { port, lan, cors, routes, websockets }
}

export function createRunnerTab(targetId: string): RunnerTab {
  return {
    ...tabBase(runnerTabKey(targetId), false),
    kind: 'runner',
    itemId: targetId,
    status: 'ready'
  }
}

export function tabItemId(tab: Tab): string | null {
  return tab.kind === 'environments' || tab.kind === 'mock' || tab.kind === 'example'
    ? null
    : tab.itemId
}

const tabBase = (key: TabKey, preview: boolean): TabBase => ({
  key,
  uid: crypto.randomUUID(),
  preview,
  status: 'idle',
  loadError: null,
  saving: false,
  saveError: null,
  version: 0,
  subTabs: {}
})

/** A tab for a tree item, not loaded yet. */
export function createItemTab(node: TreeNode, preview: boolean): Tab {
  const key = itemTabKey(node.id)
  if (node.error) {
    return { ...tabBase(key, preview), kind: 'static', itemId: node.id, status: 'ready' }
  }
  if (node.kind === 'request' && node.requestType === 'websocket') {
    return {
      ...tabBase(key, preview),
      kind: 'websocket',
      itemId: node.id,
      draftParentId: null,
      draftName: node.name,
      saved: null,
      draft: null,
      inherited: EMPTY_INHERITED,
      composer: { format: 'text', content: '' }
    }
  }
  if (node.kind === 'request') {
    return {
      ...tabBase(key, preview),
      kind: 'request',
      itemId: node.id,
      draftParentId: null,
      draftName: node.name,
      saved: null,
      draft: null,
      inherited: EMPTY_INHERITED,
      runId: null,
      result: null
    }
  }
  return {
    ...tabBase(key, preview),
    kind: 'container',
    itemId: node.id,
    containerKind: node.kind,
    saved: null,
    draft: null,
    inherited: EMPTY_INHERITED
  }
}

/** An unsaved request (from the "+" button or a history entry). */
export function createDraftTab(
  request: HttpRequest,
  options: {
    parentId: string | null
    inherited?: InheritedSettings
    preview?: boolean
    historyId?: string
  }
): RequestTab
export function createDraftTab(
  request: WsRequest,
  options: {
    parentId: string | null
    inherited?: InheritedSettings
    preview?: boolean
    historyId?: string
  }
): WsTab
export function createDraftTab(
  request: AnyRequest,
  options: {
    parentId: string | null
    inherited?: InheritedSettings
    preview?: boolean
    historyId?: string
  }
): RequestLikeTab
export function createDraftTab(
  request: AnyRequest,
  options: {
    parentId: string | null
    inherited?: InheritedSettings
    preview?: boolean
    historyId?: string
  }
): RequestLikeTab {
  const common = {
    ...tabBase(`draft:${crypto.randomUUID()}`, options.preview ?? false),
    ...(options.historyId ? { historyId: options.historyId } : {}),
    itemId: null,
    draftParentId: options.parentId,
    draftName: request.name,
    status: 'ready' as const,
    inherited: options.inherited ?? EMPTY_INHERITED
  }
  if (request.type === 'websocket') {
    return {
      ...common,
      kind: 'websocket',
      saved: request,
      draft: request,
      composer: { format: 'text', content: '' }
    }
  }
  return { ...common, kind: 'request', saved: request, draft: request, runId: null, result: null }
}

export function createEnvironmentsTab(): EnvironmentsTab {
  return {
    ...tabBase(ENVIRONMENTS_TAB_KEY, false),
    kind: 'environments',
    selectedId: null,
    saved: null,
    draft: null
  }
}

export function isTabDirty(tab: Tab): boolean {
  if (
    tab.kind === 'static' ||
    tab.kind === 'runner' ||
    tab.kind === 'example' ||
    tab.status !== 'ready'
  ) {
    return false
  }
  if (isRequestLike(tab) && tab.saved === null) return true
  if (tab.draft === null) return false
  return JSON.stringify(tab.draft) !== JSON.stringify(tab.saved)
}

/** The sub-tab to show: the remembered one, else (none, or not shown now) the first. */
export function resolveSubTab(
  stored: string | undefined,
  available: readonly [string, ...string[]]
): string {
  return stored !== undefined && available.includes(stored) ? stored : available[0]
}

/** Remembers a sub-tab; the same object when nothing changes. */
export function withSubTab<T extends Tab>(tab: T, area: SubTabArea, value: string): T {
  if (tab.subTabs[area] === value) return tab
  return { ...tab, subTabs: { ...tab.subTabs, [area]: value } }
}

/** An unsaved request (not a type guard: saved request tabs are RequestTabs too). */
export function isDraftTab(tab: Tab): boolean {
  return isRequestLike(tab) && tab.itemId === null
}

export function tabTitle(
  tab: Tab,
  tree: WorkspaceTree,
  mocks: readonly { id: string; name: string }[] = []
): string {
  if (tab.kind === 'environments') return msg().tabs.environments
  if (tab.kind === 'mock')
    return msg().tabs.mock(mocks.find((m) => m.id === tab.mockId)?.name ?? '')
  if (tab.kind === 'runner') return msg().tabs.runner(findNode(tree, tab.itemId)?.node.name ?? '')
  if (tab.kind === 'example') {
    return findExample(tree, tab.exampleId)?.example.name ?? tab.data?.name ?? ''
  }
  if (isRequestLike(tab) && tab.itemId === null) return tab.draftName
  const id = tabItemId(tab)
  return (id && findNode(tree, id)?.node.name) ?? (isRequestLike(tab) ? tab.draftName : '')
}

/** Parent container of a tree item (null for collections and unknown ids). */
export function parentIdOf(tree: WorkspaceTree, id: string): string | null {
  return findNode(tree, id)?.parent?.id ?? null
}

/** The collection an item (or container) belongs to. */
export function collectionIdOf(tree: WorkspaceTree, id: string | null): string | null {
  if (!id) return null
  for (const collection of tree.collections) {
    if (collection.id === id || findNode({ ...tree, collections: [collection] }, id)) {
      return collection.id
    }
  }
  return null
}

/** Container providing inherited settings and collection variables to a tab. */
export function contextParentId(tab: Tab, tree: WorkspaceTree): string | null {
  if (isRequestLike(tab)) {
    return tab.itemId ? parentIdOf(tree, tab.itemId) : tab.draftParentId
  }
  if (tab.kind === 'container') return parentIdOf(tree, tab.itemId)
  return null
}

/**
 * Adds a tab after the active one. A new preview tab takes the place of the
 * existing preview tab (which is never dirty: any change pins it).
 */
export function insertTab(tabs: readonly Tab[], tab: Tab, activeKey: TabKey | null): Tab[] {
  if (tab.preview) {
    const previewIndex = tabs.findIndex((t) => t.preview)
    if (previewIndex >= 0) return tabs.map((t, i) => (i === previewIndex ? tab : t))
  }
  const activeIndex = tabs.findIndex((t) => t.key === activeKey)
  const at = activeIndex >= 0 ? activeIndex + 1 : tabs.length
  return [...tabs.slice(0, at), tab, ...tabs.slice(at)]
}

/** `key` moved to `toIndex` (dragging in the tab strip, issue #8); unchanged if unknown. */
export function moveTab(tabs: readonly Tab[], key: TabKey, toIndex: number): Tab[] {
  const from = tabs.findIndex((t) => t.key === key)
  if (from < 0) return [...tabs]
  const to = Math.max(0, Math.min(tabs.length - 1, toIndex))
  const out = tabs.filter((t) => t.key !== key)
  out.splice(to, 0, tabs[from] as Tab)
  return out
}

/** Which tab becomes active after closing `key` (the right neighbour, else the left). */
export function nextActiveKey(tabs: readonly Tab[], key: TabKey, activeKey: TabKey | null) {
  if (activeKey !== key) return activeKey
  const index = tabs.findIndex((t) => t.key === key)
  return (tabs[index + 1] ?? tabs[index - 1])?.key ?? null
}

/**
 * Follows the tree after a change: tabs of deleted items close, or become unsaved
 * requests if they had changes. Kinds that changed (e.g. an unreadable file that
 * was fixed) are replaced by a fresh tab.
 */
export function syncTabsWithTree(tabs: readonly Tab[], tree: WorkspaceTree): Tab[] {
  return tabs.flatMap((tab): Tab[] => {
    if (tab.kind === 'example') return findExample(tree, tab.exampleId) ? [tab] : []
    const id = tabItemId(tab)
    if (!id) return [tab]
    const node = findNode(tree, id)?.node
    if (tab.kind === 'runner') return node && isContainer(node) ? [tab] : []
    if (!node) {
      if (isRequestLike(tab) && isTabDirty(tab)) {
        return [{ ...tab, itemId: null, draftParentId: null, saved: null, preview: false }]
      }
      return []
    }
    const fresh = createItemTab(node, tab.preview)
    if (fresh.kind !== tab.kind) return [fresh]
    if (tab.kind === 'container' && isContainer(node) && tab.containerKind !== node.kind) {
      return [fresh]
    }
    if (isRequestLike(tab) && tab.draftName !== node.name) {
      return [{ ...tab, draftName: node.name }]
    }
    return [tab]
  })
}

/** What is remembered between launches: saved items and the environments tab. */
export function toSession(
  tabs: readonly Tab[],
  activeKey: TabKey | null,
  activeEnvironmentId: string | null
): SessionData {
  // Unsaved requests and Runner tabs are not remembered.
  const kept = tabs.filter(
    (t) => !isDraftTab(t) && t.kind !== 'runner' && t.kind !== 'mock' && t.kind !== 'example'
  )
  const sessionTabs = kept.map((t): SessionTab =>
    t.kind === 'environments'
      ? { kind: 'environments' }
      : { kind: 'item', id: tabItemId(t) as string }
  )
  const active = kept.findIndex((t) => t.key === activeKey)
  return { tabs: sessionTabs, activeTab: active >= 0 ? active : null, activeEnvironmentId }
}

/** Rebuilds tabs from a saved session, skipping items that no longer exist. */
export function fromSession(
  session: SessionData,
  tree: WorkspaceTree
): { tabs: Tab[]; activeKey: TabKey | null } {
  const tabs: Tab[] = []
  let activeKey: TabKey | null = null
  session.tabs.forEach((saved, i) => {
    let tab: Tab | null = null
    if (saved.kind === 'environments') tab = createEnvironmentsTab()
    else {
      const node = findNode(tree, saved.id)?.node
      if (node) tab = createItemTab(node, false)
    }
    if (!tab || tabs.some((t) => t.key === tab.key)) return
    tabs.push(tab)
    if (i === session.activeTab) activeKey = tab.key
  })
  return { tabs, activeKey: activeKey ?? tabs[0]?.key ?? null }
}

export interface ContainerOption {
  id: string
  /** "Collection / Folder / Sub" */
  label: string
}

/** Every collection and folder, depth-first, for "Save As" location pickers. */
export function containerOptions(tree: WorkspaceTree): ContainerOption[] {
  const options: ContainerOption[] = []
  const visit = (node: TreeNode, trail: string[]): void => {
    if (!isContainer(node) || node.error) return
    const label = [...trail, node.name]
    options.push({ id: node.id, label: label.join(' / ') })
    for (const child of node.children) visit(child, label)
  }
  for (const c of tree.collections) visit(c, [])
  return options
}
