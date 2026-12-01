/**
 * Who handles undo / redo, by the focused element (issue #10, decision 149).
 *
 * - tab: the editor of the active tab (`data-undo-scope="tab"`, set by EditorHost): its edit
 *   history, for every kind of edit.
 * - native: any other text field (dialogs, sidebar search, find box, message filter…), and
 *   editors with a history of their own.
 * - none: everything else, e.g. the tree or a read-only response.
 *
 * Only what is inside the tab's editor can reach its history, so a field elsewhere never
 * changes a request by accident.
 */
export type UndoScope = 'tab' | 'native' | 'none'

const TEXT_FIELD =
  'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"])'

/**
 * `focused` is null when nothing has the focus (e.g. the focused row was just removed);
 * `editorShown`: a tab's editor is on screen and nothing (a dialog) covers it.
 */
export function undoScope(
  focused: Pick<Element, 'closest'> | null,
  editorShown: boolean
): UndoScope {
  if (!focused) return editorShown ? 'tab' : 'none'
  const marked = focused.closest('[data-undo-scope]')?.getAttribute('data-undo-scope')
  if (marked === 'tab' || marked === 'none') return marked
  if (focused.closest(TEXT_FIELD)) return 'native'
  return focused.closest('[data-undo-scope="tab"]') ? 'tab' : 'none'
}

/** The key of undo / redo: ⌘Z / ⌘⇧Z, Ctrl+Z / Ctrl+Shift+Z, and Ctrl+Y on Windows. */
export function undoKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
  platform: string | undefined
): 'undo' | 'redo' | null {
  const mac = platform === 'darwin'
  if (e.altKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && platform === 'win32' && !e.shiftKey) return 'redo'
  return null
}
