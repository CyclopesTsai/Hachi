import { redo, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { useEffect } from 'react'
import type { EditDirection } from '@renderer/features/tabs/edit-history'
import { undoKey, undoScope, type UndoScope } from '@renderer/lib/undo-scope'
import { useAppStore } from '@renderer/stores/app-store'
import { sealEdits, setComposing, useTabsStore } from '@renderer/stores/tabs-store'

function currentScope(): UndoScope {
  const focused = document.activeElement === document.body ? null : document.activeElement
  const editor = document.querySelector('[data-undo-scope="tab"]')
  const shown = !!editor && editor.getClientRects().length > 0
  const covered = !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
  return undoScope(focused, shown && !covered)
}

/** Edit → Undo / Redo: follows the focus like the keys do. */
export function runUndo(direction: EditDirection): void {
  const scope = currentScope()
  if (scope === 'tab') useTabsStore.getState().stepEdit(direction)
  if (scope !== 'native') return
  const focused = document.activeElement as HTMLElement
  const view = focused.closest('.cm-content') ? EditorView.findFromDOM(focused) : null
  if (view) (direction === 'undo' ? undo : redo)(view)
  // Chromium's own undo of text fields: what the menu's role did.
  else document.execCommand(direction)
}

/** Undo / redo keys (issue #10). Handled keys don't reach the menu, so nothing runs twice. */
export function useEditUndo(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const direction = undoKey(e, useAppStore.getState().info?.platform)
      if (!direction) return
      const scope = currentScope()
      if (scope === 'native') return
      e.preventDefault()
      e.stopPropagation()
      if (scope === 'tab') useTabsStore.getState().stepEdit(direction)
    }
    const composing = (value: boolean) => () => setComposing(value)
    const start = composing(true)
    const end = composing(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('compositionstart', start, true)
    window.addEventListener('compositionend', end, true)
    // Leaving a field ends its step.
    window.addEventListener('focusout', sealEdits, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('compositionstart', start, true)
      window.removeEventListener('compositionend', end, true)
      window.removeEventListener('focusout', sealEdits, true)
    }
  }, [])
}
