import { TFile } from 'obsidian'
import { get } from 'svelte/store'
import {
  indexingStep,
  IndexingStepType,
  isSearchFieldEnabled,
  type SearchableField,
} from '../globals'
import type OmnisearchPlugin from '../main'
import { Query } from '../search/query'
import { removeDiacritics } from './utils'

type Runnable = { isCancelled(): boolean }

type FileSuggestion = {
  type: 'file'
  file: TFile
  path: string
  score: number
  matches: [number, number][]
}

type AliasSuggestion = Omit<FileSuggestion, 'type'> & {
  type: 'alias'
  alias: string
}

type LinkSuggestManager = {
  getFileSuggestions: (
    this: LinkSuggestManager,
    runnable: Runnable,
    query: string
  ) => Promise<unknown[]>
}

type WorkspaceWithEditorSuggest = {
  editorSuggest?: {
    suggests: { suggestManager?: Partial<LinkSuggestManager> }[]
  }
}

export function getMatchRanges(
  text: string,
  words: string[],
  ignoreDiacritics = true
): [number, number][] {
  const normalized = ignoreDiacritics ? removeDiacritics(text) : text
  const haystack = (
    normalized.length === text.length ? normalized : text
  ).toLowerCase()

  const ranges: [number, number][] = []
  for (const word of new Set(words.map(w => w.toLowerCase()))) {
    if (!word) continue
    let index = haystack.indexOf(word)
    while (index !== -1) {
      ranges.push([index, index + word.length])
      index = haystack.indexOf(word, index + word.length)
    }
  }

  ranges.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1])
    } else {
      merged.push([...range])
    }
  }
  return merged
}

function getPathMatches(
  plugin: OmnisearchPlugin,
  path: string,
  words: string[]
): [number, number][] {
  const nameStart = path.lastIndexOf('/') + 1
  const isEnabled = (field: SearchableField) =>
    isSearchFieldEnabled(plugin.settings, field)
  return getMatchRanges(path, words, plugin.settings.ignoreDiacritics).filter(
    ([start]) => isEnabled(start < nameStart ? 'directory' : 'basename')
  )
}

async function getOmnisearchSuggestions(
  plugin: OmnisearchPlugin,
  runnable: Runnable,
  text: string
): Promise<(FileSuggestion | AliasSuggestion)[]> {
  const { settings } = plugin
  const query = new Query(text, {
    ignoreDiacritics: settings.ignoreDiacritics,
    ignoreArabicDiacritics: settings.ignoreArabicDiacritics,
  })
  const results = await plugin.searchEngine.getSuggestions(query)
  if (runnable.isCancelled()) return []

  const suggestions: (FileSuggestion | AliasSuggestion)[] = []
  for (const result of results) {
    if (result.isEmbed) continue
    const file = plugin.app.vault.getAbstractFileByPath(result.path)
    if (!(file instanceof TFile)) continue
    const path =
      file.extension === 'md' ? file.path.slice(0, -'.md'.length) : file.path
    const score = results.length - suggestions.length
    if (result.matchedAlias) {
      suggestions.push({
        type: 'alias',
        alias: result.matchedAlias,
        file,
        path,
        score,
        matches: getMatchRanges(
          result.matchedAlias,
          result.foundWords,
          plugin.settings.ignoreDiacritics
        ),
      })
    } else {
      suggestions.push({
        type: 'file',
        file,
        path,
        score,
        matches: getPathMatches(plugin, path, result.foundWords),
      })
    }
  }
  return suggestions
}

/**
 * Routes the file lookup of Obsidian's `[[` suggesters (private API) through
 * Omnisearch. The lookup class is shared by the editor and the properties
 * editor, so it is patched on its prototype. Rendering, headings, blocks,
 * aliases and link insertion stay native.
 * @returns A function that restores the original lookup
 */
export function hookLinkSuggest(plugin: OmnisearchPlugin): () => void {
  const workspace = plugin.app
    .workspace as unknown as WorkspaceWithEditorSuggest
  const editorManager = workspace.editorSuggest?.suggests
    .map(s => s.suggestManager)
    .find(m => typeof m?.getFileSuggestions === 'function') as
    LinkSuggestManager | undefined

  if (!editorManager) {
    console.warn('Omnisearch - Could not find the link suggester to replace')
    return () => {}
  }
  const manager = Object.getPrototypeOf(editorManager) as LinkSuggestManager

  const original = manager.getFileSuggestions
  manager.getFileSuggestions = async function (runnable, query) {
    if (
      !plugin.settings.replaceLinkSuggestions ||
      !query.trim() ||
      get(indexingStep) !== IndexingStepType.Done
    ) {
      return original.call(this, runnable, query)
    }
    return getOmnisearchSuggestions(plugin, runnable, query)
  }

  return () => {
    manager.getFileSuggestions = original
  }
}
