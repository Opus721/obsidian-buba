//                                                                                                        
//                                                                                              
//                                                                                                                                                       
//                                                                                                       
//                                                                                                    
//                                                                                                            
//                                                                                          
//                                                                                                          
//                                                
import {
  Notice,
  Platform,
  PluginSettingTab,
  Setting,
  type App,
  type Plugin,
  type SettingDefinitionItem,
} from 'obsidian';
import { basesDefaultsPatch, basesSettingGroup } from '../../core/bases/settings.ts';
import { t } from '../../core/i18n/dict/settings.ts';
import type { DateFormat, TimeFormat } from '../../core/inspector/date.ts';
import {
  coverInFront,
  DEFAULT_SETTINGS,
  lookDefaults,
  normalizeSettings,
  TREE_LINES_OPACITY,
  type BubaSettings,
  type FileTile,
  type FolderCover,
  type FolderPlate,
  type FolderSelect,
  type FolderTile,
  type PersonMarkStyle,
  type TreeLines,
} from '../../core/settings/settings.ts';
import { coreSetting, enableCoreSetting, setCoreSetting } from '../../platform/core-settings.ts';
import type { CoreFlag } from '../../platform/setup.ts';
import {
  onSettingItemsChange,
  saveSettings,
  settingItems,
  settingsChanged,
  settingsOf,
} from '../../platform/settings.ts';
import { segmented } from '../../platform/ui/segmented.ts';
import { applyTreeLook } from '../../platform/tree-look.ts';
import { confirmReset, type ResetScope } from './reset-confirm.ts';
import { openSetupWindow } from './setup-window.ts';
import './settings.css';

/** The "Grid keys" row: the name serves search, the description is a fragment with a list (`gridKeysDesc`). */
const gridKeys = () => ({ name: t('gridKeys') });
/** Grid keys, one line per list item. */
export const gridKeyLines = (): string[] => [
  t('gridKeyTag'),
  t('gridKeyRating'),
  t('gridKeySpace'),
  t('gridKeySelectAll'),
  t('gridKeyUndo'),
];
/**
 * "Grid keys" description: a line and a list (`desc: string | DocumentFragment`; Obsidian's search reads
 * `textContent`). Each call returns a new fragment.
 */
export const gridKeysDesc = (): DocumentFragment =>
  createFragment((f) => {
    f.appendText(t('gridKeysIntro'));
    const list = f.createEl('ul');
    for (const line of gridKeyLines()) list.createEl('li', { text: line });
  });

/**
 * "Clicks in the file panel": how references and generations in the file panel open, a line and a list like
 * "Grid keys". No control: the grid keys toggle does not turn clicks off. Hidden on phones, which have no
 * modifier keys; the long-press menu works there.
 */
export const panelClicksDesc = (): DocumentFragment =>
  createFragment((f) => {
    f.appendText(t('panelClicksIntro'));
    const list = f.createEl('ul');
    for (const key of ['panelClickOpen', 'panelClickTab', 'panelClickFolder', 'panelClickMenu'] as const)
      list.createEl('li', { text: t(key) });
  });

/** Row name and description come from the dictionary at page draw time. */
type Row = { name: string; desc: string };
const row = (name: Parameters<typeof t>[0], desc: Parameters<typeof t>[0]) => (): Row => ({
  name: t(name),
  desc: t(desc),
});

/**
 * "Reveal open folder in the tree" row. Obsidian's file explorer has a header button for this ("Auto-reveal
 * current file"), Notebook Navigator a plugin setting. It is behavior, not appearance, so it sits on top,
 * outside "Appearance".
 */
const AUTO_REVEAL = row('autoReveal', 'autoRevealDesc');

// Group headings are the `group…` keys, without the word "settings", per Obsidian's heading guideline.
// "Language and region" is how Buba writes dates and times: a choice of its own, not Obsidian's language.

/**
 * A subheading inside "Appearance": Obsidian's heading row, smaller and grey (settings.css), left out of
 * search, where the rows show without it.
 */
const subheading = (name: string) => ({
  name,
  searchable: false,
  render: (setting: Setting) => {
    setting.setHeading();
    setting.settingEl.addClass('buba-setting-subheading');
  },
});

