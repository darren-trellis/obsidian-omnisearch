import MiniSearch, {
  type AsPlainObject,
  type Options,
  type QueryCombination,
} from 'minisearch'
import {
  RecencyCutoff,
  isSearchFieldEnabled,
  searchableFields,
  type DocumentRef,
  type IndexedDocument,
  type ResultNote,
  type SearchableField,
} from '../globals'

import {
  chunkArray,
  countError,
  findMatchedAlias,
  getAliasesFromMetadata,
  getExtension,
  logVerbose,
  normalizeExactMatchContent,
  removeDiacritics,
} from '../tools/utils'
import { Notice } from 'obsidian'
import type { Query } from './query'
import { sortBy } from 'es-toolkit/compat'
import type OmnisearchPlugin from '../main'
import { Tokenizer } from './tokenizer'
import { TimeSlicedMiniSearch } from './time-sliced-minisearch'
import type { SearchCategory } from './search-categories'
import type { TFile } from 'obsidian'

/**
 * Minisearch types `SearchResult.id` as `any`, but Omnisearch always uses note
 * paths (strings) as document ids. Narrow it so that it can be used without
 * unsafe casts.
 */
type SearchResultWithPath = {
  id: string
  score: number
  terms: string[]
  queryTerms: string[]
  match: Record<string, string[]>
  tags?: string[]
  isEmbed?: boolean
  [key: string]: unknown
}

function isAliasMatch(result: SearchResultWithPath): boolean {
  return Object.values(result.match).some(fields => fields.includes('aliases'))
}

function getQueryTerms(query: QueryCombination): string[] {
  const terms = new Set<string>()
  const visit = (q: QueryCombination['queries'][number]): void => {
    if (typeof q === 'string') {
      if (q) terms.add(q)
    } else if (typeof q === 'object') {
      q.queries.forEach(visit)
    }
  }
  visit(query)
  return [...terms]
}

function haveSameFields(a: SearchableField[], b: SearchableField[]): boolean {
  return a.length === b.length && a.every(f => b.includes(f))
}

export class SearchEngine {
  private tokenizer: Tokenizer
  /**
   * Created lazily, because the plugin settings (and thus the enabled fields)
   * are not loaded yet when the search engine is instantiated
   */
  private index: { minisearch: MiniSearch; fields: SearchableField[] } | null =
    null
  /** Map<path, mtime> */
  private indexedDocuments: Map<string, number> = new Map()

  // private previousResults: SearchResult[] = []
  // private previousQuery: Query | null = null

  constructor(protected plugin: OmnisearchPlugin) {
    this.tokenizer = new Tokenizer(plugin)
  }

  private get minisearch(): MiniSearch {
    return this.getIndex().minisearch
  }

  private getIndex(): { minisearch: MiniSearch; fields: SearchableField[] } {
    if (!this.index) {
      const fields = this.getEnabledFields()
      this.index = {
        minisearch: new MiniSearch(this.getOptions(fields)),
        fields,
      }
    }
    return this.index
  }

  /**
   * Only the fields enabled in the settings are indexed
   */
  private getEnabledFields(): SearchableField[] {
    return searchableFields.filter(f =>
      isSearchFieldEnabled(this.plugin.settings, f)
    )
  }

  public getIndexedFields(): SearchableField[] {
    return this.getIndex().fields
  }

  /**
   * True if the index was built with other fields than the ones currently enabled
   */
  public indexedFieldsChanged(): boolean {
    return !haveSameFields(this.getIndexedFields(), this.getEnabledFields())
  }

  /**
   * Empties the index, and rebuilds it with the currently enabled fields
   */
  public resetIndex(): void {
    this.index = null
    this.indexedDocuments.clear()
  }

