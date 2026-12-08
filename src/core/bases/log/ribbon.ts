//                                                                                                                
//                                                                                                                  
//                                                                                                                     
//                                                                                                                    
//                                                           
//
//                                                                                                                  
//                                                                                                                   
//                                                                                                                
//                                                                                                                
//                                                                                                                
//                                                                                                                      
//                                                                                                          
//                                                                                                            
import { t as tr } from '../../i18n/dict/bases-roles.ts';
import { t as tm } from '../../i18n/dict/bases-milestones.ts';
import { t } from '../../i18n/dict/bases.ts';
import { parseLink } from '../links.ts';
import type { FieldSchema } from '../fields.ts';
import { priorityLabel, parsePriority } from '../status.ts';
import type { HistoryEntry } from './history.ts';
import { sameLogValue, TITLE_FIELD, type LogValue, type Via } from './line.ts';
import { MILESTONE_STATE_PART } from '../milestone-schema.ts';
import { readMilestoneState } from '../milestone-state.ts';

/** The reasons of `op.skip` that mean «the owner changed it after the agent read it». */
const OVERRIDDEN: ReadonlySet<string> = new Set(['changed', 'text-changed']);
/** The reason of `op.skip` «the piece to replace is not there once»: neither the owner's fault nor a refusal. */
const ANCHOR = 'text-anchor';
/** The reasons of `op.skip` about the page text, not a field. */
const TEXT_WHYS: ReadonlySet<string> = new Set(['text-changed', 'text-anchor']);

export interface RibbonItem {
  /** Time of the line (`toISOString`). */
  at: string;
  /** The person or the agent, by id; absent — seen in the file, made by Buba itself. */
  by?: string;
  via: Via;
  kind:
    'new' | 'set' | 'text' | 'del' | 'back' | 'repair' | 'skip' | 'milestone-archive' | 'milestone-restore';
  /** The field's name as the base says it now; a field deleted since — «a deleted field». */
  field?: string;
  fieldId?: string;
  was?: string;
  now?: string;
  /** Moved to another base: its name. */
  to?: string;
  concurrent?: true;
  outside?: true;
  /** The status put in «Done» by the owner in the interface (`acceptance`). */
  accepted?: true;
  /** «Bring back «…»»: the value of a concurrent edit the file no longer holds. */
  back?: LogValue;
  /**
   * An agent's change not applied (`op.skip`): what of it — a field (`field`, `fieldId`), the page text or the whole
   * operation — and whether an edit made after the agent read it overrode it (`overridden`), the piece it meant to
   * replace was not found in the text (`anchor`), or a check refused it.
   */
  skip?: { part: 'field' | 'text' | 'all'; overridden: boolean; anchor?: true };
}

const isDate = (s: string) =>
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s);

/** A value of the log as the ribbon says it: an empty one «—», a link by its label, a long text by its start. */
export function ribbonValue(v: LogValue, field?: Pick<FieldSchema, 'type'>): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? tr('histChecked') : tr('histUnchecked');
  if (typeof v === 'number') {
    if (field?.type === 'priority') return priorityLabel(parsePriority(v));
    return String(v);
  }
  if (typeof v === 'string') {
    if (field?.type === 'priority') return priorityLabel(parsePriority(v));
    const link = parseLink(v);
    if (link) return link.label || link.path;
    if (field?.type === 'date' && isDate(v))
      return v
        .replace('T', ' ')
        .replace(/(Z|[+-]\d{2}:?\d{2})$/, '')
        .replace(/(\d{2}:\d{2}):\d{2}(\.\d+)?$/, '$1');
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => ribbonValue(x as LogValue, field)).join(', ') || '—';
  const clipped = v as { cut: string };
  return `${clipped.cut}…`;
}

/**
 * The ribbon of one row (newest last): `entries` — its history (`historyEntries`), `fields` — the base's fields by id,
 * `current` — what the row's file holds now by field id (for «Bring back»), `accepted` — the line `acceptance` gave.
 */
