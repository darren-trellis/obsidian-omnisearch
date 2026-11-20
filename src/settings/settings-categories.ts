import { Notice, Setting, type TextComponent } from 'obsidian'
import {
  FolderSuggest,
  type FolderSuggestion,
} from '../components/folder-suggest'
import type OmnisearchPlugin from '../main'
import type {
  SearchCategory,
  SearchCategoryRule,
} from '../search/search-categories'
import type { OmnisearchSettings } from './utils'
import { saveSettings } from './utils'

const ruleLabels: Record<SearchCategoryRule, string> = {
  parentFolder: 'Parent folder is',
  folder: 'Inside folder',
  fileName: 'File name matches',
  dataview: 'Dataview query',
}

const rulePlaceholders: Record<SearchCategoryRule, string> = {
  parentFolder: 'Folder name, e.g. Song',
  folder: 'Folder path, e.g. Media/Music',
  fileName: 'Regular expression, e.g. ^\\d{4}-\\d{2}-\\d{2}$',
  dataview: 'e.g. #song, or FROM "Music" WHERE rating > 3',
}

function getFolderSuggestions(
  plugin: OmnisearchPlugin,
  rule: SearchCategoryRule
): FolderSuggestion[] {
  const folders = plugin.app.vault.getAllFolders(false)
  const byName = (a: FolderSuggestion, b: FolderSuggestion) =>
    a.value.localeCompare(b.value)

  if (rule !== 'parentFolder') {
    return folders
      .map(folder => ({ value: folder.path, location: '' }))
      .sort(byName)
  }

  const pathsByName = new Map<string, string[]>()
  for (const folder of folders) {
    pathsByName.set(folder.name, [
      ...(pathsByName.get(folder.name) ?? []),
      folder.path,
    ])
  }
  return [...pathsByName]
    .map(([name, paths]) => ({
      value: name,
      location:
        paths.length > 1
          ? `${paths[0]} and ${paths.length - 1} more`
          : paths[0],
    }))
    .sort(byName)
}

export function injectSettingsCategories(
  plugin: OmnisearchPlugin,
  settings: OmnisearchSettings,
  containerEl: HTMLElement,
  refreshDisplay: () => void
) {
  const save = async () => {
    plugin.searchCategories.invalidate()
    await saveSettings(plugin)
  }

  new Setting(containerEl)
    .setName('Search categories')
    .setDesc(
      'Notes in a category are hidden from vault search. Type the start of a category key and press Tab, or click the category, to search only inside it. Backspace in an empty search box leaves the category. Dataview queries need the Dataview plugin.'
    )
    .setHeading()

  settings.searchCategories.forEach((category, i) => {
    const setting = new Setting(containerEl)
      .setClass('omnisearch-category-setting')
      .addText(text =>
        text
          .setPlaceholder('Key')
          .setValue(category.key)
          .onChange(async v => {
            category.key = v
            await save()
          })
      )
      .addDropdown(dropdown =>
        dropdown
          .addOptions(ruleLabels)
          .setValue(category.rule)
          .onChange(async v => {
            category.rule = v as SearchCategoryRule
            await save()
            refreshDisplay()
          })
      )

    if (category.rule === 'dataview') {
      setting
        .addTextArea(text => {
          text.inputEl.rows = 2
          text.inputEl.addClass('omnisearch-category-query')
          text
            .setPlaceholder(rulePlaceholders.dataview)
            .setValue(category.value)
            .onChange(async v => {
              category.value = v
              await save()
            })
        })
        .addExtraButton(button =>
          button
            .setIcon('play')
            .setTooltip('Test query')
            .onClick(() => void testDataviewQuery(plugin, category))
        )
    } else {
      setting.addText(text => {
        text
          .setPlaceholder(rulePlaceholders[category.rule])
          .setValue(category.value)
          .onChange(async v => {
            category.value = v
            await save()
          })
        if (category.rule !== 'fileName') {
          addFolderSuggest(plugin, text, category, save)
        }
      })
    }

    setting.addExtraButton(button =>
      button
        .setIcon('trash')
        .setTooltip('Remove category')
        .onClick(async () => {
          settings.searchCategories.splice(i, 1)
          await save()
          refreshDisplay()
        })
    )
  })

  new Setting(containerEl).addButton(button =>
    button.setButtonText('Add category').onClick(async () => {
      settings.searchCategories.push({
        key: '',
        rule: 'parentFolder',
        value: '',
      })
      await save()
      refreshDisplay()
    })
  )
}

function addFolderSuggest(
  plugin: OmnisearchPlugin,
  text: TextComponent,
  category: SearchCategory,
  save: () => Promise<void>
): void {
  const suggest = new FolderSuggest(plugin.app, text.inputEl, () =>
    getFolderSuggestions(plugin, category.rule)
  )
  suggest.onSelect(async folder => {
    suggest.setValue(folder.value)
    suggest.close()
    category.value = folder.value
    await save()
  })
}

async function testDataviewQuery(
  plugin: OmnisearchPlugin,
  category: SearchCategory
): Promise<void> {
  try {
    const paths = await plugin.searchCategories.queryDataview(category.value)
    new Notice(`Omnisearch - the query matches ${paths.size} notes.`)
  } catch (e) {
    new Notice(
      `Omnisearch - the query failed: ${e instanceof Error ? e.message : String(e)}`
    )
  }
}