  /**
   * Return true if the cache is valid
   */
  async loadCache(): Promise<boolean> {
    await this.plugin.embedsRepository.loadFromCache()
    const cache = await this.plugin.database.getMinisearchCache()
    if (cache) {
      // Caches written before the fields were stored indexed every field
      const cachedFields = cache.fields ?? [...searchableFields]
      const fields = this.getEnabledFields()
      if (!haveSameFields(cachedFields, fields)) {
        console.debug(
          'Omnisearch - The cached index was built with other fields, ignoring it'
        )
        new Notice(
          'Omnisearch - searched fields have changed, your vault will be re-indexed.'
        )
        this.resetIndex()
        return false
      }
      const data =
        typeof cache.data === 'string'
          ? (JSON.parse(cache.data) as AsPlainObject)
          : cache.data
      this.index = {
        minisearch: await TimeSlicedMiniSearch.loadTimeSliced(
          data,
          this.getOptions(fields)
        ),
        fields,
      }
      this.indexedDocuments = new Map(cache.paths.map(o => [o.path, o.mtime]))
      return true
    }
    console.debug('Omnisearch - No cache found')
    return false
  }

  /**
   * Returns the list of documents that need to be reindexed or removed,
   * either because they are new, have been modified, or have been deleted
   * @param docs
   */
  getDocumentsToReindex(docs: DocumentRef[]): {
    toAdd: DocumentRef[]
    toRemove: DocumentRef[]
  } {
    const docsMap = new Map(docs.map(d => [d.path, d.mtime]))

    const toAdd = docs.filter(
      d =>
        !this.indexedDocuments.has(d.path) ||
        this.indexedDocuments.get(d.path) !== d.mtime
    )

    const toRemove = [...this.indexedDocuments]
      .filter(
        ([path, mtime]) => !docsMap.has(path) || docsMap.get(path) !== mtime
      )
      .map(o => ({ path: o[0], mtime: o[1] }))
    return { toAdd, toRemove }
  }

  /**
   * Add notes/PDFs/images to the search index
   * @param paths
   */
  public async addFromPaths(paths: string[]): Promise<void> {
    logVerbose('Adding files', paths)
    let documents = (
      await Promise.all(
        paths.map(
          async path => await this.plugin.documentsRepository.getDocument(path)
        )
      )
    ).filter(d => !!d?.path)
    logVerbose('Sorting documents to first index markdown')
    // Index markdown files first
    documents = sortBy(documents, d => (d.path.endsWith('.md') ? 0 : 1))

    // If a document is already added, discard it
    this.removeFromPaths(
      documents.filter(d => this.indexedDocuments.has(d.path)).map(d => d.path)
    )

    // Split the documents in smaller chunks to add them to minisearch
    const chunkedDocs = chunkArray(documents, 500)
    for (const docs of chunkedDocs) {
      logVerbose('Indexing into search engine', docs)
      // Update the list of indexed docs
      docs.forEach(doc => this.indexedDocuments.set(doc.path, doc.mtime))

      // Discard files that may have been already added (though it shouldn't happen)
      const alreadyAdded = docs.filter(doc => this.minisearch.has(doc.path))
      this.removeFromPaths(alreadyAdded.map(o => o.path))

      // Add docs to minisearch
      await this.minisearch.addAllAsync(docs)

      // A file may have been deleted while we were reading/indexing it.
      // Its delete handler ran before the doc was in minisearch,
      // so it couldn't discard it.
      // Remove vanished files now to avoid keeping stale entries.
      const deleted = docs.filter(
        doc => !this.plugin.app.vault.getAbstractFileByPath(doc.path)
      )
      if (deleted.length) {
        this.removeFromPaths(deleted.map(doc => doc.path))
      }
    }
  }

  /**
   * Discard a document from minisearch
   * @param paths
   */
  public removeFromPaths(paths: string[]): void {
    paths.forEach(p => this.indexedDocuments.delete(p))
    // Make sure to not discard a file that we don't have
    const existing = paths.filter(p => this.minisearch.has(p))
    this.minisearch.discardAll(existing)
  }

