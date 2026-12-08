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
import { JOURNAL_DIR } from '../storage/types.ts';
import { AGENT_BACKUP_DIR, AGENT_TEXT_KIND } from './agent-backup.ts';
import { textHash } from './ids.ts';
import { basePaths, locate } from './paths.ts';

export const BACKUP_DIR = `${JOURNAL_DIR}/backup`;

/** The version of a copy file this build writes and reads. */
export const BACKUP_VERSION = 1;

export interface BackupFile {
  version: number;
  /** What made it: `tags`, `repeat`, `people`, `created`, `copies`, `adopt`, `delete-property`, `restore`. */
  kind: string;
  /** Words for a person: which base and field. */
  label: string;
  /** The build that made it (its commit). */
  build: string;
  /** ISO time it was started. */
  made: string;
  /** Vault path → its text before the change; `null` — the file was not there. */
  kept: Record<string, string | null>;
  /** Filled when the change ended: kept files whose text changed, kept files gone, new files in its folders. */
  changed: string[];
  removed: string[];
  created: string[];
  /** `false` while the change runs: a copy left so was interrupted and lists nothing yet. */
  done: boolean;
  /**
   * Set when the change ended (this build on): path → `textHash` of its text right after the change, for the files it
   * changed, created and moved, and those that arrived meanwhile (only the data check reads these). A copy without it
   * (an earlier build) cannot tell the person's later edits from the change's.
   */
  after?: Record<string, string>;
  /**
   * Files the change moved (renamed, or carried along with a renamed folder): path now → path before. «Restore» moves
   * them back instead of trashing them as made by the change; a file that is not text (a row's picture) included.
   */
  moved: Record<string, string>;
  /* 
                                                                                                                    
                                                                                                                    
   */
  arrived?: string[];
  /**
   * For each row note the change changed: the frontmatter properties it touched, with their value before and after
   * (a missing `before` / `after` — the property was not there). A note edited since gets back each of them that
   * still holds the value the change left (recheck of 03.11, r3).
   */
  props?: Record<string, Record<string, PropChange>>;
  /**
   * On the copy a restore of a start-up change made: the build that may not make the change again, the copy restored
   * and the kinds held back. A vault file, so the pause holds on every device with that build, not only on this one.
   */
  holds?: BackupHold;
  /* 
                                                                                                                      
                                                                                                                      
                                                                                               
   */
  ops?: Record<string, string[]>;
}

/* 
                                                                                                                   
                                                                                                                     
                                                                          
 */
export interface BackupHold {
  build: string;
  copy: string;
  kind?: string;
  also?: string[];
}

/** Whether the pause `hold` holds start-up changes of `kind` back (its build aside). */
export function holdsKind(hold: Pick<BackupHold, 'kind' | 'also'>, kind: string): boolean {
  return !hold.kind || hold.kind === kind || !!hold.also?.includes(kind);
}

/** A frontmatter property a change touched: its value before and after; a missing one — the property was not there. */
export interface PropChange {
  before?: unknown;
  after?: unknown;
}

/** A note's properties from its text (`{}` — it has none); `null` — not readable. Given by the platform (YAML). */
export type FrontmatterOf = (text: string) => Record<string, unknown> | null;

const pad = (n: number): string => String(n).padStart(2, '0');

/* 
                                                                                                                    
                                                                                                                     
                                                      
 */
export function backupName(kind: string, made: Date, device = ''): string {
  const d = `${made.getFullYear()}-${pad(made.getMonth() + 1)}-${pad(made.getDate())}`;
  const t = `${pad(made.getHours())}-${pad(made.getMinutes())}-${pad(made.getSeconds())}`;
  const who = device.replace(/[^a-z0-9]/gi, '');
  return `${d} ${t}${who ? ` ${who}` : ''} ${kind.replace(/[^a-z0-9-]/gi, '')}.json`;
}

