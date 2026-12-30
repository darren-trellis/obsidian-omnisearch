import { describe, expect, it } from 'vitest'
import MiniSearch, { type Options } from 'minisearch'
import { TimeSlicedMiniSearch } from '../search/time-sliced-minisearch'

type Doc = { path: string; title: string; body: string; mtime: number }

const options: Options<Doc> = {
  idField: 'path',
  fields: ['title', 'body'],
  storeFields: ['mtime'],
}

const docs: Doc[] = [
  { path: 'a.md', title: 'Mortal Kombat', body: 'fighting game', mtime: 1 },
  {
    path: 'b.md',
    title: 'Street Fighter',
    body: 'another fighting game',
    mtime: 2,
  },
  {
    path: 'c.md',
    title: 'Systems Manager',
    body: 'amazon web services',
    mtime: 3,
  },
]

function buildIndex(): MiniSearch<Doc> {
  const index = new MiniSearch(options)
  index.addAll(docs)
  index.discard('b.md')
  index.add({ ...docs[1], body: 'updated fighting game' })
  return index
}

describe('TimeSlicedMiniSearch', () => {
  it('should load an index identical to MiniSearch.loadJS', async () => {
    const serialized = buildIndex().toJSON()
    const reference = MiniSearch.loadJS(serialized, options)
    const loaded = await TimeSlicedMiniSearch.loadTimeSliced(
      serialized,
      options,
      0
    )

    expect(loaded.toJSON()).toEqual(reference.toJSON())
    for (const query of ['fighting', 'mort', 'amazon', 'gme']) {
      const searchOptions = { prefix: true, fuzzy: 0.2 }
      expect(loaded.search(query, searchOptions)).toEqual(
        reference.search(query, searchOptions)
      )
    }
  })

  it('should keep the loaded index updatable', async () => {
    const loaded = await TimeSlicedMiniSearch.loadTimeSliced(
      buildIndex().toJSON(),
      options
    )
    expect(loaded.has('a.md')).toBe(true)
    loaded.discard('a.md')
    loaded.add({ path: 'd.md', title: 'Tekken', body: 'fighting', mtime: 4 })
    expect(
      loaded
        .search('fighting')
        .map(r => String(r.id))
        .sort()
    ).toEqual(['b.md', 'd.md'])
  })
})
