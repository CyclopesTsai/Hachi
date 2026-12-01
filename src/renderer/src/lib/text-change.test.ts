import { describe, expect, it } from 'vitest'
import { textChange } from './text-change'

const apply = (from: string, to: string) => {
  const c = textChange(from, to)
  return c ? from.slice(0, c.from) + c.insert + from.slice(c.to) : from
}

describe('textChange', () => {
  it('replaces only what differs', () => {
    expect(textChange('abc', 'abc')).toBeNull()
    expect(textChange('abcd', 'abXd')).toEqual({ from: 2, to: 3, insert: 'X' })
    expect(textChange('aa', 'aaa')).toEqual({ from: 2, to: 2, insert: 'a' })
    for (const [a, b] of [
      ['', 'x'],
      ['x', ''],
      ['aba', 'ababa'],
      ['{"a":1}', '{\n  "a": 1\n}']
    ] as const) {
      expect(apply(a, b)).toBe(b)
      expect(apply(b, a)).toBe(a)
    }
  })

  it('counts every line break as \\n', () => {
    expect(textChange('a\nb', 'a\r\nb')).toBeNull()
    expect(apply('a\nb', 'a\r\nc\rd')).toBe('a\nc\nd')
  })
})