export function newBackup(kind: string, label: string, build: string, made: Date): BackupFile {
  return {
    version: BACKUP_VERSION,
    kind,
    label,
    build,
    made: made.toISOString(),
    kept: {},
    changed: [],
    removed: [],
    created: [],
    done: false,
    moved: {},
  };
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** A copy file's JSON, or `null` when it is not one this build can restore from. */
export function parseBackup(raw: unknown): BackupFile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.version !== 'number' || d.version > BACKUP_VERSION) return null;
  if (typeof d.kind !== 'string' || typeof d.made !== 'string') return null;
  if (!d.kept || typeof d.kept !== 'object' || Array.isArray(d.kept)) return null;
  const kept: Record<string, string | null> = {};
  for (const [path, text] of Object.entries(d.kept as Record<string, unknown>))
    if (typeof text === 'string' || text === null) kept[path] = text;
  return {
    version: d.version,
    kind: d.kind,
    label: typeof d.label === 'string' ? d.label : '',
    build: typeof d.build === 'string' ? d.build : '',
    made: d.made,
    kept,
    changed: strings(d.changed),
    removed: strings(d.removed),
    created: strings(d.created),
    done: d.done === true,
    moved:
      d.moved && typeof d.moved === 'object' && !Array.isArray(d.moved)
        ? hashes(d.moved as Record<string, unknown>)
        : {},
    ...(d.after && typeof d.after === 'object' && !Array.isArray(d.after)
      ? { after: hashes(d.after as Record<string, unknown>) }
      : {}),
    ...(Array.isArray(d.arrived) && d.arrived.length ? { arrived: strings(d.arrived) } : {}),
    ...(isObject(d.props) ? { props: propsOf(d.props) } : {}),
    ...(isObject(d.holds) && typeof d.holds.build === 'string' && d.holds.build
      ? { holds: holdOf(d.holds as Record<string, unknown> & { build: string }) }
      : {}),
    ...(isObject(d.ops) ? { ops: opsOf(d.ops) } : {}),
  };
}

function opsOf(raw: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [path, oids] of Object.entries(raw)) {
    const list = strings(oids);
    if (list.length) out[path] = list;
  }
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function holdOf(raw: Record<string, unknown> & { build: string }): BackupHold {
  const also = strings(raw.also);
  return {
    build: raw.build,
    copy: typeof raw.copy === 'string' ? raw.copy : '',
    // A kind that is not a word (an empty string, not a string): read as no kind — every kind held, the safe side.
    ...(typeof raw.kind === 'string' && raw.kind ? { kind: raw.kind } : {}),
    ...(also.length ? { also } : {}),
  };
}

function propsOf(raw: Record<string, unknown>): Record<string, Record<string, PropChange>> {
  const out: Record<string, Record<string, PropChange>> = {};
  for (const [path, keys] of Object.entries(raw)) {
    if (!isObject(keys)) continue;
    const one: Record<string, PropChange> = {};
    for (const [key, change] of Object.entries(keys)) {
      if (!isObject(change)) continue;
      one[key] = {
        ...('before' in change ? { before: change.before } : {}),
        ...('after' in change ? { after: change.after } : {}),
      };
    }
    out[path] = one;
  }
  return out;
}

function hashes(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, value] of Object.entries(raw)) if (typeof value === 'string') out[path] = value;
  return out;
}

export const backupJson = (b: BackupFile): string => `${JSON.stringify(b, null, 1)}\n`;

/* 
                                                                                                             
                                                                                                                  
                                                                                                                     
                                                                                                               
                                                                                                             
 */
