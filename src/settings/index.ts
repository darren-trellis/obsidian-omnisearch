// noinspection CssUnresolvedCustomProperty
import { App, Plugin, PluginSettingTab, Setting } from 'obsidian'
import { writable } from 'svelte/store'
import { K_DISABLE_OMNISEARCH, RecencyCutoff } from '../globals'
import type OmnisearchPlugin from '../main'
import { enableVerboseLogging } from '../tools/utils'
import { injectSettingsBehavior } from './settings-behavior'
import { injectSettingsCategories } from './settings-categories'
import { injectSettingsDanger } from './settings-danger'
import { injectSettingsHttp } from './settings-http'
import { injectSettingsIndexing } from './settings-indexing'
import { injectSettingsUserInterface } from './settings-ui'
import { injectSettingsWeighting } from './settings-weighting'
import { type OmnisearchSettings, saveSettings } from './utils'

/**
 * A store to reactively toggle the `showExcerpt` setting on the fly
 */
export const showExcerpt = writable(false)

export class SettingsTab extends PluginSettingTab {
  plugin: OmnisearchPlugin

  constructor(plugin: OmnisearchPlugin) {
    super(plugin.app, plugin)
    this.plugin = plugin

    showExcerpt.subscribe(v => {
      settings.showExcerpt = v
      void saveSettings(this.plugin)
    })
  }

  display(): void {
    const { containerEl } = this

    containerEl.empty()

    if (this.app.loadLocalStorage(K_DISABLE_OMNISEARCH) == '1') {
      containerEl.createSpan().createEl('strong', {
        text: 'Omnisearch is disabled ⚠️',
        cls: 'omnisearch-settings-disabled',
      })
    }

    /*
     * Sponsor links - Thank you!
     */

    // Github
    const divSponsor = containerEl.createDiv()
    divSponsor.createEl('iframe', {
      cls: 'omnisearch-settings-sponsor',
      attr: {
        sandbox: 'allow-top-navigation-by-user-activation',
        src: 'https://github.com/sponsors/scambier/button',
        title: 'Sponsor scambier',
        height: '35',
        width: '116',
      },
    })

    // Ko-fi
    divSponsor
      .createEl('a', {
        href: 'https://ko-fi.com/B0B6LQ2C',
        attr: { target: '_blank' },
      })
      .createEl('img', {
        cls: 'omnisearch-settings-kofi',
        attr: {
          height: '36',
          src: 'https://cdn.ko-fi.com/cdn/kofi2.png?v=3',
          alt: 'Buy Me a Coffee at ko-fi.com',
        },
      })

    injectSettingsIndexing(this.plugin, settings, containerEl)
    containerEl.createEl('hr')
    injectSettingsBehavior(this.plugin, settings, containerEl)
    containerEl.createEl('hr')
    injectSettingsCategories(this.plugin, settings, containerEl, () => {
      this.display()
    })
    containerEl.createEl('hr')
    injectSettingsUserInterface(this.plugin, settings, containerEl)
    containerEl.createEl('hr')
    injectSettingsWeighting(this.plugin, settings, containerEl, () => {
      this.display()
    })
    containerEl.createEl('hr')
    injectSettingsHttp(this.plugin, settings, containerEl)
    containerEl.createEl('hr')
    injectSettingsDanger(this.plugin, settings, containerEl)
    containerEl.createEl('hr')

    //#region Debugging

    new Setting(containerEl).setName('Debugging').setHeading()

    new Setting(containerEl)
      .setName('Enable verbose logging')
      .setDesc(
        'Adds a lot of logs for debugging purposes. You also need to enable "Verbose" logging in the console to see these logs.'
      )
      .addToggle(toggle =>
        toggle.setValue(settings.verboseLogging).onChange(async v => {
          settings.verboseLogging = v
          enableVerboseLogging(v)
          await saveSettings(this.plugin)
        })
      )

    //#endregion Debugging

    //#region Danger Zone

    //#endregion Danger Zone
  }
}

export function getDefaultSettings(app: App): OmnisearchSettings {
  return {
    useCache: true,
    hideExcluded: false,
    recencyBoost: RecencyCutoff.Disabled,
    downrankedFoldersFilters: [] as string[],
    ignoreDiacritics: true,
    ignoreArabicDiacritics: false,
    indexedFileTypes: [] as string[],
    indexFilesWithoutExtension: false,
    displayTitle: '',
    PDFIndexing: false,
    officeIndexing: false,
    imagesIndexing: false,
    aiImageIndexing: false,
    unsupportedFilesIndexing: 'default',
    splitCamelCase: false,
    vimLikeNavigationShortcut: app.vault.getConfig('vimMode') as boolean,
    resultsPageSize: 10,
    resultsSort: 'backlinks',

    ribbonIcon: true,
    vaultSearchPlaceholder: 'Omnisearch - Vault',
    inFileSearchPlaceholder: 'Omnisearch - File',
    showKeyboardShortcuts: true,
    showFileExtension: true,
    showBacklinkCount: false,
    replaceLinkSuggestions: false,
    showExcerpt: true,
    maxEmbeds: 5,
    renderLineReturnInExcerpts: true,
    excerptSkipFrontmatter: true,
    showCreateButton: false,
    highlight: true,
    showPreviousQueryResults: true,
    scrollToMatch: true,
    simpleSearch: false,
    tokenizeUrls: false,
    fuzziness: '1',

    weightBasename: 10,
    weightDirectory: 7,
    weightH1: 6,
    weightH2: 5,
    weightH3: 4,
    weightUnmarkedTags: 2,
    weightCustomProperties: [] as { name: string; weight: number }[],
    disabledSearchFields: [],
    searchCategories: [],

    httpApiEnabled: false,
    httpApiPort: '51361',
    httpApiNotice: true,

    welcomeMessage: '',
    verboseLogging: false,

    DANGER_httpHost: null,
    DANGER_forceSaveCache: false,
  }
}

export let settings: OmnisearchSettings

// /**
//  * @deprecated
//  */
// export function getSettings(): OmnisearchSettings {
//   if (!settings) {
//     settings = Object.assign({}, getDefaultSettings()) as OmnisearchSettings
//   }
//   return settings
// }

export async function loadSettings(
  plugin: Plugin
): Promise<OmnisearchSettings> {
  settings = Object.assign(
    {},
    getDefaultSettings(plugin.app),
    (await plugin.loadData()) as Partial<OmnisearchSettings> | null
  )
  showExcerpt.set(settings.showExcerpt)
  enableVerboseLogging(settings.verboseLogging)
  return settings
}
