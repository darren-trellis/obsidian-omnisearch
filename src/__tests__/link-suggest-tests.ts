import { describe, expect, it } from 'vitest'
import { getMatchRanges } from '../tools/link-suggest'

describe('Link suggest', () => {
  describe('getMatchRanges', () => {
    it('should return the ranges of each word, case-insensitively', () => {
      expect(
        getMatchRanges('Games/Mortal Kombat', ['mortal', 'kombat'])
      ).toEqual([
        [6, 12],
        [13, 19],
      ])
    })

    it('should return every occurrence of a word', () => {
      expect(getMatchRanges('foo/foo bar', ['foo'])).toEqual([
        [0, 3],
        [4, 7],
      ])
    })

    it('should merge overlapping ranges', () => {
      expect(getMatchRanges('Mortal Kombat', ['mort', 'ortal k'])).toEqual([
        [0, 8],
      ])
    })

    it('should match words without diacritics', () => {
      expect(getMatchRanges('Crème brûlée', ['creme'])).toEqual([[0, 5]])
    })

    it('should return nothing when no word matches', () => {
      expect(getMatchRanges('Mortal Kombat', ['street', ''])).toEqual([])
    })
  })
})