  /**
   * Searches the index for the given query,
   * and returns an array of raw results
   */
  public async search(
    query: Query,
    options: {
      prefixLength: number
      singleFilePath?: string
      /** Only keep notes in this category */
      category?: SearchCategory | null
      /** Hide notes that belong to a search category */
      hideCategories?: boolean
    }
  ): Promise<SearchResultWithPath[]> {
    const settings = this.plugin.settings
    if (query.isEmpty()) {
      // this.previousResults = []
      // this.previousQuery = null
      return []
    }

    logVerbose('=== New search ===')
    logVerbose('Starting search for', query)

    let fuzziness: number
    switch (settings.fuzziness) {
      case '0':
        fuzziness = 0
        break
      case '1':
        fuzziness = 0.1
        break
      default:
        fuzziness = 0.2
        break
    }

    const indexedFields = this.getIndexedFields()
    if (options.singleFilePath && !indexedFields.includes('content')) {
      return this.searchSingleFileWithoutContentIndex(
        query,
        options.singleFilePath
      )
    }

    const fields = options.singleFilePath
      ? indexedFields
      : indexedFields.filter(f => isSearchFieldEnabled(settings, f))
    if (!fields.length) {
      return []
    }

    const searchTokens = this.tokenizer.tokenizeForSearch(query.segmentsToStr())
    logVerbose(JSON.stringify(searchTokens, null, 1))
    let results: SearchResultWithPath[] = this.minisearch.search(searchTokens, {
      fields,
      prefix: term => term.length >= options.prefixLength,
      // length <= 3: no fuzziness
      // length <= 5: fuzziness of 10%
      // length > 5: fuzziness of 20%
      fuzzy: term =>
        term.length <= 3 ? 0 : term.length <= 5 ? fuzziness / 2 : fuzziness,
      boost: {
        basename: settings.weightBasename,
        aliases: settings.weightBasename,
        displayTitle: settings.weightBasename,
        directory: settings.weightDirectory,
        headings1: settings.weightH1,
        headings2: settings.weightH2,
        headings3: settings.weightH3,
        unmarkedTags: settings.weightUnmarkedTags,
      },
      // The query is already tokenized, don't tokenize again
      tokenize: text => [text],
      boostDocument(_id, _term, storedFields) {
        if (
          !storedFields?.mtime ||
          settings.recencyBoost === RecencyCutoff.Disabled
        ) {
          return 1
        }
        const mtime = storedFields?.mtime as number
        const now = new Date().valueOf()
        const daysElapsed = (now - mtime) / (24 * 3600_000)

        // Documents boost
        const cutoff = {
          [RecencyCutoff.Day]: -3,
          [RecencyCutoff.Week]: -0.3,
          [RecencyCutoff.Month]: -0.1,
        } as const
        return (
          1 + Math.exp(cutoff[settings.recencyBoost] * (daysElapsed / 1000))
        )
      },
    })

    logVerbose(`Found ${results.length} results`, results)

    // Filter query results to only keep files that match query.query.ext (if any)
    if (query.query.ext?.length) {
      results = results.filter(r => {
        // ".can" should match ".canvas"
        const ext = '.' + getExtension(r.id)
        return query.query.ext?.some(e =>
          ext.startsWith(e.startsWith('.') ? e : '.' + e)
        )
      })
    }

    // Filter query results that match the path
    if (query.query.path) {
      results = results.filter(r => {
        const rPath = settings.ignoreDiacritics
          ? removeDiacritics(
              r.id,
              settings.ignoreArabicDiacritics
            ).toLowerCase()
          : r.id.toLowerCase()
        return query.query.path?.some(p => rPath.includes(p.toLowerCase()))
      })
    }
    if (query.query.exclude.path) {
      results = results.filter(r => {
        const rPath = settings.ignoreDiacritics
          ? removeDiacritics(
              r.id,
              settings.ignoreArabicDiacritics
            ).toLowerCase()
          : r.id.toLowerCase()
        return !query.query.exclude.path?.some(p =>
          rPath.includes(p.toLowerCase())
        )
      })
    }

    if (!results.length) {
      return []
    }

    if (options.singleFilePath) {
      return results.filter(r => r.id === options.singleFilePath)
    }

    const { category } = options
    if (category) {
      results = results.filter(r =>
        this.plugin.searchCategories.isInCategory(r.id, category)
      )
    } else if (options.hideCategories) {
      results = results.filter(
        r => !this.plugin.searchCategories.isInAnyCategory(r.id)
      )
    }

    logVerbose(
      'searching with downranked folders',
      settings.downrankedFoldersFilters
    )

    // Hide or downrank files that are in Obsidian's excluded list
    if (settings.hideExcluded) {
      // Filter the files out
      results = results.filter(
        result =>
          !(
            this.plugin.app.metadataCache.isUserIgnored &&
            this.plugin.app.metadataCache.isUserIgnored(result.id)
          )
      )
    } else {
      // Just downrank them
      results.forEach(result => {
        if (
          this.plugin.app.metadataCache.isUserIgnored &&
          this.plugin.app.metadataCache.isUserIgnored(result.id)
        ) {
          result.score /= 10
        }
      })
    }

    // Extract tags from the query
    const tags = query.getTags()

    for (const result of results) {
      const path = result.id
      if (settings.downrankedFoldersFilters.length > 0) {
        // downrank files that are in folders listed in the downrankedFoldersFilters
        let downrankingFolder = false
        settings.downrankedFoldersFilters.forEach(filter => {
          if (path.startsWith(filter)) {
            // we don't want the filter to match the folder sources, e.g.
            // it needs to match a whole folder name
            if (path === filter || path.startsWith(filter + '/')) {
              logVerbose('searching with downranked folders in path: ', path)
              downrankingFolder = true
            }
          }
        })
        if (downrankingFolder) {
          result.score /= 10
        }
        const pathParts = path.split('/')
        const pathPartsLength = pathParts.length
        for (let i = 0; i < pathPartsLength; i++) {
          const pathPart = pathParts[i]
          if (settings.downrankedFoldersFilters.includes(pathPart)) {
            result.score /= 10
            break
          }
        }
      }

      const metadata = this.plugin.app.metadataCache.getCache(path)
      if (metadata) {
        // Boost custom properties
        for (const { name, weight } of settings.weightCustomProperties) {
          const values = metadata?.frontmatter?.[name] as string[] | undefined
          if (values && result.terms.some(t => values.includes(t))) {
            logVerbose(`Boosting field "${name}" x${weight} for ${path}`)
            result.score *= weight
          }
        }
      }

      // Boost results whose title (basename or displayTitle) starts with the full query
      const queryStr = query.segmentsToStr().toLowerCase()
      if (queryStr) {
        let title = (path.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
        if (metadata && settings.displayTitle) {
          if (settings.displayTitle === '#heading') {
            title =
              metadata?.headings?.find(h => h.level === 1)?.heading ?? title
          } else {
            title =
              (metadata?.frontmatter?.[settings.displayTitle] as
                string | undefined) ?? title
          }
        }
        if (title.toLowerCase().startsWith(queryStr)) {
          logVerbose(`Exact title prefix match: ${path}`)
          result.score *= 100
        }
      }

      // Put the results with tags on top
      for (const tag of tags) {
        if (((result.tags as string[]) ?? []).includes(tag)) {
          result.score *= 100
        }
      }
    }
    logVerbose('Sorting and limiting results')

    // Sort results and keep the 50 best. Alias matches come before other
    // results, after the number of backlinks when sorting by backlinks.
    const byBacklinks = settings.resultsSort === 'backlinks'
    const { backlinks } = this.plugin
    results = results
      .sort(
        (a, b) =>
          (byBacklinks
            ? backlinks.getCount(b.id) - backlinks.getCount(a.id)
            : 0) ||
          Number(isAliasMatch(b)) - Number(isAliasMatch(a)) ||
          b.score - a.score
      )
      .slice(0, 50)

    logVerbose('Filtered results:', results)

    if (results.length) logVerbose('First result:', results[0])

    const documents = await Promise.all(
      results.map(async result => {
        const doc = await this.plugin.documentsRepository.getDocument(result.id)
        if (!doc) {
          console.warn(`Omnisearch - Note "${result.id}" not in the live cache`)
          countError(true)
        }
        return doc
      })
    )

    // If the search query contains quotes, filter out results that don't have the exact match
    const exactTerms = query.getExactTerms()
    if (exactTerms.length) {
      logVerbose('Filtering with quoted terms: ', exactTerms)
      const searchContent = isSearchFieldEnabled(settings, 'content')
      results = results.filter(r => {
        const document = documents.find(d => d.path === r.id)
        const title = document?.path.toLowerCase() ?? ''
        const content = searchContent
          ? normalizeExactMatchContent(document?.content ?? '')
          : ''
        return exactTerms.every(
          q =>
            content.includes(q) ||
            removeDiacritics(
              title,
              this.plugin.settings.ignoreArabicDiacritics
            ).includes(q)
        )
      })
    }

    // If the search query contains exclude terms, filter out results that have them
    const exclusions = query.query.exclude.text
    if (exclusions.length) {
      logVerbose('Filtering with exclusions')
      results = results.filter(r => {
        const content = (
          documents.find(d => d.path === r.id)?.content ?? ''
        ).toLowerCase()
        return exclusions.every(q => !content.includes(q))
      })
    }

    logVerbose('Deduping')
    // FIXME:
    // Dedupe results - clutch for https://github.com/scambier/obsidian-omnisearch/issues/129
    results = results.filter(
      (result, index, arr) => arr.findIndex(t => t.id === result.id) === index
    )

    // this.previousQuery = query
    // this.previousResults = results

    return results
  }

  /**
   * In-file search when the note content is not indexed: highlight the query
   * words instead of the terms matched by MiniSearch
   */
  private async searchSingleFileWithoutContentIndex(
    query: Query,
    path: string
  ): Promise<SearchResultWithPath[]> {
    const doc = await this.plugin.documentsRepository.getDocument(path)
    if (!doc) {
      return []
    }
    const terms = getQueryTerms(
      this.tokenizer.tokenizeForSearch(query.segmentsToStr())
    )
    return [{ id: path, score: 0, terms, queryTerms: terms, match: {} }]
  }

  public getCategoryFiles(category: SearchCategory): TFile[] {
    return this.plugin.app.vault
      .getFiles()
      .filter(
        file =>
          this.plugin.notesIndexer.isFileIndexable(file.path) &&
          this.plugin.searchCategories.isInCategory(file.path, category)
      )
  }

  /**
   * The most recently modified notes of a category, for an empty search
   */
  public async getRecentCategoryNotes(
    category: SearchCategory
  ): Promise<ResultNote[]> {
    const files = this.getCategoryFiles(category)
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 50)
    const documents = await Promise.all(
      files.map(file => this.plugin.documentsRepository.getDocument(file.path))
    )
    return documents
      .filter(doc => !!doc)
      .map(doc => ({
        ...doc,
        score: 0,
        foundWords: [],
        matches: [],
        isEmbed: false,
      }))
  }