export function backupResult(
  kept: Readonly<Record<string, string | null>>,
  now: Readonly<Record<string, string | null>>,
  appeared: Iterable<string>,
  moved: Readonly<Record<string, string>> = {},
  made?: ReadonlySet<string>,
): Pick<BackupFile, 'changed' | 'removed' | 'created' | 'moved' | 'arrived'> {
  const changed: string[] = [];
  const removed: string[] = [];
  const created = new Set<string>();
  const stays: Record<string, string> = {};
  for (const [to, from] of Object.entries(moved))
    if (to !== from && (now[to] ?? null) !== null) stays[to] = from;
  const origins = new Set(Object.values(stays));
  for (const [path, before] of Object.entries(kept)) {
    if (origins.has(path) || path in stays) continue;
    const after = now[path] ?? null;
    if (before === null) {
      if (after !== null) created.add(path);
    } else if (after === null) removed.push(path);
    else if (after !== before) changed.push(path);
  }
  const arrived = new Set<string>();
  for (const path of appeared)
    if (!(path in kept) && !(path in stays) && (now[path] ?? null) !== null)
      (!made || made.has(path) ? created : arrived).add(path);
  return {
    changed: changed.sort(),
    removed: removed.sort(),
    created: [...created].sort(),
    moved: Object.fromEntries(Object.entries(stays).sort(([a], [b]) => a.localeCompare(b))),
    ...(arrived.size ? { arrived: [...arrived].sort() } : {}),
  };
}

/**
 * The copy as the change ended: what it changed, removed, created and moved; only the texts of the files it changed,
 * removed or moved are kept (the rest of what it copied to be safe is dropped), and the hash of every changed, created
 * and moved file after it. `now` — the texts now (`null` — gone; `bin:…` — not a text) of the kept, appeared and
 * moved paths; `made` — what the change says it made (see `backupResult`); `frontmatter` — reads a note's properties,
 * so each changed row note records the properties the change touched (`props`).
 */
export function finishedBackup(
  b: BackupFile,
  now: Readonly<Record<string, string | null>>,
  appeared: Iterable<string>,
  made?: ReadonlySet<string>,
  frontmatter?: FrontmatterOf,
): BackupFile {
  const result = backupResult(b.kept, now, appeared, b.moved, made);
  const kept: Record<string, string | null> = {};
  for (const path of [...result.changed, ...result.removed, ...Object.values(result.moved)]) {
    const text = b.kept[path];
    if (typeof text === 'string') kept[path] = text;
  }
  const after: Record<string, string> = {};
  // An arrived file's hash too: the data check tells one left as it came from one rewritten after it with no copy.
  for (const path of [
    ...result.changed,
    ...result.created,
    ...Object.keys(result.moved),
    ...(result.arrived ?? []),
  ]) {
    const text = now[path];
    if (typeof text === 'string') after[path] = textHash(text);
  }
  const props: Record<string, Record<string, PropChange>> = {};
  if (frontmatter)
    for (const path of result.changed) {
      const before = kept[path];
      const text = now[path];
      if (!path.endsWith('.md') || typeof before !== 'string' || typeof text !== 'string') continue;
      // Properties not readable before or after: what the change touched is not known — none is recorded.
      const was = frontmatter(before);
      const is = frontmatter(text);
      if (!was || !is) continue;
      const touched = propChanges(was, is);
      if (Object.keys(touched).length) props[path] = touched;
    }
  const { arrived, ...rest } = result;
  // The operations named only for the notes the copy still keeps: a write refused leaves no text to come back from.
  const ops = b.ops ? Object.fromEntries(Object.entries(b.ops).filter(([path]) => path in kept)) : {};
  const out: BackupFile = {
    ...b,
    ...rest,
    kept,
    after,
    done: true,
    ...(arrived?.length ? { arrived } : {}),
    ...(Object.keys(props).length ? { props } : {}),
  };
  if (Object.keys(ops).length) out.ops = ops;
  else delete out.ops;
  return out;
}

