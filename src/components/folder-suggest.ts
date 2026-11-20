import { AbstractInputSuggest, type App, setIcon } from 'obsidian'

export type FolderSuggestion = {
  /** Text put in the input when chosen */
  value: string
  /** Where the folder is, shown under its name */
  location: string
}

export class FolderSuggest extends AbstractInputSuggest<FolderSuggestion> {
  constructor(
    app: App,
    inputEl: HTMLInputElement,
    private getFolders: () => FolderSuggestion[]
  ) {
    super(app, inputEl)
  }

  protected getSuggestions(query: string): FolderSuggestion[] {
    const typed = query.trim().toLowerCase()
    return this.getFolders()
      .filter(folder => folder.value.toLowerCase().includes(typed))
      .slice(0, 100)
  }

  renderSuggestion(folder: FolderSuggestion, el: HTMLElement): void {
    el.addClass('mod-complex')
    const content = el.createDiv('suggestion-content')
    content.createDiv({ cls: 'suggestion-title', text: folder.value })
    if (folder.location) {
      content.createDiv({ cls: 'suggestion-note', text: folder.location })
    }
    const flair = el
      .createDiv('suggestion-aux')
      .createSpan({ cls: 'suggestion-flair', attr: { 'aria-label': 'Folder' } })
    setIcon(flair, 'folder')
  }
}
