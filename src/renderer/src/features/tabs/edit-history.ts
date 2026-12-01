/**
 * Undo / redo of one tab's edits (issue #10, decision 149): pure, unit-tested. Drafts are
 * immutable, so a step is just the previous draft; unchanged parts are shared.
 */
import type { Variable } from '@shared/schemas/collection'
import type { ContainerTab, EnvironmentsTab, MockTab, RequestTab, Tab, WsTab } from './tab-model'

export const MAX_STEPS = 100
/** Characters of replaced values kept per tab (a large body is kept whole in every step). */
export const MAX_SIZE = 20_000_000
/** Typing in the same field within this time is one step. */
export const MERGE_MS = 500

export type EditDirection = 'undo' | 'redo'
export type EditableTab = RequestTab | WsTab | ContainerTab | EnvironmentsTab | MockTab

export function isEditable(tab: Tab): tab is EditableTab {
  return (
    tab.kind === 'request' ||
    tab.kind === 'websocket' ||
    tab.kind === 'container' ||
    tab.kind === 'environments' ||
    tab.kind === 'mock'
  )
}

interface Change {
  path: string
  before: unknown
  after: unknown
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** What changed: leaf values, or a whole array when rows were added / removed. */
export function changesBetween(before: unknown, after: unknown): Change[] {
  const out: Change[] = []
  const walk = (a: unknown, b: unknown, path: string): void => {
    if (Object.is(a, b)) return
    const at = (key: string | number) => (path === '' ? String(key) : `${path}.${key}`)
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      a.forEach((value, i) => walk(value, b[i], at(i)))
    } else if (isObject(a) && isObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        walk(a[key], b[key], at(key))
      }
    } else {
      out.push({ path, before: a, after: b })
    }
  }
  walk(before, after, '')
  return out
}

const sizeOf = (value: unknown): number =>
  typeof value === 'string' ? value.length : (JSON.stringify(value)?.length ?? 0)

const isText = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number'

/** A change that looks like typing one character, or a new row it may continue in. */
function isTyping(change: Change, composing: boolean): boolean {
  const { before, after } = change
  if (isText(before) && isText(after)) {
    return composing || Math.abs(String(before).length - String(after).length) <= 1
  }
  return Array.isArray(before) && Array.isArray(after) && after.length === before.length + 1
}

interface Step<T> {
  draft: T
  size: number
}

export interface EditContext {
  now: number
  /** An input method (e.g. Zhuyin) is composing: everything until it ends is one step. */
  composing: boolean
}

export class EditHistory<T> {
  private undoSteps: Step<T>[] = []
  private redoSteps: Step<T>[] = []
  /** The typing the next character may be merged into. */
  private open: { path: string; at: number; composing: boolean } | null = null

  /** Remembers an edit. Nothing happens (redo stays too) when the content is the same. */
  record(before: T, after: T, { now, composing }: EditContext): void {
    const changes = changesBetween(before, after)
    if (changes.length === 0) return
    this.redoSteps = []
    const only = changes.length === 1 ? (changes[0] as Change) : null
    const typing = only !== null && isTyping(only, composing)
    const open = this.open
    const merged =
      typing &&
      open !== null &&
      isText(only.before) &&
      (only.path === open.path || only.path.startsWith(`${open.path}.`)) &&
      ((composing && open.composing) || now - open.at < MERGE_MS)
    this.open = typing ? { path: only.path, at: now, composing } : null
    if (merged) return
    this.undoSteps.push({
      draft: before,
      size: changes.reduce((sum, c) => sum + sizeOf(c.before), 0)
    })
    this.trim()
  }

  /** Ends the current typing: the next edit is a step of its own. */
  seal(): void {
    this.open = null
  }

