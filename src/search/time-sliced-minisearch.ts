import MiniSearch, { type AsPlainObject, type Options } from 'minisearch'

function toNumericMap<V>(object: Record<string, V>): Map<number, V> {
  const map = new Map<number, V>()
  for (const key of Object.keys(object)) {
    map.set(parseInt(key, 10), object[key])
  }
  return map
}

const nextTask = () => new Promise(resolve => window.setTimeout(resolve, 0))

/**
 * Loads a serialized index the way `MiniSearch.loadJS` does, but yields to
 * the UI every `budgetMs` milliseconds. `MiniSearch.loadJSAsync` awaits a
 * promise for every field of every term, which makes loading a large index
 * several times slower. Relies on MiniSearch 7 internals; the version is
 * pinned in package.json.
 */
export class TimeSlicedMiniSearch<T> extends MiniSearch<T> {
  static async loadTimeSliced<T>(
    js: AsPlainObject,
    options: Options<T>,
    budgetMs = 16
  ): Promise<MiniSearch<T>> {
    if (js.serializationVersion !== 2) {
      return MiniSearch.loadJSAsync(js, options)
    }

    const miniSearch = new TimeSlicedMiniSearch<T>(options)
    miniSearch._documentCount = js.documentCount
    miniSearch._nextId = js.nextId
    miniSearch._fieldIds = js.fieldIds
    miniSearch._avgFieldLength = js.averageFieldLength
    miniSearch._dirtCount = js.dirtCount ?? 0
    miniSearch._documentIds = toNumericMap(js.documentIds)
    miniSearch._fieldLength = toNumericMap(js.fieldLength)
    miniSearch._storedFields = toNumericMap(
      js.storedFields as Record<string, Record<string, unknown>>
    )
    miniSearch._idToShortId = new Map()
    for (const [shortId, id] of miniSearch._documentIds) {
      miniSearch._idToShortId.set(id, shortId)
    }

    let sliceStart = performance.now()
    for (const [term, data] of js.index) {
      const fieldData = new Map<number, Map<number, number>>()
      for (const fieldId of Object.keys(data)) {
        fieldData.set(parseInt(fieldId, 10), toNumericMap(data[fieldId]))
      }
      miniSearch._index.set(term, fieldData)

      if (performance.now() - sliceStart > budgetMs) {
        await nextTask()
        sliceStart = performance.now()
      }
    }
    return miniSearch
  }
}