/** One value as text with its keys in order: two values are the same when these are. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    isObject(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  ) ?? 'undefined';

/** The same frontmatter value: equal as data, the order of an object's keys aside. */
export const sameValue = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** The properties whose value differs between two frontmatters, with both values (a missing one — not there). */
export function propChanges(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): Record<string, PropChange> {
  const out: Record<string, PropChange> = {};
  for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const had = Object.hasOwn(before, key);
    const has = Object.hasOwn(after, key);
    if (had && has && sameValue(before[key], after[key])) continue;
    out[key] = { ...(had ? { before: before[key] } : {}), ...(has ? { after: after[key] } : {}) };
  }
  return out;
}

/** The touched properties a note now still holds as the change left them: these may be taken back. */
export function restorableKeys(
  changes: Readonly<Record<string, PropChange>>,
  current: Readonly<Record<string, unknown>>,
): string[] {
  return Object.keys(changes)
    .filter((key) => {
      const change = changes[key]!;
      const has = Object.hasOwn(current, key);
      return 'after' in change ? has && sameValue(current[key], change.after) : !has;
    })
    .sort();
}

/**
 * Takes the change back in a note's frontmatter (`fm`, changed in place): each of `keys` that still holds the value
 * the change left gets its value before, or goes when the change added it. Returns how many were taken back.
 */
export function restoreProps(
  fm: Record<string, unknown>,
  changes: Readonly<Record<string, PropChange>>,
  keys: readonly string[],
): number {
  const still = new Set(restorableKeys(changes, fm));
  let n = 0;
  for (const key of keys) {
    const change = changes[key];
    if (!change || !still.has(key)) continue;
    if ('before' in change) fm[key] = change.before;
    else delete fm[key];
    n++;
  }
  return n;
}

export interface RestorePlan {
  /** Files written back with their kept text (made again when gone). */
  write: { path: string; text: string }[];
  /** Files the change made that are still there as it left them: to the trash. */
  trash: string[];
  /** Files the change moved, back to their place (`from` — where they are now); `text` — written there after. */
  move: { from: string; to: string; text?: string }[];
  /** Files changed, made or deleted since the change: left as they are, and named to the person. */
  later: string[];
  /**
   * Row notes edited since the change in which some property the change touched still holds what it left: those
   * properties are taken back, the rest of the note stays — named as partly restored (recheck of 03.11, r3).
   */
  partial?: { path: string; keys: string[] }[];
  /** Files a person or Sync put in the change's folders while it ran (not made by it): left, and named. */
  arrived?: string[];
  /* 
                                                                                                                    
                                                                                                                  
                                                                                                                       
                                                                                                                     
                                                             
   */
  keptBases?: { dir: string; name?: string; kept: string[]; foreign: string[] }[];
  /**
   * The copy cannot tell later edits (an earlier build's, or a change that was interrupted): what differs is written
   * back, later edits of those files included — the window says so.
   */
  blind: boolean;
}

/* 
                                                                                                                     
                                                                                                                     
                                                                                                        
 */
export function leaveReadOnly(plan: RestorePlan, readOnly: (baseId: string) => boolean): RestorePlan {
  const held = (path: string): boolean => {
    const baseId = locate(path)?.baseId;
    return !!baseId && readOnly(baseId);
  };
  const left: string[] = [];
  const keep = <T>(items: readonly T[], paths: (item: T) => string[], named: (item: T) => string): T[] =>
    items.filter((item) => {
      if (!paths(item).some(held)) return true;
      left.push(named(item));
      return false;
    });
  const write = keep(
    plan.write,
    (w) => [w.path],
    (w) => w.path,
  );
  const trash = keep(
    plan.trash,
    (p) => [p],
    (p) => p,
  );
  const move = keep(
    plan.move,
    (m) => [m.from, m.to],
    (m) => m.from,
  );
  const partial =
    plan.partial &&
    keep(
      plan.partial,
      (p) => [p.path],
      (p) => p.path,
    );
  if (!left.length) return plan;
  return {
    ...plan,
    write,
    trash,
    move,
    ...(partial ? { partial } : {}),
    later: [...new Set([...plan.later, ...left])].sort(),
  };
}

