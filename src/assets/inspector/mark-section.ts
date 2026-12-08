//                                                                                                                        
// the mark on all shown files; a click on the mark they share takes it off.
import type { Plugin } from 'obsidian';
import { t } from '../../core/i18n/dict/marks.ts';
import type { BubaStorage, FileMarks } from '../../core/storage/types.ts';
import { drawMarkRow } from '../../platform/comments/mark-row.ts';
import type { InspectorSection } from './sections.ts';
import { storageSection } from './tags-section.ts';

export const MARK_SECTION_ID = 'buba-mark';

export function markSection(plugin: Plugin): InspectorSection {
  return storageSection(plugin, MARK_SECTION_ID, 49.5, t('mark'), (el, storage, paths) => {
    const marks = storage as BubaStorage & Partial<FileMarks>;
    if (marks.mark && marks.setMark) drawMarkRow(el, marks as BubaStorage & FileMarks, paths);
  });
}