  /**
   * Searches the index, and returns an array of ResultNote objects.
   * If we have the singleFile option set,
   * the array contains a single result from that file
   * @param query
   * @param options
   * @returns
   */
  public async getSuggestions(
    query: Query,
    options?: Partial<{
      singleFilePath?: string
      category?: SearchCategory | null
      hideCategories?: boolean
    }>
  ): Promise<ResultNote[]> {
    // Clear highlight regex cache for fresh search
    this.plugin.textProcessor.clearHighlightCache()

    // Get the raw results
    const results: SearchResultWithPath[] = await this.search(query, {
      prefixLength: this.plugin.settings.simpleSearch ? 3 : 1,
      singleFilePath: options?.singleFilePath,
      category: options?.category,
      hideCategories: options?.hideCategories,
    })

    const documents = await Promise.all(
      results.map(
        async result =>
          await this.plugin.documentsRepository.getDocument(result.id)
      )
    )

    // Inject embeds for images, documents, and PDFs
    let total = documents.length
    for (let i = 0; i < total; i++) {
      const doc = documents[i]
      if (!doc) continue

      const embeds = this.plugin.embedsRepository
        .getEmbeds(doc.path)
        .slice(0, this.plugin.settings.maxEmbeds)

      // Inject embeds in the results
      for (const embed of embeds) {
        const newDoc = await this.plugin.documentsRepository.getDocument(embed)
        if (!newDoc?.path) continue
        total++
        documents.splice(i + 1, 0, newDoc)
        results.splice(i + 1, 0, {
          id: newDoc.path,
          score: 0,
          terms: [],
          queryTerms: [],
          match: {},
          isEmbed: true,
        })
        i++ // Increment i to skip the newly inserted document
      }
    }

    const showContent =
      !!options?.singleFilePath ||
      isSearchFieldEnabled(this.plugin.settings, 'content')

    // Map the raw results to get usable suggestions
    const resultNotes = results.map((result, index) => {
      logVerbose('Locating matches for', result.id)
      let note = documents.find(d => d.path === result.id)
      if (!note) {
        // throw new Error(`Omnisearch - Note "${result.id}" not indexed`)
        console.warn(`Omnisearch - Note "${result.id}" not in the live cache`)
        note = {
          content: '',
          basename: result.id,
          path: result.id,
        } as IndexedDocument
      }

      // Clean search matches that match quoted expressions,
      // and inject those expressions instead
      const foundWords = [
        // Matching terms from the result,
        // do not necessarily match the query
        ...result.terms,

        // Quoted expressions
        ...query.getExactTerms(),

        // Tags, starting with #
        ...query.getTags(),
      ]
      logVerbose('Matching tokens:', foundWords)

      logVerbose('Getting matches locations...')
      // Only compute matches eagerly for first 10 visible results
      // Remaining results compute matches lazily in ResultItemVault on mount
      const matches =
        showContent && index < 10
          ? this.plugin.textProcessor.getMatches(
              note.content,
              foundWords,
              query
            )
          : []
      logVerbose(`Matches for note "${note.path}"`, matches)
      const matchedAlias = isAliasMatch(result)
        ? findMatchedAlias(
            getAliasesFromMetadata(
              this.plugin.app.metadataCache.getCache(note.path)
            ),
            result.terms,
            this.plugin.settings.ignoreDiacritics
          )
        : undefined
      const resultNote: ResultNote = {
        score: result.score,
        foundWords,
        matches,
        isEmbed: result.isEmbed as boolean,
        matchedAlias,
        ...note,
      }
      return resultNote
    })

    logVerbose('Suggestions:', resultNotes)

    return resultNotes
  }

