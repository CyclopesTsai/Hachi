import { useState } from 'react'

/**
 * Text of a field that is stored converted (a clamped number): what was typed stays as
 * typed, until the stored value changes some other way (undo, redo).
 */
export function useDraftText(stored: number): [string, (text: string, stored: number) => void] {
  const [typed, setTyped] = useState({ text: String(stored), stored })
  return [
    typed.stored === stored ? typed.text : String(stored),
    (text, next) => setTyped({ text, stored: next })
  ]
}