/** "Folder and tag trees" rows: shared by both trees and by all devices. */
const TREE_LINES_ROW = row('treeLines', 'treeLinesDesc');
const treeLinesOptions = (): Record<TreeLines, string> => ({
  off: t('treeLinesOff'),
  grey: t('treeLinesGrey'),
  color: t('treeLinesColor'),
});
const TREE_OPACITY_ROW = row('treeOpacity', 'treeOpacityDesc');
const TREE_ARROWS_ROW = row('treeArrows', 'treeArrowsDesc');
const TREE_ARROW_ROW = row('treeArrow', 'treeArrowDesc');
const FOLDER_NAME_ROW = row('folderName', 'folderNameDesc');
const TAG_NAME_ROW = row('tagName', 'tagNameDesc');
/* 
                                                                                                                     
                 
 */
const rowNoHover =
  (name: Parameters<typeof t>[0], desc: Parameters<typeof t>[0], phone: Parameters<typeof t>[0]) =>
  (): Row => ({
    name: t(name),
    desc: t(Platform.isPhone ? phone : desc),
  });
/** Long names on one line with "…"; off means they wrap. */
const NAME_ONE_LINE_ROW = rowNoHover('nameOneLine', 'nameOneLineDesc', 'nameOneLineDescPhone');
/** The parent's path after a pinned folder's name. */
const PIN_PATH_ROW = row('pinPath', 'pinPathDesc');
/** Folder tile in the grid: one picture as the cover, a few files inside, or none. */
const FOLDER_TILE_ROW = rowNoHover('folderTile', 'folderTileDesc', 'folderTileDescPhone');
const folderTileOptions = (): Record<FolderTile, string> => ({
  one: t('folderTileOne'),
  peek: t('folderTilePeek'),
  solid: t('folderTileSolid'),
});
/** Folder cover in the grid: behind under glass, or in front. */
const FOLDER_COVER_ROW = row('folderCover', 'folderCoverDesc');
const folderCoverOptions = (): Record<FolderCover, string> => ({
  back: t('folderCoverBack'),
  front: t('folderCoverFront'),
});
/** Back plate behind a cover in front: grey or the cover's color. */
const FOLDER_PLATE_ROW = row('folderPlate', 'folderPlateDesc');
const folderPlateOptions = (): Record<FolderPlate, string> => ({
  grey: t('folderPlateGrey'),
  cover: t('folderPlateCover'),
});
/** Folder tile without its own cover: its newest picture, or empty in its color. */
const FOLDER_AUTO_COVER_ROW = row('folderAutoCover', 'folderAutoCoverDesc');
/** Selected folder tile: a line around the front, a tinted area or a framed area. */
const FOLDER_SELECT_ROW = row('folderSelect', 'folderSelectDesc');
const folderSelectOptions = (): Record<FolderSelect, string> => ({
  front: t('folderSelectFront'),
  fill: t('folderSelectFill'),
  frame: t('folderSelectFrame'),
});

/** File without a picture in the grid: silhouette, square plate or small silhouette. */
const FILE_TILE_ROW = row('fileTile', 'fileTileDesc');
const fileTileOptions = (): Record<FileTile, string> => ({
  shape: t('fileTileShape'),
  plate: t('fileTilePlate'),
  small: t('fileTileSmall'),
});
/** "Buba" label in menus: the word "Buba" to the right of our menu items; off means no label. */
const MENU_OWN_ROW = row('menuOwn', 'menuOwnDesc');

/** "Language and region" rows: all Buba dates, in the file panel and comments. */
const DATE_FORMAT_ROW = row('dateFormat', 'dateFormatDesc');
const dateFormatOptions = (): Record<DateFormat, string> => ({ dmy: t('dateDmy'), mdy: t('dateMdy') });
/** Time samples are substituted, so translation and the pseudo-locale leave them alone. */
const TIME_FORMAT_ROW = (): Row => ({
  name: t('timeFormat'),
  desc: t('timeFormatDesc', { h24: '23:31', h12: '11:31 PM' }),
});
const timeFormatOptions = (): Record<TimeFormat, string> => ({ '24h': t('time24'), '12h': t('time12') });

/** Opacity slider label `40 %`, with a no-break space between number and "%" so it does not wrap. */
export const opacityText = (value: number): string => `${value}\u00a0%`;

