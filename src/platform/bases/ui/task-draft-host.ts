import type { App, TFile } from 'obsidian';
import type { Frontmatter } from '../../../core/bases/row.ts';
import type { RowTemplate } from '../row-templates.ts';
import type { AppendPosition, BasesStore } from '../store.ts';
import type { Db } from './db.ts';
import type { ChangeRecorder } from './history.ts';

/** Context belonging to the originating view. Other destinations use their own defaults. */
export interface TaskDraftContext {
  values?: Frontmatter;
  presetTitle?: string;
  template?: RowTemplate | null;
  bodyLink?: string;
  lockedKeys?: string[];
  fixedBase?: boolean;
  current?: () => boolean;
  append?: () => AppendPosition;
  atEnd?: (create: (record: (file: TFile) => void) => Promise<TFile>, step: ChangeRecorder) => Promise<TFile>;
}

export interface TaskDraftHost extends TaskDraftContext {
  app: App;
  store: BasesStore;
  db: Db;
  title?: string;
  created?: (file: TFile) => void | Promise<void>;
}
