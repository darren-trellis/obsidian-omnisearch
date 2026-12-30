import { describe, expect, it } from 'vitest'
import { countBacklinks } from '../search/backlinks'

describe('countBacklinks', () => {
  it('should count the notes linking to each note', () => {
    const counts = countBacklinks({
      'A.md': { 'B.md': 3, 'C.md': 1 },
      'B.md': { 'C.md': 1 },
      'C.md': {},
    })
    expect(counts.get('B.md')).toBe(1)
    expect(counts.get('C.md')).toBe(2)
    expect(counts.get('A.md')).toBeUndefined()
  })

  it('should not count self-links', () => {
    expect(
      countBacklinks({ 'A.md': { 'A.md': 2 } }).get('A.md')
    ).toBeUndefined()
  })
})
