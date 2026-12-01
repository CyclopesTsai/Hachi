import { describe, expect, it } from 'vitest'
import { undoKey, undoScope } from './undo-scope'

/** An element inside `scopes` (nearest first); `text`: a text field. */
const element = (scopes: string[], text = false) => ({
  closest(selector: string) {
    const scope = (value: string | undefined) =>
      value === undefined ? null : ({ getAttribute: () => value } as unknown as Element)
    if (selector === '[data-undo-scope]') return scope(scopes[0])
    if (selector === '[data-undo-scope="tab"]') return scope(scopes.find((s) => s === 'tab'))
    return text ? ({} as Element) : null
  }
})

describe('undoScope', () => {
  it('uses the tab history inside its editor, text fields or not', () => {
    expect(undoScope(element(['tab']), true)).toBe('tab')
    expect(undoScope(element(['tab'], true), true)).toBe('tab')
  })

  it('leaves text fields elsewhere, and editors with their own history, alone', () => {
    expect(undoScope(element([], true), true)).toBe('native')
    expect(undoScope(element(['native', 'tab'], true), true)).toBe('native')
    expect(undoScope(element(['native', 'tab']), true)).toBe('tab') // a button next to them
  })

  it('does nothing in the tree, a dialog or a read-only editor', () => {
    expect(undoScope(element([]), true)).toBe('none')
    expect(undoScope(element(['none', 'tab'], true), true)).toBe('none')
  })

  it('without a focused element: the tab, unless it is covered', () => {
    expect(undoScope(null, true)).toBe('tab')
    expect(undoScope(null, false)).toBe('none')
  })
})

describe('undoKey', () => {
  const press = (key: string, mods: Partial<KeyboardEvent> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...mods
  })
  it('knows the keys of each platform', () => {
    expect(undoKey(press('z', { metaKey: true }), 'darwin')).toBe('undo')
    expect(undoKey(press('Z', { metaKey: true, shiftKey: true }), 'darwin')).toBe('redo')
    expect(undoKey(press('z', { ctrlKey: true }), 'darwin')).toBeNull()
    expect(undoKey(press('y', { metaKey: true }), 'darwin')).toBeNull()
    expect(undoKey(press('z', { ctrlKey: true }), 'win32')).toBe('undo')
    expect(undoKey(press('Z', { ctrlKey: true, shiftKey: true }), 'win32')).toBe('redo')
    expect(undoKey(press('y', { ctrlKey: true }), 'win32')).toBe('redo')
    expect(undoKey(press('y', { ctrlKey: true }), 'linux')).toBeNull()
    expect(undoKey(press('z'), 'win32')).toBeNull()
    expect(undoKey(press('z', { ctrlKey: true, altKey: true }), 'win32')).toBeNull()
  })
})
