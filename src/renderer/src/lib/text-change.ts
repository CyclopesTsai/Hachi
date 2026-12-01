/**
 * The smallest replacement that turns `from` (an editor's text) into `to`, or null when they
 * are the same. Editors only know \n, so other line breaks in `to` count as \n.
 */
export function textChange(
  from: string,
  to: string
): { from: number; to: number; insert: string } | null {
  if (from === to) return null
  const next = to.replace(/\r\n?/g, '\n')
  if (from === next) return null
  const max = Math.min(from.length, next.length)
  let start = 0
  while (start < max && from[start] === next[start]) start++
  let end = 0
  while (end < max - start && from[from.length - 1 - end] === next[next.length - 1 - end]) end++
  return { from: start, to: from.length - end, insert: next.slice(start, next.length - end) }
}
