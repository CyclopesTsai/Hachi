import { describe, expect, it } from 'vitest'
import { httpRequestSchema, type HttpRequest } from '@shared/schemas/http-request'
import {
  changedSubTabs,
  changesBetween,
  EditHistory,
  MAX_SIZE,
  MAX_STEPS,
  MERGE_MS,
  restoredDraft
} from './edit-history'
import {
  createDraftTab,
  createEnvironmentsTab,
  isTabDirty,
  type EnvironmentsTab
} from './tab-model'

const request = (patch: Partial<HttpRequest> = {}): HttpRequest => ({
  ...httpRequestSchema.parse({ version: 1, id: 'x', type: 'http', name: 'R', url: '' }),
  ...patch
})
const row = (id: string, key = '') => ({ id, key, value: '', enabled: true })
const same = <T>(draft: T) => draft

/** Applies edits one after another, `gap` ms apart. */
function editor<T>(start: T, gap = 100) {
  const history = new EditHistory<T>()
  let draft = start
  let now = 0
  return {
    history,
    get draft() {
      return draft
    },
    edit(next: T, options: { gap?: number; composing?: boolean } = {}) {
      now += options.gap ?? gap
      history.record(draft, next, { now, composing: options.composing ?? false })
      draft = next
    },
    step(direction: 'undo' | 'redo', adapt: (d: T) => T = same) {
      const next = history.step(direction, draft, adapt)
      if (next !== null) draft = next
      return next
    }
  }
}

describe('changesBetween', () => {
  it('lists changed leaves, and arrays whose rows were added or removed', () => {
    const a = request({ params: [row('1'), row('2')] })
    expect(changesBetween(a, { ...a })).toEqual([])
    const b = { ...a, url: 'u', params: [row('1'), row('2', 'k')] }
    expect(changesBetween(a, b).map((c) => c.path)).toEqual(['url', 'params.1.key'])
    expect(changesBetween(a, { ...a, params: [row('1')] }).map((c) => c.path)).toEqual(['params'])
  })
})

describe('EditHistory', () => {
  it('merges typing in one field, until a pause, another field or a seal', () => {
    const e = editor(request())
    for (const url of ['h', 'ht', 'htt']) e.edit({ ...e.draft, url })
    e.edit({ ...e.draft, url: 'http' }, { gap: MERGE_MS })
    e.history.seal()
    e.edit({ ...e.draft, url: 'https' })
    e.edit({ ...e.draft, method: 'POST' })
    const urls: string[] = []
    while (e.step('undo')) urls.push(`${e.draft.method} ${e.draft.url}`)
    expect(urls).toEqual(['GET https', 'GET http', 'GET htt', 'GET '])
  })

  it('keeps a paste, a toggle and a deleted row as steps of their own', () => {
    const e = editor(request({ params: [row('1', 'a'), row('2', 'b')] }))
    e.edit({ ...e.draft, url: 'a' })
    e.edit({ ...e.draft, url: 'a pasted text' })
    e.edit({ ...e.draft, params: [{ ...row('1', 'a'), enabled: false }, row('2', 'b')] })
    e.edit({ ...e.draft, params: [e.draft.params[0]!] })
    expect(e.step('undo')?.params).toHaveLength(2)
    expect(e.step('undo')?.params[0]?.enabled).toBe(true)
    expect(e.step('undo')?.url).toBe('a')
    expect(e.step('undo')?.url).toBe('')
    expect(e.step('undo')).toBeNull()
  })

  it('merges typing into the row it adds', () => {
    const e = editor(request())
    e.edit({ ...e.draft, params: [row('1', 'a')] })
    e.edit({ ...e.draft, params: [row('1', 'ab')] })
    expect(e.step('undo')?.params).toEqual([])
    expect(e.step('redo')?.params).toEqual([row('1', 'ab')])
  })

  it('treats one input method composition as one step', () => {
    const e = editor(request(), 2000)
    for (const url of ['ㄓ', 'ㄓㄨ', 'ㄓㄨˋ', '注音輸入'])
      e.edit({ ...e.draft, url }, { composing: true })
    expect(e.step('undo')?.url).toBe('')
  })

  it('undo then redo gives the same draft; a new edit clears redo', () => {
    const e = editor(request(), 1000)
    e.edit({ ...e.draft, url: 'a' })
    e.edit({ ...e.draft, url: 'b' })
    const last = e.draft
    e.step('undo')
    expect(e.step('redo')).toBe(last)
    e.step('undo')
    // The code editor reports the undone text again: same content, so redo survives.
    e.edit({ ...e.draft })
    expect(e.step('redo')?.url).toBe('b')
    e.step('undo')
    e.edit({ ...e.draft, url: 'c' })
    expect(e.step('redo')).toBeNull()
  })

  it('limits the steps and their size', () => {
    const e = editor(request(), 1000)
    for (let i = 0; i < MAX_STEPS + 20; i++) e.edit({ ...e.draft, url: `${i}` })
    let steps = 0
    while (e.step('undo')) steps++
    expect(steps).toBe(MAX_STEPS)

    const big = editor({ text: 'x'.repeat(MAX_SIZE) }, 1000)
    big.edit({ text: 'y'.repeat(MAX_SIZE) })
    big.edit({ text: '' })
    expect(big.step('undo')?.text[0]).toBe('y') // the latest step stays, however large
    expect(big.step('undo')).toBeNull()
  })
})