  /**
   * For cache saving
   */
  public getSerializedMiniSearch(): AsPlainObject {
    return this.minisearch.toJSON()
  }

  /**
   * For cache saving
   */
  public getSerializedIndexedDocuments(): { path: string; mtime: number }[] {
    return Array.from(this.indexedDocuments).map(([path, mtime]) => ({
      path,
      mtime,
    }))
  }

  private getOptions(fields: SearchableField[]): Options<IndexedDocument> {
    return {
      tokenize: this.tokenizer.tokenizeForIndexing.bind(this.tokenizer),
      extractField: (doc, fieldName) => {
        if (fieldName === 'directory') {
          // return path without the filename
          const parts = doc.path.split('/')
          parts.pop()
          return parts.join('/')
        }
        // MiniSearch expects a string. Some fields (e.g. `tags`) are arrays at
        // runtime, and MiniSearch stores/consumes them as such.
        return doc[fieldName as keyof IndexedDocument] as string
      },
      processTerm: (term: string) =>
        (this.plugin.settings.ignoreDiacritics
          ? removeDiacritics(term, this.plugin.settings.ignoreArabicDiacritics)
          : term
        ).toLowerCase(),
      idField: 'path',
      // `directory` is different from `path`, since `path` is the unique index and needs to include the filename
      fields: [...fields],
      storeFields: ['tags', 'mtime'],
      logger(_level, _message, code) {
        if (code === 'version_conflict') {
          new Notice(
            'Omnisearch - your index cache may be incorrect or corrupted. If this message keeps appearing, go to settings to clear the cache.',
            5000
          )
        }
      },
    }
  }
}