export function ribbonItems(
  entries: readonly HistoryEntry[],
  fields: ReadonlyMap<string, FieldSchema>,
  current: ReadonlyMap<string, LogValue>,
  accepted?: { at: string; dev: string } | null,
): RibbonItem[] {
  const out: RibbonItem[] = [];
  const name = (id: string) => {
    if (id === TITLE_FIELD) return tr('histTitle');
    const f = fields.get(id);
    return f ? f.label || f.prop.replace(/^note\./, '') : tr('histGoneField');
  };
  const skips = new Set<string>();
  for (const entry of entries) {
    const l = entry.line;
    const head = { at: l.at };
    switch (l.op) {
      case 'op.skip': {
        // Two devices may each have judged the same operation (a lease that ran out): one line is enough.
        const key = `${l.oid}\u0000${l.f ?? ''}\u0000${l.why}`;
        if (skips.has(key)) break;
        skips.add(key);
        const field = l.f !== undefined && l.f !== MILESTONE_STATE_PART;
        const part =
          l.f === MILESTONE_STATE_PART ? 'all' : field ? 'field' : TEXT_WHYS.has(l.why) ? 'text' : 'all';
        out.push({
          ...head,
          via: 'auto',
          kind: 'skip',
          ...(field ? { field: name(l.f!), fieldId: l.f } : {}),
          skip: {
            part,
            overridden: OVERRIDDEN.has(l.why),
            ...(l.why === ANCHOR ? { anchor: true as const } : {}),
          },
        });
        break;
      }
      case 'row.new':
      case 'row.text':
      case 'row.back':
        out.push({
          ...head,
          ...(l.by ? { by: l.by } : {}),
          via: l.via,
          kind: l.op === 'row.new' ? 'new' : l.op === 'row.text' ? 'text' : 'back',
        });
        break;
      case 'row.del':
        out.push({
          ...head,
          ...(l.by ? { by: l.by } : {}),
          via: l.via,
          kind: 'del',
          ...(l.to ? { to: l.to } : {}),
        });
        break;
      case 'row.repair': {
        // No current writer repairs this private part as a user field. Never expose its internal token as one.
        if (l.f === MILESTONE_STATE_PART) break;
        const field = fields.get(l.f);
        out.push({
          ...head,
          via: 'auto',
          kind: 'repair',
          field: name(l.f),
          fieldId: l.f,
          was: ribbonValue(l.bad, field),
          now: ribbonValue(l.now, field),
        });
        break;
      }
      case 'row.set': {
        if (l.f === MILESTONE_STATE_PART) {
          const was = readMilestoneState(l.was);
          const now = readMilestoneState(l.now);
          // Initial guards, revision-only updates and unknown/legacy tokens prove no user-visible state change.
          if (!was || !now || was.archived === now.archived) break;
          out.push({
            ...head,
            ...(l.by && l.via !== 'file' ? { by: l.by } : {}),
            via: l.via,
            kind: now.archived ? 'milestone-archive' : 'milestone-restore',
            ...(entry.outside ? { outside: true } : {}),
            ...(entry.concurrent ? { concurrent: true } : {}),
          });
          break;
        }
        const field = fields.get(l.f);
        const item: RibbonItem = {
          ...head,
          ...(l.by && l.via !== 'file' ? { by: l.by } : {}),
          via: l.via,
          kind: 'set',
          field: name(l.f),
          fieldId: l.f,
          was: ribbonValue(l.was, field),
          now: ribbonValue(l.now, field),
        };
        if (entry.outside) item.outside = true;
        if (entry.concurrent) {
          item.concurrent = true;
          const now = current.get(l.f);
          // A long text the log keeps only clipped is not brought back: the clipped copy would replace the text.
          const whole = l.now === null || typeof l.now !== 'object' || Array.isArray(l.now);
          if (whole && now !== undefined && !sameLogValue(now, l.now) && l.f !== TITLE_FIELD)
            item.back = l.now;
        }
        if (accepted && accepted.at === l.at && accepted.dev === l.dev) item.accepted = true;
        out.push(item);
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** The words of a ribbon line after its author: «Status: To do → Done», «created the row», «moved to …». */
export function ribbonText(item: RibbonItem): string {
  switch (item.kind) {
    case 'new':
      return tr('histNew');
    case 'text':
      return tr('histText');
    case 'back':
      return tr('histBack');
    case 'del':
      return item.to ? tr('histMoved', { base: item.to }) : tr('histDel');
    case 'repair':
      return tr('histRepair', { field: item.field ?? '', now: item.now ?? '' });
    case 'set':
      return tr('histSet', { field: item.field ?? '', was: item.was ?? '—', now: item.now ?? '—' });
    case 'milestone-archive':
      return tm('historyArchived');
    case 'milestone-restore':
      return tm('historyRestored');
    case 'skip':
      return item.skip?.part === 'field'
        ? tr('histSkipField', { field: item.field ?? '' })
        : item.skip?.part === 'text'
          ? tr('histSkipText')
          : tr('histSkipAll');
  }
}

/**
 * The marks after a ribbon line's words, in order: the way in of an agent's change («by command», «through the
 * service» — an agent's role is never read as a person's own edit) or of the owner's revert of the service («revert»),
 * «changed outside Buba», «concurrent edit», «accepted»; for a change not applied — «overridden by an edit», «the
 * place in the text was not found» or «did not pass the check».
 */
export function ribbonMarks(item: RibbonItem): string[] {
  const marks: string[] = [];
  if (item.via === 'cmd') marks.push(tr('histByCommand'));
  if (item.via === 'svc') marks.push(tr('histViaService'));
  if (item.via === 'revert') marks.push(tr('histReverted'));
  if (item.outside) marks.push(tr('histOutsideMark'));
  if (item.concurrent) marks.push(tr('histConcurrent'));
  if (item.accepted) marks.push(tr('histAccepted'));
  if (item.skip)
    marks.push(
      item.skip.overridden ? tr('histOverridden') : item.skip.anchor ? tr('histNoPlace') : tr('histRefused'),
    );
  return marks;
}

/**
 * The name a ribbon line opens with: the person's (`name`, from the people list — an agent's is its role); an author
 * the list does not know yet — «Agent» for a change of a command or the service (the role arrives with the people's
 * files), the author's id otherwise; no author — Buba itself or «Outside Buba».
 */
export function ribbonWho(item: RibbonItem, name?: string): string {
  if (name) return name;
  if (!item.by) return ribbonNobody(item);
  return item.via === 'svc' || item.via === 'cmd' ? tr('histAgent') : item.by;
}

/** Who a ribbon line names when it has no person: Buba itself, or nobody — «outside Buba». */
export function ribbonNobody(item: RibbonItem): string {
  return item.via === 'file' ? tr('histOutside') : item.via === 'auto' ? tr('histBuba') : t('untitled');
}