  /**
   * The draft after one step, or null when there is none. `adapt` adjusts a remembered
   * draft to the current one (see restoredDraft); steps that then change nothing are skipped.
   */
  step(direction: EditDirection, current: T, adapt: (draft: T) => T): T | null {
    this.open = null
    const from = direction === 'undo' ? this.undoSteps : this.redoSteps
    const to = direction === 'undo' ? this.redoSteps : this.undoSteps
    for (let step = from.pop(); step; step = from.pop()) {
      const next = adapt(step.draft)
      if (changesBetween(current, next).length === 0) continue
      to.push({ draft: current, size: step.size })
      return next
    }
    return null
  }

  /** Drops the oldest steps over the limits (the latest one always stays). */
  private trim(): void {
    let size = this.undoSteps.reduce((sum, s) => sum + s.size, 0)
    while (this.undoSteps.length > 1 && (this.undoSteps.length > MAX_STEPS || size > MAX_SIZE)) {
      size -= this.undoSteps.shift()?.size ?? 0
    }
  }
}

/**
 * Variables marked secret stay secret: undoing the mark and saving would write the value
 * into the file that is committed to Git.
 */
function keepSecret(rows: Variable[], current: Variable[]): Variable[] {
  const secret = new Set(current.filter((v) => v.secret).map((v) => v.id))
  return rows.map((v) => (secret.has(v.id) && !v.secret ? { ...v, secret: true } : v))
}

/** A remembered draft, adjusted to what must not be undone. */
export function restoredDraft<T extends EditableTab>(
  tab: T,
  remembered: NonNullable<T['draft']>
): NonNullable<T['draft']>
export function restoredDraft(
  tab: EditableTab,
  remembered: NonNullable<EditableTab['draft']>
): NonNullable<EditableTab['draft']> {
  const current = tab.draft
  if (!current) return remembered
  if (tab.kind === 'request' || tab.kind === 'websocket') {
    // Set by saving (Save As, rename), not by editing.
    const { version, id, type, name } = current as NonNullable<RequestTab['draft']>
    return { ...remembered, version, id, type, name } as NonNullable<EditableTab['draft']>
  }
  if (tab.kind === 'container' || tab.kind === 'environments') {
    const draft = remembered as NonNullable<EnvironmentsTab['draft']>
    const variables = keepSecret(draft.variables, (current as typeof draft).variables)
    return { ...draft, variables }
  }
  return remembered
}

const REQUEST_AREAS: Record<string, string> = {
  params: 'params',
  headers: 'headers',
  body: 'body',
  auth: 'auth',
  scripts: 'scripts',
  assertions: 'tests',
  extractions: 'tests',
  settings: 'settings'
}
const WS_AREAS: Record<string, string> = {
  params: 'params',
  headers: 'headers',
  auth: 'auth',
  subprotocols: 'settings',
  settings: 'settings'
}
const CONTAINER_AREAS: Record<string, string> = {
  variables: 'variables',
  headers: 'headers',
  auth: 'auth',
  scripts: 'scripts',
  scriptFlow: 'scripts'
}
const MOCK_AREAS: Record<string, string> = { routes: 'routes', websockets: 'ws' }

const AREAS: Record<EditableTab['kind'], Record<string, string>> = {
  request: REQUEST_AREAS,
  websocket: WS_AREAS,
  container: CONTAINER_AREAS,
  mock: MOCK_AREAS,
  environments: {}
}

/** The sub-tabs (and script) where something changed, to show it after undo / redo. */
export function changedSubTabs(
  kind: EditableTab['kind'],
  before: unknown,
  after: unknown
): { editor: string[]; scriptPhase: string | null } {
  const paths = changesBetween(before, after).map((c) => c.path.split('.'))
  const editor = new Set<string>()
  const phases = new Set<string>()
  for (const [top = '', second = ''] of paths) {
    const area = AREAS[kind][top]
    if (area) editor.add(area)
    if (top === 'scripts' && second) phases.add(second)
  }
  return {
    editor: [...editor],
    scriptPhase: phases.size === 1 ? ([...phases][0] as string) : null
  }
}
