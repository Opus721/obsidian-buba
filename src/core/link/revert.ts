//                                                                                                                    
// of the command, made from a base's log. Every change the service's operations made after a time (`via: svc`) is
// undone where nothing changed since: a field goes back to the value before the first of the service's changes that
// still stand at its end, a page is taken back from the copy kept before the first such change of it, a row the service
// made and no one else touched goes to the trash. A field, a page or a row changed after the service's change — by the
// owner, by another device, in the file — is left as it is and named. The values are compared by the functions that
// write the log (`rowValues`, `sameLogValue`, `sameLinks`), the history read as a person reads it (`historyEntries`: a
// change seen in the file that a line explains is that line).
//
//                                                                                                                  
// service made goes to the trash only while no person wrote in its discussion, its page is still the text the
//                                                                                                                    
//                                                                                                                  
//                                                
//
// What it gives is a plan, not a write: the `set` steps carry the value now as `was`, so the command writes them by the
// rule a device applies an operation with (`apply.ts`) — an edit made between the plan and the write is not overwritten
//                                                                                                               
// comments only accumulate. Pure: no clock, no disk, no `obsidian`, no `node:*`.
import type { FieldSchema } from '../bases/fields.ts';
import { textHash } from '../bases/ids.ts';
import type { OrderedLine } from '../bases/log/fold.ts';
import { historyEntries, keyFields, rowValues, sameLinks } from '../bases/log/history.ts';
import { sameLogValue, TITLE_FIELD, type LogLine, type LogValue } from '../bases/log/line.ts';
import type { SetStep } from '../bases/ops/plan.ts';
import type { Frontmatter } from '../bases/row.ts';
import { TITLE_FIELD as TITLE_SCHEMA, type RowsOf } from '../cli/base-values.ts';
import { misfit } from './apply.ts';
import { PART_TEXT } from './replica.ts';

/** A base as the command reads it: its fields, its log folded, its rows and pages now. */
export interface RevertBase {
  id: string;
  fields: readonly FieldSchema[];
  lines: readonly OrderedLine[];
  /**
   * A row's properties now, as the file holds them; `null` — no such row (deleted); `unread` — its properties do not
   * read now (Sync midway): nothing of it is judged.
   */
  row(rowId: string): Frontmatter | 'unread' | null;
  /** The fingerprint of a row's page now (`textHash` of the text below the properties). */
  textHash(rowId: string): string | null;
  /**
   * How many comments of a person the row's discussion holds (not an agent's); `null` — not known (the comments'
   * journal is not open): a row the service made then stays. Not given — none.
   */
  personComments?(rowId: string): number | null;
  /** The rows of the bases by id and title: a link put back must still lead to a row (`misfit`). */
  rowsOf?: RowsOf;
}

/** What the command does to one row. */
export interface RevertRow {
  base: string;
  row: string;
  /** Fields back to their values: `was` — what the note holds now, `now` — the value before the service. */
  do: SetStep[];
  /** The page back from the copy kept before the operation `oid` changed it; `hash` — the page's fingerprint now. */
  text?: { oid: string; hash: string };
  /**
   * A row the service made (operation `oid`) and no one else touched: to the trash, as a person deletes one; `hash` —
   * its page's fingerprint as judged, checked again before.
   */
  trash?: { oid: string; hash?: string };
}

/**
 * Why a row, a field of it (`f`) or its page (`PART_TEXT`) is left as it is: changed after the service; a value the
 * log keeps only clipped; the row is gone; the value before the service no longer fits the field (an option renamed
 * or removed since, a link to a row gone).
 */
export type RevertWhy = 'changed' | 'clipped' | 'gone' | 'value';

export interface RevertKept {
  base: string;
  row: string;
  f?: string;
  why: RevertWhy;
}

export interface RevertPlan {
  rows: RevertRow[];
  kept: RevertKept[];
}

type Authored = Extract<LogLine, { op: 'row.set' | 'row.new' | 'row.text' }>;

const isAuthored = (l: LogLine): l is Authored =>
  l.op === 'row.set' || l.op === 'row.new' || l.op === 'row.text';

/** The service's change after the time. */
const fromService = (l: LogLine, after: string): boolean => isAuthored(l) && l.via === 'svc' && l.at > after;

/** The trailing run of the service's changes after the time: the ones that still stand, in order. */
function standing<T extends LogLine>(lines: readonly T[], after: string): T[] {
  let from = lines.length;
  while (from > 0 && fromService(lines[from - 1]!, after)) from--;
  return lines.slice(from);
}

/**
 * The plan of «Revert everything that came from the service after `after`» for one base (`after` — a time of the log,
 * `toISOString`). Rows in the order of their first such change.
 */