/**
 * Sync reminder: Buba cannot see Sync settings, since each device has its own and there is no public access
 * to them. The path to them and the warnings are in the "What Obsidian needs" window (setup-window.ts),
 * opened by "Check" below.
 */
const SYNC_ROW = row('syncOther', 'syncOtherDesc');

/**
 * Obsidian settings in Obsidian's own wording. Descriptions read "without it …": on a phone the state ("On. "
 * / "Off. ", `#coreRow`) is put in front, and the sentence works with both.
 */
const CORE_ROWS: readonly { key: CoreFlag; text: () => Row }[] = [
  { key: 'alwaysUpdateLinks', text: row('alwaysUpdateLinks', 'alwaysUpdateLinksDesc') },
  { key: 'showUnsupportedFiles', text: row('showAllTypes', 'showAllTypesDesc') },
];

/**
 * Obsidian's "Confirm file deletion" (`promptDelete`), on unless turned off: Obsidian asks when the key is
 * not in `app.json`, and its own dialog turns it off with "Don't ask again".
 */
const DELETE_PROMPT_ROW = row('promptDelete', 'promptDeleteDesc');
const promptDeleteOn = (app: App): boolean => coreSetting(app, 'promptDelete') !== false;
const SETUP_CHECK_ROW = row('setupCheck', 'setupCheckDesc');
/* 
                                                                                                          
                                                                                                              
                                                                                      
 */
const RESET_ROW = row('resetAll', 'resetAllDesc');
/*                                                                                                                     */
const RESET_LOOK_ROW = row('resetLook', 'resetLookDesc');

export class BubaSettingTab extends PluginSettingTab {
  readonly #plugin: Plugin;

