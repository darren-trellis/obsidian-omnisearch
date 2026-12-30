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

type MinisearchCache = Awaited<
  ReturnType<OmnisearchPlugin['database']['getMinisearchCache']>
>

async function setup(
  documents: IndexedDocument[],
  disabledSearchFields: SearchableField[] = [],
  searchCategories: SearchCategory[] = [],
  minisearchCache: MinisearchCache = null,
  sort: {
    resultsSort?: 'backlinks' | 'relevance'
    backlinks?: Record<string, number>
  } = {}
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
      resultsSort: sort.resultsSort ?? 'relevance',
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
    embedsRepository: { getEmbeds: () => [], loadFromCache: async () => {} },
    database: { getMinisearchCache: async () => minisearchCache },
    backlinks: { getCount: (path: string) => sort.backlinks?.[path] ?? 0 },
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

function serializeCache(searchEngine: SearchEngine): MinisearchCache {
  return {
    paths: searchEngine.getSerializedIndexedDocuments(),
    data: JSON.stringify(searchEngine.getSerializedMiniSearch()),
    fields: searchEngine.getIndexedFields(),
  }
}

describe('SearchEngine', () => {
  describe('indexed fields', () => {
    it('should only index the enabled fields', async () => {
      // Arrange
      const searchEngine = await setup(
        [makeDocument('receipt.md', 'unicorn')],
        ['content', 'directory', 'headings1']
      )
      // Act
      const serialized = searchEngine.getSerializedMiniSearch()
      // Assert
      expect(Object.keys(serialized.fieldIds).sort()).toEqual(
        ['aliases', 'basename', 'headings2', 'headings3', 'unmarkedTags'].sort()
      )
      expect(serialized.index.map(([term]) => term)).not.toContain('unicorn')
      expect(searchEngine.getIndexedFields()).not.toContain('content')
    })

    it('should index the content when it is enabled', async () => {
      // Arrange
      const searchEngine = await setup([makeDocument('receipt.md', 'unicorn')])
      // Act
      const serialized = searchEngine.getSerializedMiniSearch()
      // Assert
      expect(serialized.index.map(([term]) => term)).toContain('unicorn')
    })

    it('should load a cache built with the same fields', async () => {
      // Arrange
      const documents = [makeDocument('receipt.md', 'unicorn')]
      const cache = serializeCache(await setup(documents, ['content']))
      const searchEngine = await setup([], ['content'], [], cache)
      // Act
      const loaded = await searchEngine.loadCache()
      // Assert
      expect(loaded).toBe(true)
      expect(searchEngine.getSerializedIndexedDocuments()).toEqual([
        { path: 'receipt.md', mtime: 0 },
      ])
    })

    it('should not load a cache built with other fields', async () => {
      // Arrange
      const documents = [makeDocument('receipt.md', 'unicorn')]
      const cache = serializeCache(await setup(documents))
      const searchEngine = await setup([], ['content'], [], cache)
      // Act
      const loaded = await searchEngine.loadCache()
      // Assert
      expect(loaded).toBe(false)
      expect(searchEngine.getSerializedIndexedDocuments()).toEqual([])
      expect(searchEngine.getIndexedFields()).not.toContain('content')
    })

    it('should consider that a cache without fields indexed every field', async () => {
      // Arrange
      const documents = [makeDocument('receipt.md', 'unicorn')]
      const cache = {
        ...serializeCache(await setup(documents))!,
        fields: undefined,
      }
      // Act
      const loadedWithAllFields = await (
        await setup([], [], [], cache)
      ).loadCache()
      const loadedWithoutContent = await (
        await setup([], ['content'], [], cache)
      ).loadCache()
      // Assert
      expect(loadedWithAllFields).toBe(true)
      expect(loadedWithoutContent).toBe(false)
    })

    it('should detect that the enabled fields differ from the indexed ones', async () => {
      // Arrange
      const disabledSearchFields: SearchableField[] = []
      const searchEngine = await setup(
        [makeDocument('receipt.md', 'unicorn')],
        disabledSearchFields
      )
      expect(searchEngine.indexedFieldsChanged()).toBe(false)
      // Act
      disabledSearchFields.push('content')
      // Assert
      expect(searchEngine.indexedFieldsChanged()).toBe(true)
      searchEngine.resetIndex()
      expect(searchEngine.indexedFieldsChanged()).toBe(false)
      expect(searchEngine.getSerializedIndexedDocuments()).toEqual([])
    })
  })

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

  describe('backlink sorting', () => {
    const documents = [
      makeDocument('Mortal Kombat.md', ''),
      makeDocument('Mortal Kombat 2.md', ''),
      makeDocument('Mortal Kombat 3.md', ''),
    ]
    const backlinks = { 'Mortal Kombat 2.md': 5, 'Mortal Kombat 3.md': 2 }
    const query = new Query('mortal', {
      ignoreDiacritics: true,
      ignoreArabicDiacritics: false,
    })

    it('should sort results by number of backlinks', async () => {
      const searchEngine = await setup(documents, [], [], null, {
        resultsSort: 'backlinks',
        backlinks,
      })
      const results = await searchEngine.search(query, { prefixLength: 1 })
      expect(results.map(r => r.id)).toEqual([
        'Mortal Kombat 2.md',
        'Mortal Kombat 3.md',
        'Mortal Kombat.md',
      ])
    })

    it('should rank backlinks above alias matches', async () => {
      const searchEngine = await setup(
        [...documents, { ...makeDocument('MK.md', ''), aliases: 'Mortal' }],
        [],
        [],
        null,
        { resultsSort: 'backlinks', backlinks }
      )
      const results = await searchEngine.search(query, { prefixLength: 1 })
      expect(results.map(r => r.id)).toEqual([
        'Mortal Kombat 2.md',
        'Mortal Kombat 3.md',
        'MK.md',
        'Mortal Kombat.md',
      ])
    })

    it('should ignore backlinks when sorting by relevance', async () => {
      const searchEngine = await setup(documents, [], [], null, {
        resultsSort: 'relevance',
        backlinks: { 'Mortal Kombat 3.md': 100 },
      })
      const results = await searchEngine.search(query, { prefixLength: 1 })
      expect(results[results.length - 1].id).toBe('Mortal Kombat 3.md')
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

    it('should find content matches in a single file when the content is not indexed', async () => {
      // Arrange
      const searchEngine = await setup(
        [
          makeDocument(
            'notes.md',
            'Bought groceries. The store receipt is in the drawer.'
          ),
        ],
        ['content']
      )
      const query = new Query('store receipt', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.getSuggestions(query, {
        singleFilePath: 'notes.md',
      })
      // Assert
      expect(results.map(r => r.path)).toEqual(['notes.md'])
      expect(results[0].foundWords).toEqual(
        expect.arrayContaining(['store', 'receipt'])
      )
      expect(results[0].matches).toEqual(
        expect.arrayContaining([
          { match: 'store', offset: 22 },
          { match: 'receipt', offset: 28 },
        ])
      )
    })

    it('should not return a result in a single file that does not exist', async () => {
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
        singleFilePath: 'missing.md',
      })
      // Assert
      expect(results).toEqual([])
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
