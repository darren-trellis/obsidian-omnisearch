<script lang="ts">
  import { MarkdownView, Notice, Platform, TFile, debounce } from 'obsidian'
  import { onDestroy, onMount, tick } from 'svelte'
  import InputSearch from './InputSearch.svelte'
  import ModalContainer from './ModalContainer.svelte'
  import {
    eventBus,
    indexingStep,
    IndexingStepType,
    isSearchFieldEnabled,
    type ResultNote,
    SPACE_OR_PUNCTUATION,
    Action,
  } from '../globals'
  import { createNote, openNote } from '../tools/notes'
  import {
    getCtrlKeyLabel,
    getAltKeyLabel,
    isFilePDF,
    isModKeyPressed,
    loopIndex,
    pageIndex,
  } from '../tools/utils'
  import {
    OmnisearchInFileModal,
    type OmnisearchVaultModal,
  } from '../components/modals'
  import ResultItemVault from './ResultItemVault.svelte'
  import { clearIconCaches } from '../tools/icon-utils'
  import { Query } from '../search/query'
  import {
    getMatchingSearchCategories,
    type SearchCategory,
  } from '../search/search-categories'
  import { cancelable, CancelablePromise } from 'cancelable-promise'
  import type OmnisearchPlugin from '../main'

  let {
    modal,
    previousQuery,
    plugin,
  }: {
    modal: OmnisearchVaultModal
    previousQuery?: string | undefined
    plugin: OmnisearchPlugin
  } = $props()

  let selectedIndex = $state(0)
  let historySearchIndex = 0
  let searchQuery = $state(previousQuery ?? '')
  let resultNotes: ResultNote[] = $state([])
  let query: Query
  let indexingStepDesc = $state('')
  let searching = $state(true)
  let refInput: InputSearch | undefined
  const openInCurrentPaneKey = '↵'
  const openInNewPaneKey = `${getCtrlKeyLabel()} ↵`
  const createInCurrentPaneKey = 'Shift ↵'
  const createInNewPaneKey = `${getCtrlKeyLabel()} Shift ↵`
  const openInNewLeafKey = `${getCtrlKeyLabel()} ${getAltKeyLabel()} ↵`

  const selectedNote = $derived(resultNotes[selectedIndex])

  let activeCategory: SearchCategory | null = $state.raw(null)
  const matchingCategories = $derived(
    activeCategory
      ? []
      : getMatchingSearchCategories(
          searchQuery,
          plugin.settings.searchCategories
        )
  )
  const categoryNoteCounts = new Map<SearchCategory, number>()

  function getCategoryNoteCount(category: SearchCategory): number {
    let count = categoryNoteCounts.get(category)
    if (count === undefined) {
      count = plugin.searchEngine.getCategoryFiles(category).length
      categoryNoteCounts.set(category, count)
    }
    return count
  }

  function enterCategory(category: SearchCategory): void {
    activeCategory = category
    searchQuery = ''
    refInput?.setInputValue('')
    selectedIndex = 0
  }

  function leaveCategory(): void {
    activeCategory = null
  }

  function onTab(): void {
    const typed = refInput?.getInputValue() ?? searchQuery
    const category = activeCategory
      ? null
      : getMatchingSearchCategories(typed, plugin.settings.searchCategories)[0]
    if (category) {
      enterCategory(category)
    } else {
      switchToInFileModal()
    }
  }

  $effect(() => {
    if (searchQuery || activeCategory) {
      updateResultsDebounced()
    } else {
      searching = false
      resultNotes = []
    }
  })
  $effect(() => {
    switch ($indexingStep) {
      case IndexingStepType.LoadingCache:
        indexingStepDesc = 'Loading cache...'
        break
      case IndexingStepType.ReadingFiles:
        indexingStepDesc = 'Reading files...'
        break
      case IndexingStepType.IndexingFiles:
        indexingStepDesc = 'Indexing files...'
        break
      case IndexingStepType.WritingCache:
        updateResultsDebounced()
        indexingStepDesc = 'Updating cache...'
        break
      default:
        updateResultsDebounced()
        indexingStepDesc = ''
        break
    }
  })

  onMount(async () => {
    clearIconCaches()
    eventBus.enable('vault')
    eventBus.on('vault', Action.Enter, openNoteAndCloseModal)
    eventBus.on('vault', Action.OpenInBackground, openNoteInBackground)
    eventBus.on('vault', Action.CreateNote, createNoteAndCloseModal)
    eventBus.on('vault', Action.OpenInNewPane, openNoteInNewPane)
    eventBus.on('vault', Action.InsertLink, insertLink)
    eventBus.on('vault', Action.Tab, onTab)
    eventBus.on('vault', Action.ArrowUp, () => moveIndex(-1))
    eventBus.on('vault', Action.ArrowDown, () => moveIndex(1))
    eventBus.on('vault', Action.PageUp, () => movePage(-1))
    eventBus.on('vault', Action.PageDown, () => movePage(1))
    eventBus.on('vault', Action.PrevSearchHistory, prevSearchHistory)
    eventBus.on('vault', Action.NextSearchHistory, nextSearchHistory)
    eventBus.on('vault', Action.OpenInNewLeaf, openNoteInNewLeaf)
    await Promise.all([
      plugin.notesIndexer.refreshIndex(),
      plugin.searchCategories.refresh(),
    ])
    await updateResultsDebounced()
  })

  onDestroy(() => {
    eventBus.disable('vault')
  })

  async function prevSearchHistory() {
    // Filter out the empty string, if it's there
    const history = (await plugin.searchHistory.getHistory()).filter(s => s)
    if (++historySearchIndex >= history.length) {
      historySearchIndex = 0
    }
    searchQuery = history[historySearchIndex]
    refInput?.setInputValue(searchQuery ?? '')
  }

  async function nextSearchHistory() {
    const history = (await plugin.searchHistory.getHistory()).filter(s => s)
    if (--historySearchIndex < 0) {
      historySearchIndex = history.length ? history.length - 1 : 0
    }
    searchQuery = history[historySearchIndex]
    refInput?.setInputValue(searchQuery ?? '')
  }

  let cancelableQuery: CancelablePromise<ResultNote[]> | null = null
  async function updateResults() {
    searching = true
    // If search is already in progress, cancel it and start a new one
    if (cancelableQuery) {
      cancelableQuery.cancel()
      cancelableQuery = null
    }
    query = new Query(searchQuery, {
      ignoreDiacritics: plugin.settings.ignoreDiacritics,
      ignoreArabicDiacritics: plugin.settings.ignoreArabicDiacritics,
    })
    const category = activeCategory
    cancelableQuery = cancelable(
      new Promise(resolve => {
        resolve(
          category && !searchQuery.trim()
            ? plugin.searchEngine.getRecentCategoryNotes(category)
            : plugin.searchEngine.getSuggestions(query, {
                category,
                hideCategories: !category,
              })
        )
      })
    )
    resultNotes = await cancelableQuery
    selectedIndex = 0
    await scrollIntoView()
    searching = false
  }

  // Debounce this function to avoid multiple calls caused by Svelte reactivity
  const updateResultsDebounced = debounce(updateResults, 0)

  function onClick(evt?: MouseEvent | KeyboardEvent) {
    if (!selectedNote) return
    if (isModKeyPressed(evt)) {
      openNoteInNewPane()
    } else {
      openNoteAndCloseModal()
    }
  }

  function openNoteInNewPane(): void {
    if (!selectedNote) return
    openSearchResult(selectedNote, true)
    modal.close()
  }

  function openNoteAndCloseModal(): void {
    if (!selectedNote) return
    openSearchResult(selectedNote)
    modal.close()
  }

  function openNoteInBackground(): void {
    if (!selectedNote) return
    openSearchResult(selectedNote, true)
  }

  function openNoteInNewLeaf(): void {
    if (!selectedNote) return
    openSearchResult(selectedNote, true, true)
    modal.close()
  }

  function saveCurrentQuery() {
    if (searchQuery) {
      plugin.searchHistory.addToHistory(searchQuery)
    }
  }

  function openSearchResult(
    note: ResultNote,
    newPane = false,
    newLeaf = false
  ) {
    saveCurrentQuery()
    // A null offset opens the note without moving the cursor to the match
    const offset = plugin.settings.scrollToMatch
      ? (note.matches?.[0]?.offset ?? 0)
      : null
    openNote(plugin, note, offset, newPane, newLeaf)
  }

  async function onClickCreateNote(_e: MouseEvent) {
    await createNoteAndCloseModal()
  }

  async function createNoteAndCloseModal(opt?: {
    newLeaf: boolean
  }): Promise<void> {
    if (searchQuery) {
      try {
        await createNote(plugin.app, searchQuery, opt?.newLeaf)
      } catch (e) {
        new Notice((e as Error).message)
        return
      }
      modal.close()
    }
  }

  function insertLink(): void {
    if (!selectedNote) return
    const file = plugin.app.vault
      .getMarkdownFiles()
      .find(f => f.path === selectedNote.path)
    const active = plugin.app.workspace.getActiveFile()
    const view = plugin.app.workspace.getActiveViewOfType(MarkdownView)
    if (!view?.editor) {
      new Notice('Omnisearch - Error - No active editor', 3000)
      return
    }

    // Generate link
    let link: string
    if (file && active) {
      link = plugin.app.fileManager.generateMarkdownLink(
        file,
        active.path,
        '',
        selectedNote.displayTitle
      )
    } else {
      const maybeDisplayTitle =
        selectedNote.displayTitle === '' ? '' : `|${selectedNote.displayTitle}`
      // Keep the extension's case (getExtension() lowercases it),
      // so that the link matches the file name
      const extension = selectedNote.path.split('.').pop()
      link = `[[${selectedNote.basename}.${extension}${maybeDisplayTitle}]]`
    }

    // Inject link
    const cursor = view.editor.getCursor()
    view.editor.replaceRange(link, cursor, cursor)
    cursor.ch += link.length
    view.editor.setCursor(cursor)

    modal.close()
  }

  function switchToInFileModal(): void {
    // Do nothing if the selectedNote is a PDF,
    // or if there is 0 match (e.g indexing in progress)
    if (
      selectedNote &&
      (isFilePDF(selectedNote?.path) ||
        (!selectedNote?.matches.length &&
          isSearchFieldEnabled(plugin.settings, 'content')))
    ) {
      return
    }

    saveCurrentQuery()
    modal.close()

    if (selectedNote) {
      // Open in-file modal for selected search result
      const file = plugin.app.vault.getAbstractFileByPath(selectedNote.path)
      if (file && file instanceof TFile) {
        new OmnisearchInFileModal(plugin, file, searchQuery).open()
      }
    } else {
      // Open in-file modal for active file
      const view = plugin.app.workspace.getActiveViewOfType(MarkdownView)
      if (view?.file) {
        new OmnisearchInFileModal(plugin, view.file, searchQuery).open()
      }
    }
  }

  function moveIndex(dir: 1 | -1): void {
    selectedIndex = loopIndex(selectedIndex + dir, resultNotes.length)
    scrollIntoView()
  }

  function movePage(dir: 1 | -1): void {
    selectedIndex = pageIndex(
      selectedIndex,
      dir * plugin.settings.resultsPageSize,
      resultNotes.length
    )
    scrollIntoView()
  }

  async function scrollIntoView(): Promise<void> {
    await tick()
    const elem = modal.modalEl.querySelector(
      `[data-result-index="${selectedIndex}"]`
    )
    elem?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
  }
