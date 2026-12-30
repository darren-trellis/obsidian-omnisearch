import type OmnisearchPlugin from '../main'

/**
 * Number of notes linking to each note, from Obsidian's resolved links
 * (source path → target path → number of links). Self-links don't count.
 */
export function countBacklinks(
  resolvedLinks: Record<string, Record<string, number>>
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [source, targets] of Object.entries(resolvedLinks)) {
    for (const target of Object.keys(targets)) {
      if (target !== source) {
        counts.set(target, (counts.get(target) ?? 0) + 1)
      }
    }
  }
  return counts
}

/**
 * Backlink counts are computed once and recomputed after links change
 */
export class BacklinkCounter {
  private counts: Map<string, number> | null = null

  constructor(private plugin: OmnisearchPlugin) {}

  public registerEvents(): void {
    const { app } = this.plugin
    const invalidate = () => {
      this.counts = null
    }
    this.plugin.registerEvent(app.metadataCache.on('resolved', invalidate))
    this.plugin.registerEvent(app.vault.on('delete', invalidate))
    this.plugin.registerEvent(app.vault.on('rename', invalidate))
  }

  public getCount(path: string): number {
    this.counts ??= countBacklinks(this.plugin.app.metadataCache.resolvedLinks)
    return this.counts.get(path) ?? 0
  }
}