/** The folders of the bases a copy made (its `base.json` among the made files): `restorePlan` needs what is in them now. */
export function madeBaseDirs(b: BackupFile): string[] {
  const dirs = new Set<string>();
  for (const path of [...b.created, ...Object.keys(b.kept).filter((p) => b.kept[p] === null)]) {
    const at = locate(path);
    if (at?.kind === 'json') dirs.add(path.slice(0, -'/base.json'.length));
  }
  return [...dirs].sort();
}

/* 
                                                                                                                      
                                                                    
 */
export function partTarget(path: string): string | null {
  const at = path.lastIndexOf('/');
  const m = /^\.(.+)\.[0-9a-f]{8}\.part$/.exec(path.slice(at + 1));
  return m ? `${path.slice(0, at + 1)}${m[1]}` : null;
}

/** The base's name in a `base.json` text, if it reads. */
function baseName(text: string | null): string | null {
  try {
    const name: unknown = text ? (JSON.parse(text) as { name?: unknown }).name : null;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

/* 
                                                                                                                   
                                                                             
 */
function migratingAgain(text: string | null): string | null {
  try {
    const data: unknown = text ? JSON.parse(text) : null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    if (obj.migrating === true || obj.migrateAgain === true || typeof obj.migratedFrom !== 'string')
      return null;
    return `${JSON.stringify({ ...obj, migrateAgain: true }, null, 2)}\n`;
  } catch {
    return null;
  }
}

/**
 * A `base.json` text written back by «Restore» without `migrating` when it carries `migrateAgain` (fifth round, M2): a
 * copy taken while the move into a kept base was resumed holds both marks, and `migrating` would hide the base, with
 * the person's rows, until the next build — which plans it by `migrateAgain` anyway. Other texts as they are.
 */
function shownAgain(path: string, text: string): string {
  if (locate(path)?.kind !== 'json') return text;
  try {
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return text;
    const obj = data as Record<string, unknown>;
    if (obj.migrating !== true || obj.migrateAgain !== true) return text;
    const { migrating: _, ...rest } = obj;
    return `${JSON.stringify(rest, null, 2)}\n`;
  } catch {
    return text;
  }
}

/** The files that make a base a base: `base.json`, its fields, its `.base` files and row page tabs. */
const SKELETON = new Set(['json', 'schema', 'base', 'tab']);

/** The directory a structural file belongs to, for keeping a base when a file in it must stay. */
export function backupSkeletonDir(path: string): string | null {
  const at = locate(path);
  return at && SKELETON.has(at.kind) ? basePaths(at.baseId).dir : null;
}

/**
 * How «Restore from a copy» takes the change back: the files it changed are written back and the ones it removed made
 * again; the ones it created go to the trash. Only while each file is as the change left it — one the person (or Sync)
 * changed since is left and listed in `later`; a row note among them still gets back the properties the change
 * touched that hold what it left (`partial`, read with `frontmatter`). `now` — the current texts (`null` — gone) of
 * `backupPaths`. `present` — every file now in the folders of `madeBaseDirs`: a base the change made keeps its
 * `base.json`, fields and `.base` while anything else stays in its folder (`keptBases`); without `present` nothing is
 * known of those folders, and every such base is kept. `commented` — files the change made that a journal names in a line
 * written after the copy began (a comment of the person on a row): left and named like files changed since.
 * `editedViews` are native view buffers that differ from disk and must stay in place.
 */
export function restorePlan(
  b: BackupFile,
  now: Readonly<Record<string, string | null>>,
  frontmatter?: FrontmatterOf,
  present?: readonly string[],
  commented?: readonly string[],
  editedViews?: ReadonlySet<string>,
): RestorePlan {
  let write: { path: string; text: string }[] = [];
  const partial: { path: string; keys: string[] }[] = [];
  const trash = new Set<string>();
  const later = new Set<string>();
  const move: { from: string; to: string; text?: string }[] = [];
  const cur = (path: string): string | null => now[path] ?? null;
  const blind = !b.done || !b.after;
  const origins = new Set(Object.values(b.moved));
  for (const [from, to] of Object.entries(b.moved)) {
    const text = cur(from);
    const hash = b.after?.[from];
    // Gone since, its old place taken since, or edited since: left as it is.
    if (text === null) later.add(from);
    else if (editedViews?.has(to)) {
      later.add(to);
      later.add(from);
    } else if (cur(to) !== null) later.add(to);
    else if (editedViews?.has(from) || (hash !== undefined && textHash(text) !== hash)) later.add(from);
    else {
      const before = b.kept[to];
      move.push(typeof before === 'string' && before !== text ? { from, to, text: before } : { from, to });
    }
  }
  if (!b.done) {
    // Interrupted: nothing is listed, every kept text that differs goes back.
    for (const [path, before] of Object.entries(b.kept)) {
      if (origins.has(path) || path in b.moved) continue;
      const after = cur(path);
      if (before === null) {
        if (after !== null) trash.add(path);
      } else if (after !== before) write.push({ path, text: before });
    }
  } else if (!b.after) {
    for (const path of [...b.changed, ...b.removed]) {
      const before = b.kept[path];
      if (typeof before === 'string' && cur(path) !== before) write.push({ path, text: before });
    }
    for (const path of b.created) if (cur(path) !== null) trash.add(path);
  } else {
    const after = b.after;
    for (const path of b.changed) {
      const before = b.kept[path];
      const text = cur(path);
      if (typeof before !== 'string' || text === before) continue;
      if (text !== null && textHash(text) === after[path]) write.push({ path, text: before });
      else {
        const changes = b.props?.[path];
        const fm = text !== null && changes && frontmatter ? frontmatter(text) : null;
        const keys = fm && changes ? restorableKeys(changes, fm) : [];
        if (keys.length) partial.push({ path, keys });
        else later.add(path);
      }
    }
    for (const path of b.removed) {
      const before = b.kept[path];
      const text = cur(path);
      if (typeof before !== 'string' || text === before) continue;
      if (text === null) write.push({ path, text: before });
      else later.add(path);
    }
    for (const path of b.created) {
      const text = cur(path);
      if (text === null) continue;
      if (after[path] !== undefined && textHash(text) === after[path]) trash.add(path);
      else later.add(path);
    }
  }
  //                                                                                                                
  //                                                              
  for (const path of commented ?? []) if (trash.delete(path)) later.add(path);
  if (editedViews?.size) {
    for (const path of editedViews) if (trash.delete(path)) later.add(path);
    write = write.filter(({ path }) => {
      if (!editedViews.has(path)) return true;
      later.add(path);
      return false;
    });
  }
  // A base the change made stays a base while its folder keeps anything the restore leaves (S2-1).
  const keptBases: { dir: string; name?: string; kept: string[]; foreign: string[] }[] = [];
  const made = new Set(b.created);
  for (const path of Object.keys(b.kept)) if (b.kept[path] === null) made.add(path);
  //                                                                                                                  
  //                                                                                                                 
  //                                                                                                                
  //                                                                                                               
  const madeHere = (path: string): boolean => {
    if (made.has(path)) return true;
    const target = partTarget(path);
    return !!target && made.has(target);
  };
  // The temporary file of a copy the change was making (`.<name>.<random>.part`): its own, half-written — to the trash.
  for (const path of present ?? []) if (partTarget(path) && madeHere(path)) trash.add(path);
  for (const dir of madeBaseDirs(b)) {
    const inside = (path: string) => path.startsWith(`${dir}/`);
    const skeleton = [...trash].filter((path) => inside(path) && backupSkeletonDir(path) === dir);
    if (!skeleton.length) continue;
    const away = new Set(move.map((m) => m.from));
    // What stays and keeps the base: a file the change did not make, or one it made that was changed since. A file it
    // made and the restore leaves only because it cannot tell (a picture of an interrupted copy) keeps no base.
    const stays = present
      ? [
          ...new Set([
            ...present.filter(
              (path) =>
                inside(path) &&
                !trash.has(path) &&
                !away.has(path) &&
                // A temporary file of the transfer, of another run too, is half-written and nobody's: it keeps no
                // base and is not named (fifth round, M3); it goes with the base.
                !partTarget(path) &&
                (!madeHere(path) || later.has(path)),
            ),
            ...write.map((w) => w.path).filter(inside),
            ...move.map((m) => m.to).filter(inside),
          ]),
        ]
      : null;
    if (stays && !stays.length) {
      for (const path of present ?? []) if (inside(path) && partTarget(path)) trash.add(path);
      continue;
    }
    for (const path of skeleton) trash.delete(path);
    const foreign = (stays ?? [])
      .filter((path) => !madeHere(path) && !(b.arrived ?? []).includes(path))
      .sort();
    const json = `${dir}/base.json`;
    const name = baseName(cur(json));
    keptBases.push({ dir, ...(name ? { name } : {}), kept: skeleton.sort(), foreign });
    for (const path of foreign) later.add(path);
    // A base the prototype move made, kept: it is marked to be moved into again, so the next build that may move
    // does it in place and the prototype's rows come back (K1); without the mark the move takes the folder as done.
    // Not `migrating`: that hides the base, and the person's rows with it, until the next build (F3).
    if (b.kind === 'prototype') {
      const again = migratingAgain(cur(json));
      if (again) write.push({ path: json, text: again });
    }
  }
  const arrived = (b.arrived ?? []).filter((path) => cur(path) !== null && !trash.has(path));
  return {
    write: write
      .map((w) => ({ path: w.path, text: shownAgain(w.path, w.text) }))
      .sort((x, y) => x.path.localeCompare(y.path)),
    trash: [...trash].sort(),
    move: move.sort((x, y) => x.from.localeCompare(y.from)),
    later: [...later].sort(),
    blind,
    ...(partial.length ? { partial: partial.sort((x, y) => x.path.localeCompare(y.path)) } : {}),
    ...(arrived.length ? { arrived: arrived.sort() } : {}),
    ...(keptBases.length ? { keptBases } : {}),
  };
}

/** Kinds whose copy may keep notes outside the data folder: they rewrite links in the person's notes. */
const NOTES_OUTSIDE = new Set(['adopt', 'prototype', 'restore']);
const TEXT_EXT = /\.(md|json|base)$/i;

/* 
                                                                                                                  
                                                                                                                  
                                                                                                                
                                                                                                                   
                                                                                                                       
                             
 */
export function unsafePaths(b: BackupFile, configDir: string): string[] {
  const config = configDir.replace(/^\/+|\/+$/g, '');
  const data = `${JOURNAL_DIR}/`;
  const bad = new Set<string>();
  const plain = (path: string): boolean =>
    !!path &&
    !path.includes('\\') &&
    !/^[a-z]:/i.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '..' && !part.startsWith('.')) &&
    !(config && (path === config || path.startsWith(`${config}/`))) &&
    !path.startsWith(`${BACKUP_DIR}/`) &&
    !path.startsWith(`${AGENT_BACKUP_DIR}/`);
  const inData = (path: string): boolean => path.startsWith(data);
  const text = (path: string): boolean =>
    TEXT_EXT.test(path) && (inData(path) || !path.endsWith('.md') || NOTES_OUTSIDE.has(b.kind));
  for (const [path, before] of Object.entries(b.kept))
    if (!plain(path) || !text(path) || (before === null && !inData(path))) bad.add(path);
  for (const path of [...b.changed, ...b.removed]) if (!plain(path) || !text(path)) bad.add(path);
  for (const path of b.created) if (!plain(path) || !inData(path)) bad.add(path);
  // Only named, never touched: still a plain path the window can show.
  for (const path of b.arrived ?? []) if (!plain(path)) bad.add(path);
  // Properties are taken back only in a changed row note.
  for (const path of Object.keys(b.props ?? {}))
    if (!b.changed.includes(path) || !path.endsWith('.md')) bad.add(path);
  //                                                                                                                    
  //                                                                                                 
  for (const [now, before] of Object.entries(b.moved)) {
    if (!plain(now)) bad.add(now);
    if (!plain(before)) bad.add(before);
    if (!inData(now) && !inData(before)) bad.add(now).add(before);
    else if (!inData(now) && !text(now)) bad.add(now);
    else if (!inData(before) && !text(before)) bad.add(before);
  }
  return [...bad].sort();
}

/** The folders a restore touches, for the window: each file's folder once (`/` — the vault's root). */
export function planFolders(plan: RestorePlan): string[] {
  const dirs = new Set<string>();
  const dir = (path: string) => path.split('/').slice(0, -1).join('/') || '/';
  for (const { path } of plan.write) dirs.add(dir(path));
  for (const path of plan.trash) dirs.add(dir(path));
  for (const { from, to } of plan.move) dirs.add(dir(from)).add(dir(to));
  for (const { path } of plan.partial ?? []) dirs.add(dir(path));
  return [...dirs].sort();
}

/** Every path the copy speaks of: what «Restore» reads now and what the copy made before it keeps. */
export function backupPaths(b: BackupFile): string[] {
  return [
    ...new Set([
      ...Object.keys(b.kept),
      ...b.changed,
      ...b.removed,
      ...b.created,
      ...Object.keys(b.moved),
      ...Object.values(b.moved),
      ...(b.arrived ?? []),
    ]),
  ].sort();
}

/*                                                                          */
export const KEEP_DAYS = 30;
/** Beyond those days, this many of the newest copies are kept still. */
export const KEEP_NEWEST = 20;

/* 
                                                                                                                      
                                                                                                                    
                                                                                                    
 */
export const AGENT_KINDS: ReadonlySet<string> = new Set([AGENT_TEXT_KIND]);

/** The copies in the order the restore window lists them: the owner's first, then the agents' text copies. */
export function restoreOrder<T extends { backup: Pick<BackupFile, 'kind'> }>(entries: readonly T[]): T[] {
  return [
    ...entries.filter((e) => !AGENT_KINDS.has(e.backup.kind)),
    ...entries.filter((e) => AGENT_KINDS.has(e.backup.kind)),
  ];
}

/* 
                                                                                                                   
                                                                                                                     
                                                                                 
                                                                                                                     
                                                                                                                  
                                                                                                    
 */
export function prunable(
  copies: readonly { path: string; backup: BackupFile }[],
  now: Date,
  keep: ReadonlySet<string> = new Set(),
): string[] {
  const since = now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  const held = new Set<string>();
  for (const { path, backup } of copies)
    if (backup.holds) {
      held.add(path);
      if (backup.holds.copy) held.add(backup.holds.copy);
    }
  const dated = copies
    .map((c) => ({ ...c, time: Date.parse(c.backup.made) }))
    .filter((c) => Number.isFinite(c.time))
    .sort((a, b) => b.time - a.time || b.path.localeCompare(a.path));
  const agents = dated.filter((c) => AGENT_KINDS.has(c.backup.kind));
  const owners = dated.filter((c) => !AGENT_KINDS.has(c.backup.kind));
  return [...owners.slice(KEEP_NEWEST), ...agents.slice(KEEP_NEWEST)]
    .filter(({ path, backup, time }) => time < since && backup.done && !held.has(path) && !keep.has(path))
    .map((c) => c.path)
    .sort();
}