</script>

<InputSearch
  bind:this={refInput}
  {plugin}
  initialValue={searchQuery}
  on:input={e => (searchQuery = e.detail)}
  on:backspaceEmpty={leaveCategory}
  on:clear={leaveCategory}
  badge={activeCategory?.key ?? ''}
  placeholder={plugin.settings.vaultSearchPlaceholder}>
  {#if plugin.settings.showCreateButton || Platform.isMobile}
    <div class="omnisearch-input-container__buttons">
      {#if plugin.settings.showCreateButton}
        <button onclick={onClickCreateNote}>Create note</button>
      {/if}
      {#if Platform.isMobile}
        <button onclick={switchToInFileModal}>In-File search</button>
      {/if}
    </div>
  {/if}
</InputSearch>

{#if indexingStepDesc}
  <div style="text-align: center; color: var(--text-accent); margin-top: 10px">
    ⏳ Work in progress: {indexingStepDesc}
  </div>
{/if}

{#if resultNotes.length || searchQuery || activeCategory}
  <ModalContainer>
    {#each matchingCategories as category, i}
      <div
        class="suggestion-item mod-complex omnisearch-category"
        role="button"
        tabindex="-1"
        onclick={() => enterCategory(category)}
        onkeydown={e => e.key === 'Enter' && enterCategory(category)}>
        <div class="suggestion-content">
          <div class="suggestion-title">{category.key}</div>
          <div class="suggestion-note">
            Search in {getCategoryNoteCount(category)} notes
          </div>
        </div>
        {#if i === 0 && !Platform.isMobile}
          <div class="suggestion-aux">
            <kbd class="suggestion-hotkey">Tab</kbd>
          </div>
        {/if}
      </div>
    {/each}
    {#each resultNotes as result, i}
      <div data-result-index={i}>
        <ResultItemVault
          {plugin}
          selected={i === selectedIndex}
          note={result}
          on:mousemove={_ => (selectedIndex = i)}
          on:click={onClick}
          on:longpress={() => {
            selectedIndex = i
            openNoteInNewPane()
          }}
          on:auxclick={evt => {
            if (evt.button == 1) openNoteInNewPane()
          }} />
      </div>
    {/each}
    <div style="text-align: center;">
      {#if !resultNotes.length && searchQuery && !searching}
        We found 0 results for your search here.
        {#if plugin.settings.simpleSearch && searchQuery
            .split(SPACE_OR_PUNCTUATION)
            .some(w => w.length < 3)}
          <br />
          <span style="color: var(--text-accent); font-size: small">
            You have enabled "Simpler Search" in the settings, try to type more
            characters.
          </span>
        {/if}
      {:else if searching}
        Searching...
      {/if}
    </div>
  </ModalContainer>
{/if}

{#if plugin.settings.showKeyboardShortcuts}
  <div class="prompt-instructions">
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">↑↓</span><span>to navigate</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{getAltKeyLabel()} ↑↓</span>
      <span>to cycle history</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{openInCurrentPaneKey}</span>
      <span>to open</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">Tab</span>
      <span>to switch to In-File Search</span>
    </div>

    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{openInNewPaneKey}</span>
      <span>to open in a new pane</span>
    </div>

    {#if Platform.isMobile}
      <div class="prompt-instruction">
        <span class="prompt-instruction-command">hold</span>
        <span>to open in a new pane</span>
      </div>
    {/if}

    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{openInNewLeafKey}</span>
      <span>to open in a new split</span>
    </div>

    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{getCtrlKeyLabel()} o</span>
      <span>to open in the background</span>
    </div>

    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{createInCurrentPaneKey}</span>
      <span>to create</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{createInNewPaneKey}</span>
      <span>to create in a new pane</span>
    </div>

    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{getAltKeyLabel()} ↵</span>
      <span>to insert a link</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">{getCtrlKeyLabel()} g</span>
      <span>to toggle excerpts</span>
    </div>
    <div class="prompt-instruction">
      <span class="prompt-instruction-command">Esc</span><span>to close</span>
    </div>
  </div>
{/if}
