//                                                                                                                    
// name (or «Outside Buba», «Buba»), what changed, its marks («changed outside Buba», «concurrent edit», «accepted»),
// the time; «Bring back «…»» on a concurrent edit the file no longer holds — a new ordinary write. The lines come from
// the base's log (row-history.ts `ribbon`); this draws them and follows the row's writes. The agents' marks — «through
//                                                                                                                  
import { Notice, type TFile } from 'obsidian';
import {
  ribbonMarks,
  ribbonText,
  ribbonValue,
  ribbonWho,
  type RibbonItem,
} from '../../../core/bases/log/ribbon.ts';
import { noteKey } from '../../../core/bases/fields.ts';
import { TITLE_FIELD } from '../../../core/bases/log/line.ts';
import { formatDateTime, formatRelative } from '../../../core/inspector/date.ts';
import { t as tr } from '../../../core/i18n/dict/bases-roles.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';
import type { Timeline } from '../../comments/threads.ts';
import { obsidianLanguage } from '../../locale.ts';
import { LOG_QUIET_MS } from '../log.ts';
import type { Db } from './db.ts';
import { avatar } from './people.ts';
import './ribbon.css';
import { errorText } from './refused.ts';

/** An outside edit is logged after a quiet time (row-history.ts): the ribbon looks again once it has passed. */
const OUTSIDE_AFTER_MS = 3000 + LOG_QUIET_MS + 500;

function drawLine(parent: HTMLElement, db: Db, file: TFile, item: RibbonItem): void {
  const row = parent.createDiv({ cls: 'buba-ribbon-line' });
  const person = item.by ? db.store.people?.list(true).find((p) => p.id === item.by) : undefined;
  const who = ribbonWho(item, person?.name);
  if (person) avatar(row, person.name, person.color, person.kind);
  else row.createSpan({ cls: 'buba-ribbon-dot' });
  const text = row.createDiv({ cls: 'buba-ribbon-text' });
  text.createSpan({ cls: 'buba-ribbon-who', text: who });
  text.createSpan({ text: ' · ' + ribbonText(item) });
  //                                                                                                                   
  for (const mark of ribbonMarks(item)) text.createSpan({ cls: 'buba-ribbon-mark', text: ' · ' + mark });
  const ms = Date.parse(item.at);
  const language = obsidianLanguage();
  text.createSpan({
    cls: 'buba-ribbon-time',
    text: formatRelative(ms, Date.now(), language),
    attr: { 'aria-label': formatDateTime(ms, language) },
  });
  const back = item.back;
  if (back !== undefined && item.fieldId && item.fieldId !== TITLE_FIELD) {
    const field = db.store.fieldById(db.baseId, item.fieldId);
    const key = field ? noteKey(field.prop) : null;
    if (field && key) {
      const btn = text.createSpan({
        cls: 'buba-ribbon-back',
        text: tr('histBringBack', { value: ribbonValue(back, field) }),
        attr: { role: 'button', tabindex: '0' },
      });
      pressByKeys(btn);
      btn.addEventListener('click', () => {
        void db.write(file, field.prop, back).catch((e: unknown) => new Notice(errorText(e)));
      });
    }
  }
}

/** The history of a row as pieces of its page's discussion; `null` — its base keeps no history. */
export function rowTimeline(db: Db, file: () => TFile): Timeline<RibbonItem> | null {
  const history = db.store.history;
  if (!history || !history.on(db.store, db.baseId)) return null;
  return {
    items: async () =>
      (await history.ribbon(db.store, file())).map((item) => ({ at: Date.parse(item.at), item })),
    draw: (parent, item) => drawLine(parent, db, file(), item),
    more: (count) => tr('histMore', { count }),
    onChange: (listener) => {
      const timers = new Set<number>();
      const later = (ms: number) => {
        const id = window.setTimeout(() => {
          timers.delete(id);
          listener();
        }, ms);
        timers.add(id);
      };
      // A write of Buba is in the log at once; a change seen in the file is written after its quiet time.
      const offWrite = db.store.onRowWrite((f) => {
        if (f.path === file().path) later(50);
      });
      const ref = db.app.metadataCache.on('changed', (f) => {
        if (f.path === file().path) later(OUTSIDE_AFTER_MS);
      });
      return () => {
        offWrite();
        db.app.metadataCache.offref(ref);
        for (const id of timers) window.clearTimeout(id);
      };
    },
  };
}
