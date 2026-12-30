import Dexie from 'dexie'
import type { AsPlainObject } from 'minisearch'
import type { DocumentRef, SearchableField } from './globals'
import { Notice } from 'obsidian'
import type OmnisearchPlugin from './main'

export class Database extends Dexie {
  public static readonly dbVersion = 11
  searchHistory!: Dexie.Table<{ id?: number; query: string }, number>
  minisearch!: Dexie.Table<
    {
      date: string
      paths: DocumentRef[]
      /** The serialized index, as a JSON string. Older caches store the object */
      data: AsPlainObject | string
      /** The indexed fields. Older caches don't have it, and index every field */
      fields?: SearchableField[]
    },
    string
  >
  embeds!: Dexie.Table<{ embedded: string; referencedBy: string[] }, string>

  constructor(private plugin: OmnisearchPlugin) {
    super(Database.getDbName(plugin.app.appId))
    // Database structure
    this.version(Database.dbVersion).stores({
      searchHistory: '++id',
      minisearch: 'date',
      embeds: 'embedded',
    })
  }

  private static getDbName(appId: string) {
    return 'omnisearch/cache/' + appId
  }

  //#endregion Table declarations

  public async getMinisearchCache(): Promise<{
    paths: DocumentRef[]
    data: AsPlainObject | string
    fields?: SearchableField[]
  } | null> {
    try {
      const cachedIndex = (await this.plugin.database.minisearch.toArray())[0]
      return cachedIndex
    } catch (e) {
      new Notice(
        'Omnisearch - cache missing or invalid. Some freezes may occur while Omnisearch indexes your vault.'
      )
      console.error('Omnisearch - Error while loading Minisearch cache')
      console.error(e)
      return null
    }
  }

  public async writeMinisearchCache(): Promise<void> {
    // A single string is much faster to read back from IndexedDB than
    // the deeply nested index object
    const minisearchJson = JSON.stringify(
      this.plugin.searchEngine.getSerializedMiniSearch()
    )
    const paths = this.plugin.searchEngine.getSerializedIndexedDocuments()
    const database = this.plugin.database
    await database.minisearch.clear()
    await database.minisearch.add({
      date: new Date().toISOString(),
      paths,
      data: minisearchJson,
      fields: this.plugin.searchEngine.getIndexedFields(),
    })
    console.debug('Omnisearch - Search cache written')
  }

  /**
   * Deletes Omnisearch databases that have an older version than the current one
   */
  public async clearOldDatabases(): Promise<void> {
    const toDelete = (await indexedDB.databases()).filter(
      db =>
        db.name === Database.getDbName(this.plugin.app.appId) &&
        // version multiplied by 10 https://github.com/dexie/Dexie.js/issues/59
        db.version !== Database.dbVersion * 10
    )
    if (toDelete.length) {
      console.debug('Omnisearch - Those IndexedDb databases will be deleted:')
      for (const db of toDelete) {
        if (db.name) {
          indexedDB.deleteDatabase(db.name)
        }
      }
    }
  }

  public async clearCache() {
    await this.minisearch.clear()
    await this.embeds.clear()
    new Notice('Omnisearch - cache cleared. Please restart Obsidian.')
  }
}
