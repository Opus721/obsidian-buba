import './platform/ui/tokens.css';
import './platform/ui/check.css';
import './platform/ui/buba-modal.css';
import './platform/color/palette.css';
import './platform/ui/soft-edge.css';
import { Notice, Plugin } from 'obsidian';
import { registerAssets } from './assets/index.ts';
import { registerBasesModule, type BasesStart } from './bases/index.ts';
import { registerCanvasModule } from './canvas/index.ts';
import { registerCliModule } from './cli/index.ts';
import { registerGenerationModule } from './generation/index.ts';
import { DEFAULT_SETTINGS, type BubaSettings } from './core/settings/settings.ts';
import type { BubaStorage } from './core/storage/types.ts';
import type { SectionHost } from './platform/sections.ts';
import { startErrorLog } from './platform/error-log.ts';
import { applyObsidianLanguage } from './platform/locale.ts';
import { loadSettings, settingsToSave } from './platform/settings.ts';
import { openStorage } from './platform/storage/index.ts';
import { announceStyleSettings } from './platform/style-settings.ts';
import { applyTreeLook, clearTreeLook } from './platform/tree-look.ts';

declare const __BUBA_COMMIT__: string;

/** Build number: the commit the plugin was built from (`+dirty` means uncommitted changes in src). */
export const BUILD_COMMIT: string = __BUBA_COMMIT__;

export default class BubaPlugin extends Plugin {
  /** Storage for tags, ratings and comments for the tags UI; undefined if the journals failed to load. */
  storage?: BubaStorage;
  /** Buba settings from `data.json` (Settings → Buba); modules read them through src/platform/settings.ts. */
  override settings: BubaSettings = { ...DEFAULT_SETTINGS };
  /*                                                                                                                   */
  basesStart: BasesStart = { done: false };

  /** The gallery's window while it is open from the test window. */
  private gallery?: { close(): void };

  /*                                                                                                            
                                                                                                                */
  openGallery(): Promise<void> {
    // Loaded when asked: the page's elements are not part of the plugin's start.
    return import('./platform/ui/gallery.ts').then(
      ({ GalleryModal }) => {
        const modal = new GalleryModal(this.app);
        this.gallery = modal;
        modal.open();
      },
      (error: unknown) => console.error("Buba: the gallery didn't open", error),
    );
  }

  /** Closes the gallery opened by `openGallery`: the window's cross has another class from one Obsidian to another. */
  closeGallery(): void {
    this.gallery?.close();
    this.gallery = undefined;
  }

  override async onload(): Promise<void> {
    startErrorLog(this, BUILD_COMMIT);
    // Language before modules: they translate labels while registering commands and rendering.
    applyObsidianLanguage();
    // Settings before modules: grid hotkeys read them on the first key press. Loading never writes data.json.
    await loadSettings(this, (message) => new Notice(message));
    // Tree look and "Buba" menu labels are body classes from the Appearance settings; unload removes them.
    applyTreeLook(this.settings);
    this.register(() => clearTreeLook());
    // Storage before modules: the grid sorted by rating subscribes to it at registration. Obsidian waits for
    // `onload` before layout; a storage failure does not stop the modules.
    try {
      this.storage = await openStorage(this, (text) => new Notice(text));
    } catch (error) {
      console.error("Buba: storage didn't open — tags, ratings and comments are unavailable", error);
    }
    // The modules that put a section or a tab into the tree take the connection object as `SectionHost`
    // (src/platform/sections.ts): the check here keeps that shape and src/assets/api.ts from drifting apart.
    const assets = registerAssets(this) satisfies SectionHost;
    registerCanvasModule(this);
    registerCliModule(this);
    registerGenerationModule(this);
    // Before layout: the module's views are registered once its switch is known (data.json, then the vault).
    this.basesStart = await registerBasesModule(this, assets, BUILD_COMMIT);
    // Buba's section in Style Settings: its block is in styles.css, the plugin rereads styles on this event.
    announceStyleSettings(this.app);
    console.debug(`Buba ${this.manifest.version} (${BUILD_COMMIT.slice(0, 12)}) loaded`);
  }

  /* 
                                                                                                                       
                                                                   
   */
  override async saveData(data: unknown): Promise<void> {
    await super.saveData(settingsToSave(this, data));
  }

  /** data.json changed outside Obsidian (Sync or another program); Obsidian refreshes the settings tab. */
  override async onExternalSettingsChange(): Promise<void> {
    applyTreeLook(await loadSettings(this, (message) => new Notice(message)));
  }
}