export function revertPlan(base: RevertBase, after: string): RevertPlan {
  const plan: RevertPlan = { rows: [], kept: [] };
  const keys = keyFields(base.fields);
  const byField = new Map([...keys].map(([key, f]) => [f, key]));
  const touched = new Set<string>();
  //                                                                                                           
  const byRow = new Map<string, OrderedLine[]>();
  for (const l of base.lines) {
    const line = l.line;
    if (!('row' in line) || typeof line.row !== 'string') continue;
    const list = byRow.get(line.row);
    if (list) list.push(l);
    else byRow.set(line.row, [l]);
    if (fromService(line, after)) touched.add(line.row);
  }

  for (const rowId of touched) {
    const keep = (why: RevertWhy, f?: string) =>
      plan.kept.push({ base: base.id, row: rowId, ...(f ? { f } : {}), why });
    const fm = base.row(rowId);
    if (!fm) {
      keep('gone');
      continue;
    }
    if (fm === 'unread') {
      keep('changed');
      continue;
    }
    const entries = historyEntries(byRow.get(rowId) ?? []).map((e) => e.line);
    const out: RevertRow = { base: base.id, row: rowId, do: [] };

    //                                                                                                  
    const made = entries.findIndex((l) => l.op === 'row.new' && fromService(l, after));
    if (made >= 0) {
      if (untouched(base, rowId, fm, entries.slice(made + 1), keys, after)) {
        const hash = base.textHash(rowId);
        plan.rows.push({
          ...out,
          trash: { oid: (entries[made] as Authored).oid ?? '', ...(hash !== null ? { hash } : {}) },
        });
        continue;
      }
      keep('changed');
    }
    // A row the service made that stays: what its making wrote (its first text) has no before to go back to; its
    // later changes are judged as any row's.
    const making = made >= 0 ? (entries[made] as Authored).oid : undefined;
    const later =
      making === undefined
        ? entries
        : entries.filter((l) => !(isAuthored(l) && l.oid === making && fromService(l, after)));

    // Fields: back to the value before the service's changes that still stand at the end of the field's history.
    const fields = new Map<string, Extract<LogLine, { op: 'row.set' }>[]>();
    for (const l of later)
      if (l.op === 'row.set') {
        const list = fields.get(l.f);
        if (list) list.push(l);
        else fields.set(l.f, [l]);
      }
    for (const [f, lines] of fields) {
      if (!lines.some((l) => fromService(l, after))) continue;
      const run = standing(lines, after);
      if (!run.length) {
        keep('changed', f);
        continue;
      }
      const key = byField.get(f);
      const field = f === TITLE_FIELD ? null : base.fields.find((x) => x.id === f);
      if (!key) continue;
      const same = (a: LogValue, b: LogValue) =>
        sameLogValue(a, b) || (field?.type === 'relation' && sameLinks(a, b));
      const now = rowValues(fm, new Map([[key, f]]))[f] ?? null;
      // The note holds something the log does not say yet: an edit in the file, not seen so far.
      if (!same(now, run[run.length - 1]!.now)) {
        keep('changed', f);
        continue;
      }
      const back = run[0]!.was;
      if (back !== null && typeof back === 'object' && !Array.isArray(back)) {
        keep('clipped', f);
        continue;
      }
      if (same(now, back)) continue;
      //                                                                                                
      const schema = f === TITLE_FIELD ? TITLE_SCHEMA : field;
      if (back !== null && (!schema || misfit(schema, back, base.rowsOf ?? noRows))) {
        keep('value', f);
        continue;
      }
      out.do.push({ k: 'set', f, was: now, now: back });
    }

    // The page: from the copy kept before the first of the service's changes of it that still stand.
    const texts = later.filter((l): l is Extract<LogLine, { op: 'row.text' }> => l.op === 'row.text');
    if (texts.some((l) => fromService(l, after))) {
      const run = standing(texts, after);
      const hash = base.textHash(rowId);
      if (!run.length || hash !== run[run.length - 1]!.hash) keep('changed', PART_TEXT);
      else if (run[0]!.oid) out.text = { oid: run[0]!.oid, hash };
    }
    if (out.do.length || out.text) plan.rows.push(out);
  }
  return plan;
}

const noRows: RowsOf = () => [];

/* 
                                                                                                                   
                                                                                                                     
                                                                                                                     
                                      
 */
function untouched(
  base: RevertBase,
  rowId: string,
  fm: Frontmatter,
  since: readonly LogLine[],
  keys: ReadonlyMap<string, string>,
  after: string,
): boolean {
  if (since.some((l) => isAuthored(l) && !fromService(l, after))) return false;
  const comments = base.personComments ? base.personComments(rowId) : 0;
  if (comments !== 0) return false;
  let text: string | null = null;
  const last = new Map<string, LogValue>();
  for (const l of since)
    if (l.op === 'row.text') text = l.hash;
    else if (l.op === 'row.set') last.set(l.f, l.now);
  if (base.textHash(rowId) !== (text ?? textHash(''))) return false;
  if (!last.size) return true;
  const values = rowValues(fm, keys);
  for (const [f, now] of last) if (!sameLogValue(values[f] ?? null, now)) return false;
  return true;
}

/**
 * A copy of page texts as the command reads it (`BackupFile`): its kind, when it was started, the texts it kept, the
 * operations it was made before.
 */
export interface TextCopy {
  kind: string;
  /** `toISOString` of its start. */
  made: string;
  /** Vault path → the note's whole text before the change; `null` — the file was not there. */
  kept: Readonly<Record<string, string | null>>;
  /** Vault path → the agents' operations whose change of that note the copy was made before (`BackupFile.ops`). */
  ops?: Readonly<Record<string, readonly string[]>>;
}

/* 
                                                                                                                      
                                                                                                                
                                                                                                                     
                                                                                                                      
                                                                     
 */
export function textBefore(
  copies: readonly TextCopy[],
  path: string,
  oid: string,
  kinds: ReadonlySet<string>,
): string | null {
  let best: TextCopy | null = null;
  for (const c of copies) {
    if (!kinds.has(c.kind) || typeof c.kept[path] !== 'string' || !c.ops?.[path]?.includes(oid)) continue;
    if (!best || c.made > best.made) best = c;
  }
  return best ? (best.kept[path] as string) : null;
}
