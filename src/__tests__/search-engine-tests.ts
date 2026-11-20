import { describe, expect, it } from 'vitest'
import { SearchEngine } from '../search/search-engine'
import { Query } from '../search/query'
import type { IndexedDocument, SearchableField } from '../globals'
import {
  isInAnySearchCategory,
  isInSearchCategory,
  type SearchCategory,
} from '../search/search-categories'
import type OmnisearchPlugin from '../main'

function makeDocument(path: string, content: string): IndexedDocument {
  const filename = path.split('/').pop() ?? path
  return {
    path,
    basename: filename.replace(/\.[^.]+$/, ''),
    displayTitle: '',
    mtime: 0,
    content,
    aliases: '',
    tags: [],
    unmarkedTags: [],
    headings1: '',
    headings2: '',
    headings3: '',
  }
}

async function setup(
  documents: IndexedDocument[],
  disabledSearchFields: SearchableField[] = [],
  searchCategories: SearchCategory[] = []
): Promise<SearchEngine> {
  const plugin = {
    settings: {
      fuzziness: '1',
      recencyBoost: '0',
      hideExcluded: false,
      downrankedFoldersFilters: [],
      weightCustomProperties: [],
      disabledSearchFields,
      searchCategories,
      displayTitle: '',
      ignoreDiacritics: true,
      ignoreArabicDiacritics: false,
      splitCamelCase: false,
      tokenizeUrls: false,
      maxEmbeds: 0,
    },
    app: {
      metadataCache: { getCache: () => null },
      vault: { getAbstractFileByPath: () => ({}) },
    },
    textProcessor: {
      clearHighlightCache: () => {},
      getMatches: (text: string, words: string[]) =>
        words
          .filter(w => text.includes(w))
          .map(w => ({ match: w, offset: text.indexOf(w) })),
    },
    embedsRepository: { getEmbeds: () => [] },
    searchCategories: {
      isInCategory: isInSearchCategory,
      isInAnyCategory: (path: string) =>
        isInAnySearchCategory(path, searchCategories),
    },
    documentsRepository: {
      getDocument: async (path: string) => documents.find(d => d.path === path),
    },
    getChsSegmenter: () => undefined,
  } as unknown as OmnisearchPlugin
  const searchEngine = new SearchEngine(plugin)
  await searchEngine.addFromPaths(documents.map(d => d.path))
  return searchEngine
}

describe('SearchEngine', () => {
  describe('search', () => {
    it('should filter by extension regardless of its case', async () => {
      // Arrange
      const searchEngine = await setup([
        makeDocument('Photos/IMG_0001.JPG', 'receipt'),
        makeDocument('receipt.md', 'receipt'),
      ])
      const query = new Query('receipt .jpg', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results.map(r => r.id)).toEqual(['Photos/IMG_0001.JPG'])
    })

    it('should not match content when the content field is disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [
          makeDocument('receipt.md', 'nothing here'),
          makeDocument('notes.md', 'a receipt from the store'),
        ],
        ['content']
      )
      const query = new Query('receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results.map(r => r.id)).toEqual(['receipt.md'])
    })

    it('should not match quoted terms in content when the content field is disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [
          makeDocument('store receipt.md', 'nothing here'),
          makeDocument('store.md', 'store receipt'),
        ],
        ['content']
      )
      const query = new Query('"store receipt"', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results.map(r => r.id)).toEqual(['store receipt.md'])
    })

    it('should return nothing when every field is disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [makeDocument('receipt.md', 'receipt')],
        [
          'basename',
          'aliases',
          'directory',
          'content',
          'headings1',
          'headings2',
          'headings3',
          'unmarkedTags',
        ]
      )
      const query = new Query('receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results).toEqual([])
    })

    it('should search every field in a single file even if some are disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [makeDocument('notes.md', 'a receipt from the store')],
        ['content']
      )
      const query = new Query('receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, {
        prefixLength: 1,
        singleFilePath: 'notes.md',
      })
      // Assert
      expect(results.map(r => r.id)).toEqual(['notes.md'])
    })
  })

  describe('search categories', () => {
    const song: SearchCategory = {
      key: 'Song',
      rule: 'parentFolder',
      value: 'Song',
    }
    const documents = [
      makeDocument('Song/Yesterday.md', ''),
      makeDocument('Notes/Yesterday meeting.md', ''),
    ]
    const query = new Query('yesterday', {
      ignoreDiacritics: true,
      ignoreArabicDiacritics: false,
    })

    it('should hide notes that belong to a category', async () => {
      const searchEngine = await setup(documents, [], [song])
      const results = await searchEngine.search(query, {
        prefixLength: 1,
        hideCategories: true,
      })
      expect(results.map(r => r.id)).toEqual(['Notes/Yesterday meeting.md'])
    })

    it('should only search inside the selected category', async () => {
      const searchEngine = await setup(documents, [], [song])
      const results = await searchEngine.search(query, {
        prefixLength: 1,
        category: song,
      })
      expect(results.map(r => r.id)).toEqual(['Song/Yesterday.md'])
    })

    it('should not hide anything unless asked to', async () => {
      const searchEngine = await setup(documents, [], [song])
      const results = await searchEngine.search(query, { prefixLength: 1 })
      expect(results.map(r => r.id).sort()).toEqual([
        'Notes/Yesterday meeting.md',
        'Song/Yesterday.md',
      ])
    })
  })

  describe('alias ranking', () => {
    it('should rank alias matches above file name matches', async () => {
      // Arrange
      const searchEngine = await setup([
        makeDocument('mk tools.md', ''),
        { ...makeDocument('Mortal Kombat.md', ''), aliases: 'MK' },
      ])
      const query = new Query('mk', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results.map(r => r.id)).toEqual([
        'Mortal Kombat.md',
        'mk tools.md',
      ])
    })
  })

  describe('getSuggestions', () => {
    it('should not return content matches when the content field is disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [makeDocument('receipt.md', 'a receipt from the store')],
        ['content']
      )
      const query = new Query('receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.getSuggestions(query)
      // Assert
      expect(results.map(r => r.path)).toEqual(['receipt.md'])
      expect(results[0].matches).toEqual([])
    })

    it('should return content matches in a single file even if the content field is disabled', async () => {
      // Arrange
      const searchEngine = await setup(
        [makeDocument('notes.md', 'a receipt from the store')],
        ['content']
      )
      const query = new Query('receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.getSuggestions(query, {
        singleFilePath: 'notes.md',
      })
      // Assert
      expect(results[0].matches).toEqual([{ match: 'receipt', offset: 2 }])
    })
  })
})
