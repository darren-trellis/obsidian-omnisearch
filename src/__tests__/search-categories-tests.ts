import { describe, expect, it } from 'vitest'
import {
  getDataviewResultPaths,
  getMatchingSearchCategories,
  isInAnySearchCategory,
  isInSearchCategory,
  type SearchCategory,
  toDataviewQuery,
} from '../search/search-categories'

const song: SearchCategory = {
  key: 'Song',
  rule: 'parentFolder',
  value: 'Song',
}
const music: SearchCategory = {
  key: 'Music',
  rule: 'folder',
  value: 'Media/Music/',
}
const daily: SearchCategory = {
  key: 'Daily',
  rule: 'fileName',
  value: '^\\d{4}-\\d{2}-\\d{2}$',
}

describe('Search categories', () => {
  describe('isInSearchCategory', () => {
    it('should match notes whose parent folder has the given name', () => {
      expect(isInSearchCategory('Music/Song/Yesterday.md', song)).toBe(true)
      expect(isInSearchCategory('song/Yesterday.md', song)).toBe(true)
      expect(isInSearchCategory('Song/Lyrics/Yesterday.md', song)).toBe(false)
      expect(isInSearchCategory('Yesterday.md', song)).toBe(false)
    })

    it('should match notes anywhere inside a folder path', () => {
      expect(isInSearchCategory('Media/Music/Abbey Road.md', music)).toBe(true)
      expect(isInSearchCategory('Media/Music/Beatles/Help.md', music)).toBe(
        true
      )
      expect(isInSearchCategory('Media/Musicals/Cats.md', music)).toBe(false)
      expect(isInSearchCategory('Music/Help.md', music)).toBe(false)
    })

    it('should match file names, without extension, against a pattern', () => {
      expect(isInSearchCategory('Journal/2026-11-12.md', daily)).toBe(true)
      expect(isInSearchCategory('Journal/2026-11-12 notes.md', daily)).toBe(
        false
      )
    })

    it('should not match anything with an invalid pattern', () => {
      const invalid: SearchCategory = { key: 'X', rule: 'fileName', value: '(' }
      expect(isInSearchCategory('(.md', invalid)).toBe(false)
    })

    it('should not match anything without a key or a value', () => {
      expect(isInSearchCategory('Song/A.md', { ...song, key: ' ' })).toBe(false)
      expect(isInSearchCategory('Song/A.md', { ...song, value: '' })).toBe(
        false
      )
    })
  })

  describe('isInAnySearchCategory', () => {
    it('should match if any category matches', () => {
      expect(isInAnySearchCategory('Song/A.md', [music, song])).toBe(true)
      expect(isInAnySearchCategory('Notes/A.md', [music, song])).toBe(false)
    })
  })

  describe('getMatchingSearchCategories', () => {
    it('should return the categories whose key starts with the text', () => {
      const categories = [song, music, { ...song, key: 'Sermon' }]
      expect(
        getMatchingSearchCategories(' so', categories).map(c => c.key)
      ).toEqual(['Song'])
      expect(
        getMatchingSearchCategories('S', categories).map(c => c.key)
      ).toEqual(['Song', 'Sermon'])
      expect(getMatchingSearchCategories('Songs', categories)).toEqual([])
      expect(getMatchingSearchCategories('  ', categories)).toEqual([])
    })
  })

  describe('Dataview categories', () => {
    const songs: SearchCategory = {
      key: 'Song',
      rule: 'dataview',
      value: ' #song ',
    }

    it('should match the paths found by the query', () => {
      const lookup = (query: string) =>
        query === '#song' ? new Set(['Music/Yesterday.md']) : undefined
      expect(isInSearchCategory('Music/Yesterday.md', songs, lookup)).toBe(true)
      expect(isInSearchCategory('Music/Help.md', songs, lookup)).toBe(false)
    })

    it('should match nothing before the query has run', () => {
      expect(isInSearchCategory('Music/Yesterday.md', songs)).toBe(false)
      expect(
        isInSearchCategory('Music/Yesterday.md', songs, () => undefined)
      ).toBe(false)
    })
  })

  describe('toDataviewQuery', () => {
    it('should keep a full query as is', () => {
      expect(toDataviewQuery(' TABLE rating FROM "Music" ')).toBe(
        'TABLE rating FROM "Music"'
      )
      expect(toDataviewQuery('list from #song')).toBe('list from #song')
    })

    it('should list the file paths of query clauses', () => {
      expect(toDataviewQuery('FROM "Music" WHERE rating > 3')).toBe(
        'LIST WITHOUT ID file.path FROM "Music" WHERE rating > 3'
      )
      expect(toDataviewQuery('where rating > 3')).toBe(
        'LIST WITHOUT ID file.path where rating > 3'
      )
    })

    it('should treat anything else as a source', () => {
      expect(toDataviewQuery('#song and "Music"')).toBe(
        'LIST WITHOUT ID file.path FROM #song and "Music"'
      )
    })
  })

  describe('getDataviewResultPaths', () => {
    it('should read paths and links from a list', () => {
      expect(
        getDataviewResultPaths({
          type: 'list',
          values: ['A.md', { path: 'B.md' }, 42, null],
        })
      ).toEqual(['A.md', 'B.md'])
    })

    it('should read the first column of a table', () => {
      expect(
        getDataviewResultPaths({
          type: 'table',
          values: [
            [{ path: 'A.md' }, { path: 'Other.md' }],
            ['B.md', 5],
          ],
        })
      ).toEqual(['A.md', 'B.md'])
    })

    it('should ignore other result types', () => {
      expect(
        getDataviewResultPaths({ type: 'task', values: [{ path: 'A.md' }] })
      ).toEqual([])
      expect(getDataviewResultPaths({ type: 'list' })).toEqual([])
    })
  })
})
