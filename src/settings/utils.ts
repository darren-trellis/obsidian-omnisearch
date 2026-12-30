import { App, Platform, Plugin } from 'obsidian'
import { settings } from '.'
import {
  K_DISABLE_OMNISEARCH,
  RecencyCutoff,
  type SearchableField,
} from '../globals'
import type { SearchCategory } from '../search/search-categories'

export function htmlDescription(htmlContent: string): DocumentFragment {
  const desc = new DocumentFragment()
  const span = desc.createSpan()

  // Parse HTML string safely using DOMParser
  const parser = new DOMParser()
  const parsed = parser.parseFromString(
    `<div>${htmlContent}</div>`,
    'text/html'
  )

  // Check for parse errors
  if (parsed.body.querySelector('parsererror')) {
    // Fallback to plain text if parsing fails
    span.textContent = htmlContent
    return desc
  }

  // Copy all child nodes from parsed content to span
  const sourceDiv = parsed.body.firstElementChild as HTMLElement
  if (sourceDiv) {
    while (sourceDiv.firstChild) {
      span.appendChild(sourceDiv.firstChild)
    }
  }

  return desc
}

export const needsARestart = `<strong style="color: var(--text-accent)">Needs a restart to fully take effect.</strong>`

export interface WeightingSettings {
  weightBasename: number
  weightDirectory: number
  weightH1: number
  weightH2: number
  weightH3: number
  weightUnmarkedTags: number
}
export function isPluginDisabled(app: App): boolean {
  return app.loadLocalStorage(K_DISABLE_OMNISEARCH) === '1'
}

export async function saveSettings(plugin: Plugin): Promise<void> {
  await plugin.saveData(settings)
}

export function isCacheEnabled(): boolean {
  return !Platform.isIosApp && settings.useCache
}
export interface OmnisearchSettings extends WeightingSettings {
  weightCustomProperties: { name: string; weight: number }[]
  /** Notes hidden from vault search unless their category is selected */
  searchCategories: SearchCategory[]
  /** Fields excluded from vault search */
  disabledSearchFields: SearchableField[]
  /** Enables caching to speed up indexing */
  useCache: boolean
  /** Respect the "excluded files" Obsidian setting by downranking results ignored files */
  hideExcluded: boolean
  /** Boost more recent files */
  recencyBoost: RecencyCutoff
  /** downrank files in the given folders */
  downrankedFoldersFilters: string[]
  /** Ignore diacritics when indexing files */
  ignoreDiacritics: boolean
  ignoreArabicDiacritics: boolean

  /** Extensions of plain text files to index, in addition to .md */
  indexedFileTypes: string[]
  /** Index files without extension */
  indexFilesWithoutExtension: boolean
  /** Custom title field */
  displayTitle: string
  /** Enable PDF indexing */
  PDFIndexing: boolean
  /** Enable Images indexing */
  imagesIndexing: boolean
  /** Enable Office documents indexing */
  officeIndexing: boolean
  /** Enable image ai indexing */
  aiImageIndexing: boolean

  /** Enable indexing of unknown files */
  unsupportedFilesIndexing: 'yes' | 'no' | 'default'
  /** Placeholder text of the vault search input */
  vaultSearchPlaceholder: string
  /** Placeholder text of the in-file search input */
  inFileSearchPlaceholder: string
  /** Show the keyboard shortcuts list at the bottom of the search modals */
  showKeyboardShortcuts: boolean
  /** Use Omnisearch to find notes in Obsidian's [[ link suggestions */
  replaceLinkSuggestions: boolean
  /** Show the number of backlinks of each vault search result */
  showBacklinkCount: boolean
  /** Show the file extension next to the title in vault search results */
  showFileExtension: boolean
  /** Activate the small 🔍 button on Obsidian's ribbon */
  ribbonIcon: boolean
  /** Display the small contextual excerpt in search results */
  showExcerpt: boolean
  /** Number of embeds references to display in search results */
  maxEmbeds: number
  /** Render line returns with <br> in excerpts */
  renderLineReturnInExcerpts: boolean
  /** Prefer body matches over frontmatter matches when building excerpts */
  excerptSkipFrontmatter: boolean
  /** Enable a "create note" button in the Vault Search modal */
  showCreateButton: boolean
  /** Re-execute the last query when opening Omnisearch */
  showPreviousQueryResults: boolean
  /** Move the cursor to the first match when opening a note from the Vault Search modal */
  scrollToMatch: boolean
  /** Key for the welcome message when Obsidian is updated. A message is only shown once. */
  welcomeMessage: string
  /** If a query returns 0 result, try again with more relax conditions */
  simpleSearch: boolean
  tokenizeUrls: boolean
  highlight: boolean
  splitCamelCase: boolean
  verboseLogging: boolean
  vimLikeNavigationShortcut: boolean
  /** Order of search results, after alias matches */
  resultsSort: 'backlinks' | 'relevance'
  /** Number of results Page Up and Page Down move by */
  resultsPageSize: number
  fuzziness: '0' | '1' | '2'
  httpApiEnabled: boolean
  httpApiPort: string
  httpApiNotice: boolean

  DANGER_httpHost: string | null
  DANGER_forceSaveCache: boolean
}
