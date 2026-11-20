<script lang="ts">
  import { debounce, Platform } from 'obsidian'
  import { toggleInputComposition } from '../globals'
  import { createEventDispatcher, tick } from 'svelte'
  import type OmnisearchPlugin from '../main'
  import { wait } from '../tools/utils'

  export let initialValue = ''
  export let placeholder = ''
  export let plugin: OmnisearchPlugin
  export let badge = ''
  let initialSet = false
  let value = ''
  let elInput: HTMLInputElement
  const dispatch = createEventDispatcher()

  export function setInputValue(v: string): void {
    debouncedOnInput.cancel()
    value = v
  }

  export function getInputValue(): string {
    return value
  }

  function watchInitialValue(v: string): void {
    if (v && !initialSet && !value) {
      initialSet = true
      value = v
      selectInput()
    }
  }

  $: watchInitialValue(initialValue)

  function selectInput(_?: HTMLElement): void {
    tick()
      .then(async () => {
        if (Platform.isMobileApp) await wait(200)
        elInput.focus()
        return tick()
      })
      .then(async () => {
        if (Platform.isMobileApp) await wait(200)
        elInput.select()
      })
  }

  function onInput(): void {
    // If typing a query and not executing it,
    // the next time we open the modal, the search field will be empty
    plugin.searchHistory.addToHistory('')
    dispatch('input', value)
  }

  const debouncedOnInput = debounce(onInput, 300)

  function clearInput(): void {
    debouncedOnInput.cancel()
    value = ''
    onInput()
    dispatch('clear')
    elInput.focus()
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Backspace' && !value && badge) {
      dispatch('backspaceEmpty')
    }
  }
</script>

<div class="omnisearch-input-container">
  <div class="omnisearch-input-field" class:has-badge={!!badge}>
    {#if badge}
      <span class="omnisearch-category-badge">{badge}</span>
    {/if}
    <input
      bind:this={elInput}
      bind:value
      class="prompt-input"
      on:compositionend={_ => toggleInputComposition(false)}
      on:compositionstart={_ => toggleInputComposition(true)}
      on:input={debouncedOnInput}
      on:keydown={onKeydown}
      {placeholder}
      spellcheck="false"
      type="text"
      use:selectInput />
    {#if value || badge}
      <div
        aria-label="Clear search"
        class="search-input-clear-button"
        role="button"
        tabindex="-1"
        on:click={clearInput}
        on:keydown={e => e.key === 'Enter' && clearInput()}>
      </div>
    {/if}
  </div>
  <slot />
</div>
