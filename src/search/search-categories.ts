export type SearchCategoryRule =
  'parentFolder' | 'folder' | 'fileName' | 'dataview'

export type SearchCategory = {
  /** Text typed in the search box to search inside this category */
  key: string
  rule: SearchCategoryRule
  value: string
}

const regexCache = new Map<string, RegExp | null>()

function getFileNameRegex(pattern: string): RegExp | null {
  if (!regexCache.has(pattern)) {
    try {
      regexCache.set(pattern, new RegExp(pattern, 'iu'))
    } catch {
      regexCache.set(pattern, null)
    }
  }
  return regexCache.get(pattern) ?? null
}

/**
 * A category without a key or a value can't be searched,
 * so it doesn't hide anything either
 */
export function isSearchCategoryActive(category: SearchCategory): boolean {
  return !!category.key.trim() && !!category.value.trim()
}

/** Returns the paths found by a Dataview query, once it has run */
export type DataviewPathsLookup = (
  query: string
) => ReadonlySet<string> | undefined

export function isInSearchCategory(
  path: string,
  category: SearchCategory,
  getDataviewPaths?: DataviewPathsLookup
): boolean {
  if (!isSearchCategoryActive(category)) return false
  const value = category.value.trim()
  const parts = path.split('/')
  const fileName = parts.pop() ?? ''
  const folder = parts.join('/').toLowerCase()

  switch (category.rule) {
    case 'parentFolder':
      return (
        (parts[parts.length - 1] ?? '').toLowerCase() === value.toLowerCase()
      )
    case 'folder': {
      const target = value.replace(/^\/+|\/+$/g, '').toLowerCase()
      return folder === target || folder.startsWith(target + '/')
    }
    case 'fileName':
      return (
        getFileNameRegex(value)?.test(fileName.replace(/\.[^.]+$/, '')) ?? false
      )
    case 'dataview':
      return getDataviewPaths?.(value)?.has(path) ?? false
  }
}

export function isInAnySearchCategory(
  path: string,
  categories: SearchCategory[],
  getDataviewPaths?: DataviewPathsLookup
): boolean {
  return categories.some(category =>
    isInSearchCategory(path, category, getDataviewPaths)
  )
}

const QUERY_TYPE = /^(list|table|task|calendar)\b/i
const QUERY_CLAUSE = /^(from|where|sort|limit|flatten|group)\b/i

/**
 * Accepts a full query, query clauses (`FROM "Music" WHERE rating > 3`)
 * or just a source (`#song`, `"Music"`)
 */
export function toDataviewQuery(input: string): string {
  const query = input.trim()
  if (QUERY_TYPE.test(query)) return query
  if (QUERY_CLAUSE.test(query)) return `LIST WITHOUT ID file.path ${query}`
  return `LIST WITHOUT ID file.path FROM ${query}`
}

function toPath(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'path' in value) {
    const { path } = value
    return typeof path === 'string' ? path : undefined
  }
  return undefined
}

/**
 * Note paths of a Dataview query result: the items of a list,
 * or the first column of a table
 */
export function getDataviewResultPaths(result: {
  type: string
  values?: unknown
}): string[] {
  if (
    (result.type !== 'list' && result.type !== 'table') ||
    !Array.isArray(result.values)
  ) {
    return []
  }
  return result.values
    .map(value => toPath(Array.isArray(value) ? value[0] : value))
    .filter((path): path is string => !!path)
}

/**
 * Categories whose key starts with the typed text
 */
export function getMatchingSearchCategories(
  text: string,
  categories: SearchCategory[]
): SearchCategory[] {
  const typed = text.trim().toLowerCase()
  if (!typed) return []
  return categories.filter(
    category =>
      isSearchCategoryActive(category) &&
      category.key.trim().toLowerCase().startsWith(typed)
  )
}
