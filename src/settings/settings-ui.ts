import { Setting } from 'obsidian'
import { getDefaultSettings, showExcerpt } from '.'
import type OmnisearchPlugin from '../main'
import type { OmnisearchSettings } from './utils'
import { htmlDescription, saveSettings } from './utils'

export function injectSettingsUserInterface(
  plugin: OmnisearchPlugin,
  settings: OmnisearchSettings,
  containerEl: HTMLElement
) {
  new Setting(containerEl).setName('User interface').setHeading()

  // Show Ribbon Icon
  new Setting(containerEl)
    .setName('Show ribbon button')
    .setDesc('Add a button on the sidebar to open the vault search modal.')
    .addToggle(toggle =>
      toggle.setValue(settings.ribbonIcon).onChange(async v => {
        settings.ribbonIcon = v
        await saveSettings(plugin)
        if (v) {
          plugin.addRibbonButton()
        } else {
          plugin.removeRibbonButton()
        }
      })
    )

  const defaultSettings = getDefaultSettings(plugin.app)

  new Setting(containerEl)
    .setName('Vault search placeholder')
    .setDesc('Text shown in the vault search box before you type.')
    .addText(text =>
      text
        .setPlaceholder(defaultSettings.vaultSearchPlaceholder)
        .setValue(settings.vaultSearchPlaceholder)
        .onChange(async v => {
          settings.vaultSearchPlaceholder = v
          await saveSettings(plugin)
        })
    )

  new Setting(containerEl)
    .setName('In-file search placeholder')
    .setDesc('Text shown in the in-file search box before you type.')
    .addText(text =>
      text
        .setPlaceholder(defaultSettings.inFileSearchPlaceholder)
        .setValue(settings.inFileSearchPlaceholder)
        .onChange(async v => {
          settings.inFileSearchPlaceholder = v
          await saveSettings(plugin)
        })
    )

  new Setting(containerEl)
    .setName('Show keyboard shortcuts')
    .setDesc(
      'Shows the list of keyboard shortcuts at the bottom of the search modals.'
    )
    .addToggle(toggle =>
      toggle.setValue(settings.showKeyboardShortcuts).onChange(async v => {
        settings.showKeyboardShortcuts = v
        await saveSettings(plugin)
      })
    )

  new Setting(containerEl)
    .setName('Show file extensions')
    .setDesc('Shows the file extension next to the title in search results.')
    .addToggle(toggle =>
      toggle.setValue(settings.showFileExtension).onChange(async v => {
        settings.showFileExtension = v
        await saveSettings(plugin)
      })
    )

  new Setting(containerEl)
    .setName('Show backlink count')
    .setDesc(
      'Shows how many notes link to each search result, next to its icon.'
    )
    .addToggle(toggle =>
      toggle.setValue(settings.showBacklinkCount).onChange(async v => {
        settings.showBacklinkCount = v
        await saveSettings(plugin)
      })
    )

  // Show context excerpt
  new Setting(containerEl)
    .setName('Show excerpts')
    .setDesc(
      'Shows the contextual part of the note that matches the search. Disable this to only show filenames in results.'
    )
    .addToggle(toggle =>
      toggle.setValue(settings.showExcerpt).onChange(async v => {
        showExcerpt.set(v)
      })
    )

  // Skip frontmatter in excerpts
  new Setting(containerEl)
    .setName('Prefer body matches in excerpts')
    .setDesc(
      'When a note matches both in its properties (frontmatter) and in its body, center the excerpt on the first body match. Notes that only match in their properties still show the properties. Disable to always use the first match in the file.'
    )
    .addToggle(toggle =>
      toggle.setValue(settings.excerptSkipFrontmatter).onChange(async v => {
        settings.excerptSkipFrontmatter = v
        await saveSettings(plugin)
      })
    )

  // Show embeds
  new Setting(containerEl)
    .setName('Show embed references')
    .setDesc(
      htmlDescription(`Some results are <a href="https://help.obsidian.md/Linking+notes+and+files/Embed+files">embedded</a> in other notes.<br>
            This setting controls the maximum number of embeds to show in the search results. Set to 0 to disable.<br>
            Also works with Text Extractor for embedded images and documents.`)
    )
    .addSlider(cb => {
      cb.setLimits(0, 10, 1)
        .setValue(settings.maxEmbeds)
        .setDynamicTooltip()
        .onChange(async v => {
          settings.maxEmbeds = v
          await saveSettings(plugin)
        })
    })

  // Keep line returns in excerpts
  new Setting(containerEl)
    .setName('Render line return in excerpts')
    .setDesc('Activate this option to render line returns in result excerpts.')
    .addToggle(toggle =>
      toggle.setValue(settings.renderLineReturnInExcerpts).onChange(async v => {
        settings.renderLineReturnInExcerpts = v
        await saveSettings(plugin)
      })
    )

  // Show "Create note" button
  new Setting(containerEl)
    .setName('Show the create note button')
    .setDesc(
      htmlDescription(`Shows a button next to the search input, to create a note.
          Acts the same as the <code>shift ↵</code> shortcut, can be useful for mobile device users.`)
    )
    .addToggle(toggle =>
      toggle.setValue(settings.showCreateButton).onChange(async v => {
        settings.showCreateButton = v
        await saveSettings(plugin)
      })
    )

  // Highlight results
  new Setting(containerEl)
    .setName('Highlight matching words in results')
    .setDesc(
      'Underlines matching words in results. When disabled, matching words are only shown in bold. See README for more customization options.'
    )
    .addToggle(toggle =>
      toggle.setValue(settings.highlight).onChange(async v => {
        settings.highlight = v
        await saveSettings(plugin)
      })
    )
}
