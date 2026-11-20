import type { Events } from 'obsidian'
import { getCommunityPlugin } from '../globals'
import type OmnisearchPlugin from '../main'
import {
  getDataviewResultPaths,
  isInAnySearchCategory,
  isInSearchCategory,
  isSearchCategoryActive,
  type SearchCategory,
  toDataviewQuery,
} from './search-categories'

type DataviewApi = {
  query(
    source: string
  ): Promise<
    | { successful: true; value: { type: string; values?: unknown } }
    | { successful: false; error: string }
  >
}

/**
 * Dataview queries are too slow to run on every keystroke, so their results
 * are kept until notes change, and only re-run when vault search opens
 */
export class SearchCategoryIndex {
  private dataviewPaths = new Map<string, ReadonlySet<string>>()
  private stale = true
  private refreshing: Promise<void> | null = null
  private readonly getDataviewPaths = (query: string) =>
    this.dataviewPaths.get(query.trim())

  constructor(private plugin: OmnisearchPlugin) {}

  public registerEvents(): void {
    const { app } = this.plugin
    const invalidate = () => this.invalidate()
    this.plugin.registerEvent(app.vault.on('create', invalidate))
    this.plugin.registerEvent(app.vault.on('delete', invalidate))
    this.plugin.registerEvent(app.vault.on('rename', invalidate))
    const metadataEvents: Events = app.metadataCache
    this.plugin.registerEvent(
      metadataEvents.on('dataview:index-ready', invalidate)
    )
    this.plugin.registerEvent(
      metadataEvents.on('dataview:metadata-change', invalidate)
    )
  }

  public invalidate(): void {
    this.stale = true
  }

  /**
   * Re-runs the Dataview queries of the categories if notes changed
   */
  public refresh(): Promise<void> {
    if (!this.stale) return Promise.resolve()
    this.refreshing ??= this.runQueries().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  public isInCategory(path: string, category: SearchCategory): boolean {
    return isInSearchCategory(path, category, this.getDataviewPaths)
  }

  public isInAnyCategory(path: string): boolean {
    return isInAnySearchCategory(
      path,
      this.plugin.settings.searchCategories,
      this.getDataviewPaths
    )
  }

  /**
   * @throws if Dataview is not enabled or the query is invalid
   */
  public async queryDataview(input: string): Promise<Set<string>> {
    const dataview = getCommunityPlugin<{ api?: DataviewApi }>(
      this.plugin.app,
      'dataview'
    )?.api
    if (!dataview) {
      throw new Error('Dataview is not enabled')
    }
    const result = await dataview.query(toDataviewQuery(input))
    if (!result.successful) {
      throw new Error(result.error)
    }
    return new Set(
      getDataviewResultPaths(result.value).filter(
        path => !!this.plugin.app.vault.getAbstractFileByPath(path)
      )
    )
  }

  private async runQueries(): Promise<void> {
    this.stale = false
    const queries = new Set(
      this.plugin.settings.searchCategories
        .filter(c => c.rule === 'dataview' && isSearchCategoryActive(c))
        .map(c => c.value.trim())
    )
    const paths = new Map<string, ReadonlySet<string>>()
    for (const query of queries) {
      try {
        paths.set(query, await this.queryDataview(query))
      } catch (e) {
        console.warn(`Omnisearch - Dataview query failed: ${query}`, e)
        paths.set(query, new Set())
      }
    }
    this.dataviewPaths = paths
  }
}
