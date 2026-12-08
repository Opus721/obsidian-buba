//                                                                                                    
// `exportTable`): Obsidian's own table, with the column names the view shows and, where Obsidian reads nothing
// or only a stored key, the value as the view says it. Numbers and dates stay as stored (2026-10-30, 0.84), so a
// table opened in Excel calculates and sorts; a link to a row is its title, a file its name.
import type { TFile } from 'obsidian';
import { fitsType, relationLinks } from '../../../core/bases/fits.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { parseRepeat, repeatLabel } from '../../../core/bases/repeat.ts';
import { parsePriority, priorityLabel } from '../../../core/bases/status.ts';
import { textValues } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { filesOf } from './files.ts';
import { weekdayName } from './repeat-cell.ts';

/** The text of a link to a row: the row's title, or the link's own words when it leads nowhere. */
function rowTitle(db: Db, file: TFile, value: unknown): string {
  const link = parseLink(value);
  const target = link ? db.resolve(link.path, file.path) : null;
  return target ? db.title(target) || t('untitled') : (link?.label ?? textValues(value).join(''));
}

/**
 * A cell of the exported table; `null` keeps Obsidian's own text (text, numbers, dates, options, a checkbox, a
 * formula). A value the field's type cannot read is kept too: an export never hides what the note holds.
 */
export function exportText(db: Db, file: TFile, prop: string): string | null {
  const s = db.schemaOf(file, prop);
  switch (s.type) {
    case 'title':
      return db.title(file);
    case 'relation': {
      const links = relationLinks(db.raw(file, prop));
      return links.map((v) => rowTitle(db, file, v)).join(', ');
    }
    case 'files':
      return filesOf(db, file, prop)
        .map((f) => f.name)
        .join(', ');
    case 'date': {
      // A date with an end, as the cell shows it and as Notion exports it: «start → end», both as stored.
      const end = s.end ? db.raw(file, `note.${s.end}`) : null;
      const start = db.raw(file, prop);
      return end && start && fitsType('date', start)
        ? `${textValues(start).join('')} → ${textValues(end).join('')}`
        : null;
    }
    case 'priority': {
      const p = parsePriority(db.raw(file, prop));
      return p ? priorityLabel(p) : null;
    }
    case 'repeat': {
      const rule = parseRepeat(db.raw(file, prop));
      return rule ? repeatLabel(rule, weekdayName) : null;
    }
    case 'rollup': {
      const r = db.rollup(file, s);
      if (r.kind === 'none') return '';
      if (r.kind !== 'list')
        // An average to two places and a share to four (0,3333 is 33,33 %), as the cell rounds them.
        return String(
          r.kind === 'number' && (r.percent || s.rollup?.fn === 'average')
            ? Math.round(r.value * (r.percent ? 10000 : 100)) / (r.percent ? 10000 : 100)
            : r.value,
        );
      const target = db.rollupTarget(s);
      if (target?.type === 'relation') return r.values.map((v) => rowTitle(db, file, v)).join(', ');
      if (target?.type === 'priority') return r.values.map((v) => priorityLabel(parsePriority(v))).join(', ');
      return r.values.map((v) => textValues(v).join(', ')).join(', ');
    }
    default:
      return null;
  }
}