describe('restoredDraft', () => {
  it('keeps the identity a request got from saving', () => {
    const tab = createDraftTab(request({ url: 'a' }), { parentId: null })
    const saved = request({ id: 'new-id', name: 'Saved', url: 'b' })
    const after = { ...tab, itemId: 'new-id', saved, draft: saved }
    const e = editor(tab.draft!, 1000)
    e.edit(saved)
    const back = e.step('undo', (d) => restoredDraft(after, d))!
    expect(back).toMatchObject({ id: 'new-id', name: 'Saved', url: 'a' })
    expect(isTabDirty({ ...after, draft: back })).toBe(true)
    expect(isTabDirty({ ...after, draft: e.step('redo', same)! })).toBe(false)
  })

  it('does not take back a secret mark', () => {
    const variable = (patch = {}) => ({ ...row('v', 'token'), secret: false, ...patch })
    const env = (v: ReturnType<typeof variable>) => ({ id: 'e', name: 'Dev', variables: [v] })
    const tabWith = (draft: EnvironmentsTab['draft']): EnvironmentsTab => ({
      ...createEnvironmentsTab(),
      status: 'ready',
      draft
    })
    const e = editor(env(variable()), 1000)
    e.edit(env(variable({ value: 'abc' })))
    e.edit(env(variable({ value: 'abc', secret: true })))
    // The mark itself is skipped; the value before it comes back, still secret.
    const back = e.step('undo', (d) => restoredDraft(tabWith(e.draft), d))!
    expect(back.variables[0]).toMatchObject({ value: '', secret: true })
    expect(e.step('undo', (d) => restoredDraft(tabWith(e.draft), d))).toBeNull()
    const again = e.step('redo', (d) => restoredDraft(tabWith(e.draft), d))!
    expect(again.variables[0]).toMatchObject({ value: 'abc', secret: true })
  })
})

describe('changedSubTabs', () => {
  it('names the sub-tabs (and the script) that changed', () => {
    const a = request()
    const scripts = { ...a.scripts, postResponse: 'x' }
    expect(changedSubTabs('request', a, { ...a, url: 'u' }).editor).toEqual([])
    expect(changedSubTabs('request', a, { ...a, params: [row('1')] }).editor).toEqual(['params'])
    expect(
      changedSubTabs('request', a, { ...a, body: { ...a.body, mode: 'json' } }).editor
    ).toEqual(['body'])
    expect(changedSubTabs('request', a, { ...a, scripts })).toEqual({
      editor: ['scripts'],
      scriptPhase: 'postResponse'
    })
  })
})