  constructor(app: App, plugin: Plugin) {
    super(app, plugin);
    this.#plugin = plugin;
    this.icon = 'bird';
    // Our own tab class, for the dropdown width (settings.css): Obsidian's own dropdowns are unchanged.
    this.containerEl.addClass('buba-settings');
    // Rows another module adds after the tab was made (the bases' «People»): Obsidian stores the definitions once.
    // A test double of the plugin has no `register`: the listener then simply is not kept.
    const off = onSettingItemsChange(plugin, () => this.update());
    if (typeof plugin.register === 'function') plugin.register(off);
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        ...gridKeys(),
        desc: gridKeysDesc(),
        control: { type: 'toggle', key: 'gridKeys', defaultValue: true },
        //                                                                                                           
        visible: () => !Platform.isPhone,
      },
      { name: t('panelClicks'), desc: panelClicksDesc(), visible: () => !Platform.isMobile },
      {
        ...AUTO_REVEAL(),
        control: { type: 'toggle', key: 'autoRevealFolder', defaultValue: DEFAULT_SETTINGS.autoRevealFolder },
      },
      {
        type: 'group',
        heading: t('groupLook'),
        items: [
          subheading(t('groupTree')),
          {
            ...TREE_LINES_ROW(),
            control: {
              type: 'dropdown',
              key: 'treeLines',
              options: treeLinesOptions(),
              defaultValue: DEFAULT_SETTINGS.treeLines,
            },
          },
          {
            ...TREE_OPACITY_ROW(),
            // Obsidian calls `refreshDomState()` after `setControlValue` itself, so the predicate is re-read.
            visible: () => this.#look().treeLines === 'color',
            control: {
              type: 'slider',
              key: 'treeLinesOpacity',
              ...TREE_LINES_OPACITY,
              defaultValue: DEFAULT_SETTINGS.treeLinesOpacity,
              displayFormat: opacityText,
            },
          },
          {
            ...TREE_ARROWS_ROW(),
            control: { type: 'toggle', key: 'treeArrows', defaultValue: DEFAULT_SETTINGS.treeArrows },
          },
          {
            ...TREE_ARROW_ROW(),
            visible: () => this.#look().treeArrows,
            control: { type: 'toggle', key: 'treeArrowColor', defaultValue: DEFAULT_SETTINGS.treeArrowColor },
          },
          {
            ...FOLDER_NAME_ROW(),
            control: {
              type: 'toggle',
              key: 'treeFolderNameColor',
              defaultValue: DEFAULT_SETTINGS.treeFolderNameColor,
            },
          },
          {
            ...TAG_NAME_ROW(),
            control: {
              type: 'toggle',
              key: 'treeTagNameColor',
              defaultValue: DEFAULT_SETTINGS.treeTagNameColor,
            },
          },
          {
            ...NAME_ONE_LINE_ROW(),
            control: {
              type: 'toggle',
              key: 'treeNameOneLine',
              defaultValue: DEFAULT_SETTINGS.treeNameOneLine,
            },
          },
          {
            ...PIN_PATH_ROW(),
            control: { type: 'toggle', key: 'treePinPath', defaultValue: DEFAULT_SETTINGS.treePinPath },
          },
          subheading(t('groupTiles')),
          {
            ...FOLDER_TILE_ROW(),
            control: {
              type: 'dropdown',
              key: 'folderTile',
              options: folderTileOptions(),
              defaultValue: DEFAULT_SETTINGS.folderTile,
            },
          },
          {
            ...FOLDER_COVER_ROW(),
            // With files inside the cover is always in front (`coverInFront`).
            visible: () => this.#look().folderTile === 'solid',
            control: {
              type: 'dropdown',
              key: 'folderCover',
              options: folderCoverOptions(),
              defaultValue: DEFAULT_SETTINGS.folderCover,
            },
          },
          {
            ...FOLDER_PLATE_ROW(),
            visible: () => coverInFront(this.#look()),
            control: {
              type: 'dropdown',
              key: 'folderPlate',
              options: folderPlateOptions(),
              defaultValue: DEFAULT_SETTINGS.folderPlate,
            },
          },
          {
            ...FOLDER_AUTO_COVER_ROW(),
            // With one picture the folder always shows one of its files.
            visible: () => this.#look().folderTile !== 'one',
            control: {
              type: 'toggle',
              key: 'folderAutoCover',
              defaultValue: DEFAULT_SETTINGS.folderAutoCover,
            },
          },
          {
            ...FOLDER_SELECT_ROW(),
            control: {
              type: 'dropdown',
              key: 'folderSelect',
              options: folderSelectOptions(),
              defaultValue: DEFAULT_SETTINGS.folderSelect,
            },
          },
          {
            ...FILE_TILE_ROW(),
            control: {
              type: 'dropdown',
              key: 'fileTile',
              options: fileTileOptions(),
              defaultValue: DEFAULT_SETTINGS.fileTile,
            },
          },
          subheading(t('groupMenus')),
          {
            ...MENU_OWN_ROW(),
            control: { type: 'toggle', key: 'menuOwnLabel', defaultValue: DEFAULT_SETTINGS.menuOwnLabel },
          },
          subheading(t('groupPeople')),
          { name: t('personMarkStyle'), render: (setting: Setting) => this.#personMarkRow(setting) },
          { ...RESET_LOOK_ROW(), render: (setting: Setting) => this.#resetRow(setting, 'look') },
        ],
      },
      {
        type: 'group',
        heading: t('groupRegion'),
        items: [
          {
            ...DATE_FORMAT_ROW(),
            control: {
              type: 'dropdown',
              key: 'dateFormat',
              options: dateFormatOptions(),
              defaultValue: DEFAULT_SETTINGS.dateFormat,
            },
          },
          {
            ...TIME_FORMAT_ROW(),
            control: {
              type: 'dropdown',
              key: 'timeFormat',
              options: timeFormatOptions(),
              defaultValue: DEFAULT_SETTINGS.timeFormat,
            },
          },
        ],
      },
      // Bases (src/bases): the module switch, the file size limit of a "Files" field and the rows the bases module
      // adds (the vault's people, D-4).
      ((group) => ({
        ...group,
        items: [...group.items, ...settingItems(this.#plugin, 'bases', () => this.#redraw())],
      }))(basesSettingGroup()),
      {
        type: 'group',
        heading: t('groupObsidian'),
        items: [
          ...CORE_ROWS.map(({ key, text }) => {
            const { name, desc } = text();
            return { name, desc, render: (setting: Setting) => this.#coreRow(setting, key, desc) };
          }),
          SYNC_ROW(),
          { ...DELETE_PROMPT_ROW(), render: (setting: Setting) => this.#deletePromptRow(setting) },
          { ...SETUP_CHECK_ROW(), render: (setting: Setting) => this.#checkRow(setting) },
        ],
      },
      {
        type: 'group',
        heading: t('groupReset'),
        items: [{ ...RESET_ROW(), render: (setting: Setting) => this.#resetRow(setting, 'all') }],
      },
    ];
  }

  /**
   * Obsidian 1.13+ wrote a row value (`plugin.settings`, `saveData`): the tree and menu look change at once,
   * and so do the open file panel's dates (`settingsChanged`).
   */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    await super.setControlValue(key, value);
    applyTreeLook(settingsOf(this.#plugin));
    settingsChanged(this.#plugin);
  }

  /**
   * Settings normalized by `normalizeSettings`: Obsidian 1.13+ puts the row value into `plugin.settings` as
   * is.
   */
  #look(): BubaSettings {
    return normalizeSettings(settingsOf(this.#plugin));
  }

  /**
   * An Obsidian setting row: its value (since 1.13.1) and, when off, "Enable". On a phone Obsidian stretches
   * the button to the full width and the value next to it gets cut, so there the state is the first word of
   * the description, like Obsidian's action rows ("Your account", "Current plugins"), and the button stands
   * alone.
   */
  #coreRow(setting: Setting, key: CoreFlag, desc: string): void {
    const on = coreSetting(this.app, key) === true;
    if (Platform.isPhone) setting.setDesc(t(on ? 'stateOnDesc' : 'stateOffDesc', { desc }));
    else
      setting.addDisplayValue((value) => {
        value.setValue(t(on ? 'stateOn' : 'stateOff'));
        if (!on) value.setStatus('warning');
      });
    if (on) return;
    setting.addButton((button) =>
      button
        .setButtonText(t('enable'))
        .setCta()
        .onClick(async () => {
          if (!(await enableCoreSetting(this.app, key))) new Notice(t('enableFailedFiles'));
          this.update();
        }),
    );
  }

  #deletePromptRow(setting: Setting): void {
    let restoring = false;
    setting.addToggle((toggle) =>
      toggle.setValue(promptDeleteOn(this.app)).onChange(async (value) => {
        if (restoring) return;
        if (!(await setCoreSetting(this.app, 'promptDelete', value))) {
          // The native setValue also calls onChange: restoring the UI must not write the setting.
          restoring = true;
          toggle.setValue(promptDeleteOn(this.app));
          restoring = false;
          new Notice(t('saveFailedFiles'));
        }
      }),
    );
  }

  #personMarkRow(setting: Setting): void {
    const { el } = segmented<PersonMarkStyle>(
      setting.controlEl,
      [
        { value: 'glyph', label: t('personMarkGlyph') },
        { value: 'letter', label: t('personMarkLetter') },
      ],
      this.#look().personMarkStyle,
      (personMarkStyle) => {
        void saveSettings(this.#plugin, { personMarkStyle }).catch((error: unknown) => {
          console.error('Buba: avatar display preference not saved', error);
        });
      },
    );
    el.setAttr('aria-label', t('personMarkStyle'));
  }

  #resetRow(setting: Setting, scope: ResetScope): void {
    setting.addButton((button) =>
      button
        .setButtonText(t('reset'))
        .setDestructive()
        .onClick(async () => {
          if (!(await confirmReset(this.app, scope))) return;
          const { schema: _schema, ...defaults } = DEFAULT_SETTINGS;
          await saveSettings(
            this.#plugin,
            scope === 'look' ? lookDefaults() : { ...defaults, ...basesDefaultsPatch() },
          );
          if (scope === 'all' && !promptDeleteOn(this.app))
            await setCoreSetting(this.app, 'promptDelete', true);
          applyTreeLook(settingsOf(this.#plugin));
          this.#redraw();
        }),
    );
  }

  /* 
                                                                                                           
                                                                                                                
                                                                                                             
                                                                                                                 
                        
   */
  #redraw(): void {
    const focused = this.containerEl.ownerDocument?.activeElement as HTMLElement | null | undefined;
    if (focused && this.containerEl.contains(focused)) focused.blur();
    this.update();
  }

  #checkRow(setting: Setting): void {
    setting.addButton((button) => button.setButtonText(t('check')).onClick(() => openSetupWindow(this.app)));
  }
}
