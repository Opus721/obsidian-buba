//                                                                                                         
//                                                                                                         
// options matched to a template's by their group and meaning (template names change language, Notion's do
// not), priorities p0–p5, dates as the owner's wall clock, rich text and page text as Markdown. The tool
//                                                                                           
import { strings } from '../i18n/dict/bases.ts';
import { newBackup, type BackupFile } from './backup.ts';
import { TRACKER_TEMPLATES, type BaseInfo, type TemplateKind } from './base.ts';
import {
  propName,
  STAMP_PROPS,
  type FieldSchema,
  type FieldType,
  type NumberFormat,
  type SelectOption,
  type StampType,
} from './fields.ts';
import { seededId } from './ids.ts';
import { fileLink, linkLabel, rowLink } from './links.ts';
import { safeName } from './paths.ts';
import { parsePriority, type Priority } from './status.ts';
import type { StatusGroup, StatusKind } from './status-group.ts';

// ---------- Notion shapes (only what is read) ----------

export interface NotionRich {
  type?: string;
  plain_text: string;
  href?: string | null;
  annotations?: Partial<Record<'bold' | 'italic' | 'strikethrough' | 'underline' | 'code', boolean>>;
  mention?: {
    type: string;
    page?: { id: string };
    database?: { id: string };
    date?: NotionDate;
    user?: { id: string; name?: string };
  };
  equation?: { expression: string };
}

export interface NotionDate {
  start: string;
  end?: string | null;
}

export interface NotionOption {
  name: string;
  color?: string;
}

export interface NotionStatusSchema {
  options: (NotionOption & { id: string })[];
  groups: { name: string; option_ids: string[] }[];
}

export interface NotionBlock {
  id: string;
  type: string;
  has_children?: boolean;
  children?: NotionBlock[];
  [type: string]: unknown;
}

// ---------- ids ----------

/*                                                                                                  */
export const notionTime = (iso: string | undefined | null): number => {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? ms : 0;
};

/**
 * The Buba id of a thing that came from Notion: the same for the same Notion id on every run, so a second run
 * writes the same files instead of second copies; its time part is the Notion creation time, so rows still sort
 * by creation.
 */
export const notionId = (kind: string, notionKey: string, created?: string | null): string =>
  seededId(notionTime(created), `notion:${kind}:${notionKey.replace(/-/g, '')}`);

// ---------- colors, groups, meanings ----------

const COLORS: Record<string, string> = {
  default: 'default',
  gray: 'gray',
  brown: 'brown',
  orange: 'orange',
  yellow: 'yellow',
  green: 'green',
  blue: 'blue',
  purple: 'purple',
  pink: 'pink',
  red: 'red',
};

/** A Notion option color as a Buba one: the same names (C9); background colors fold in. */
export function notionColor(color: string | undefined): string {
  return COLORS[(color ?? 'default').replace(/_background$/, '')] ?? 'gray';
}

/** Notion's status groups: To-do, In progress, Complete. */
export function notionGroup(name: string): StatusGroup {
  const n = name.toLowerCase();
  if (n.includes('complete') || n === 'done') return 'done';
  if (n.includes('progress')) return 'progress';
  return 'todo';
}

type Meaning = 'done' | 'progress' | 'cancelled' | 'waiting' | 'todo' | 'backlog';
const MEANING_KEYS: Record<Meaning, string> = {
  done: 'meaningDone',
  progress: 'meaningProgress',
  cancelled: 'meaningCancelled',
  waiting: 'meaningWaiting',
  todo: 'meaningTodo',
  backlog: 'meaningBacklog',
};

/** What an option name says, in any language of the dictionary (data has no language); the first that fits. */
export function meaningOf(name: string): Meaning | null {
  for (const m of ['cancelled', 'done', 'backlog', 'waiting', 'todo', 'progress'] as const) {
    const words = Object.values(strings)
      .map((d) => (d as Partial<Record<string, unknown>>)[MEANING_KEYS[m]])
      .filter((w): w is string => typeof w === 'string' && !!w)
      .join('|');
    if (words && new RegExp(words, 'i').test(name)) return m;
  }
  return null;
}

/** Status options of a Notion status property: its options in its groups, cancelled and backlog by name. */
export function notionStatusOptions(schema: NotionStatusSchema): SelectOption[] {
  const groupOf = new Map<string, StatusGroup>();
  for (const g of schema.groups) for (const id of g.option_ids) groupOf.set(id, notionGroup(g.name));
  return STATUS_ORDER.flatMap((group) =>
    schema.options
      .filter((o) => (groupOf.get(o.id) ?? 'todo') === group)
      .map((o) => {
        const out: SelectOption = { name: o.name, color: notionColor(o.color), group };
        const m = meaningOf(o.name);
        const kind: StatusKind | undefined =
          group === 'done' && m === 'cancelled'
            ? 'cancelled'
            : group === 'todo' && m === 'backlog'
              ? 'backlog'
              : undefined;
        if (kind) out.kind = kind;
        return out;
      }),
  );
}
const STATUS_ORDER: StatusGroup[] = ['todo', 'progress', 'done'];

/** A Notion status or select whose every option is a priority (p0–p5, U/H/M/L): a Buba priority field. */
export function isPriorityOptions(options: readonly NotionOption[]): boolean {
  return options.length > 0 && options.every((o) => parsePriority(o.name) !== null);
}

/** A stored priority (`urgent`…`low`) of a Notion value: p0 → urgent, p2 → high, p3 → medium, p5 → low. */
export const notionPriority = (name: string | null | undefined): Priority | null =>
  name ? parsePriority(name) : null;

// ---------- matching options to a template's ----------

export interface OptionMatch {
  /** Notion option name → the option name the value gets. */
  map: Record<string, string>;
  /** Notion options with no counterpart, added to the field as they were (their own group and color). */
  added: SelectOption[];
}

const fold = (s: string) => s.trim().toLocaleLowerCase();
/** The «look» of a status option that has to agree for two options to be one: group, kind, waiting. */
const look = (o: SelectOption) => {
  const m = meaningOf(o.name);
  return `${o.group ?? 'todo'}:${o.kind ?? ''}:${m === 'waiting' ? 'w' : ''}`;
};

/* 
                                                                                                          
                                                                                                        
                                                                                                           
                                                                                                             
                                                                                                             
                                                                                                      
 */
export function matchStatus(
  notion: readonly SelectOption[],
  template: readonly SelectOption[],
  used?: ReadonlySet<string>,
): OptionMatch {
  const map: Record<string, string> = {};
  const added: SelectOption[] = [];
  const undone = (list: readonly SelectOption[]) => list.filter((o) => o.group !== 'done');
  const done = (list: readonly SelectOption[]) =>
    list.filter((o) => o.group === 'done' && o.kind !== 'cancelled');
  for (const n of notion) {
    const same = template.find((t) => fold(t.name) === fold(n.name));
    if (same) {
      map[n.name] = same.name;
      continue;
    }
    const m = meaningOf(n.name);
    if (m === 'waiting') {
      const w = template.find((t) => meaningOf(t.name) === 'waiting');
      if (w) {
        map[n.name] = w.name;
        continue;
      }
    }
    const nu = undone(notion);
    const tu = undone(template);
    if (n.group !== 'done' && nu.length === 1 && tu.length === 1) {
      map[n.name] = tu[0]!.name;
      continue;
    }
    const nd = done(notion);
    const td = done(template);
    if (n.group === 'done' && n.kind !== 'cancelled' && nd.length === 1 && td.length === 1) {
      map[n.name] = td[0]!.name;
      continue;
    }
    // Same group and look, and the Notion name says just that group («Todo», «In Progress»); a name that says
    // something else or nothing («In Review») is kept as its own option.
    const plain =
      m ===
      (n.group === 'done'
        ? n.kind === 'cancelled'
          ? 'cancelled'
          : 'done'
        : n.group === 'progress'
          ? 'progress'
          : n.kind === 'backlog'
            ? 'backlog'
            : 'todo');
    const twin = plain ? template.find((t) => look(t) === look(n)) : undefined;
    if (twin) {
      map[n.name] = twin.name;
      continue;
    }
    map[n.name] = n.name;
    // An option no transferred row holds is not added: it would only stand in the list (review 8, R8-8).
    if (!used || used.has(n.name)) added.push({ ...n });
  }
  return { map, added };
}

/**
 * Select options of Notion matched to a template's by the labels of the template in every language: Notion's
 * «Needed» is the template's `tplNeeded`, whatever language the template was made in. Unmatched ones are added.
 */
export function matchSelect(
  notion: readonly SelectOption[],
  template: readonly SelectOption[],
  keys: readonly string[],
  used?: ReadonlySet<string>,
): OptionMatch {
  const map: Record<string, string> = {};
  const added: SelectOption[] = [];
  for (const n of notion) {
    const same = template.find((t) => fold(t.name) === fold(n.name));
    let hit = same?.name;
    if (!hit)
      for (const [i, key] of keys.entries()) {
        const labels = Object.values(strings).map((d) => (d as Partial<Record<string, unknown>>)[key]);
        if (labels.some((l) => typeof l === 'string' && fold(l) === fold(n.name)) && template[i])
          hit = template[i].name;
      }
    if (hit) map[n.name] = hit;
    else {
      if (!used || used.has(n.name)) added.push({ ...n });
      map[n.name] = n.name;
    }
  }
  return { map, added };
}

// ---------- field types ----------

/** The Buba type of a Notion property type; `null` — not a field (title, Notion's bookkeeping, buttons). */
export function notionFieldType(type: string, options?: readonly NotionOption[]): FieldType | null {
  switch (type) {
    case 'rich_text':
      return 'text';
    case 'email':
      return 'email';
    case 'phone_number':
      return 'phone';
    case 'number':
    case 'unique_id':
      return 'number';
    case 'select':
      return options && isPriorityOptions(options) ? 'priority' : 'select';
    case 'status':
      return options && isPriorityOptions(options) ? 'priority' : 'status';
    case 'multi_select':
    case 'people':
      return type === 'people' ? 'select' : 'multi';
    case 'date':
      return 'date';
    case 'checkbox':
      return 'checkbox';
    case 'url':
      return 'url';
    case 'files':
      return 'files';
    case 'relation':
      return 'relation';
    case 'rollup':
      return 'rollup';
    case 'formula':
      return 'formula';
    default:
      return null;
  }
}

/**
 * «Created time» and «Last edited time» of Notion (G22): a field «Created» or «Last edited» of Buba, read-only, over
 * the row's own stamp — not a date field, whose value a person could change. `null` for every other type («Created
 * by» and «Last edited by» are not transferred: `buba-created-by` is the module's, of the device that made the row).
 */
export function notionStampType(type: string): StampType | null {
  if (type === 'created_time') return 'created';
  if (type === 'last_edited_time') return 'edited';
  return null;
}

/**
 * The stamp field of a base for a Notion property (G22): its key is the row's own stamp, its label the Notion name;
 * one of each type in a base — two sources of one base, or a second property of the type, take the same field.
 */
export function notionStampField(id: string, type: StampType, name: string): FieldSchema {
  return { id, prop: STAMP_PROPS[type], type, label: name };
}

/**
 * The stamps of a row from its Notion page, as Notion has them (G22): `buba-created` the page's creation time,
 * `buba-edited` its last edit — the times the owner saw in Notion, not the time of the transfer. A time Notion did
 * not give (or no date) is left out: «unknown» reads as «Created» or the time in the row's id. An edit before the
 * creation (clocks of an import) is left out too.
 */
export function notionStamps(page: { created_time?: string | null; last_edited_time?: string | null }): {
  'buba-created'?: string;
  'buba-edited'?: string;
} {
  const out: { 'buba-created'?: string; 'buba-edited'?: string } = {};
  const made = notionTime(page.created_time);
  const edited = notionTime(page.last_edited_time);
  if (made > 0) out['buba-created'] = new Date(made).toISOString();
  if (edited > 0 && edited >= made) out['buba-edited'] = new Date(edited).toISOString();
  return out;
}

/** Number format of a Notion number property. */
export function notionNumberFormat(format: string | undefined): NumberFormat | undefined {
  if (format === 'ruble') return 'rub';
  if (format === 'dollar') return 'usd';
  if (format === 'euro') return 'eur';
  if (format === 'percent') return 'percent';
  return undefined;
}

/** Notion rollup functions Buba has (core/bases/rollup.ts); `null` — none. */
export function notionRollup(fn: string): import('./fields.ts').RollupFn | null {
  const table: Record<string, import('./fields.ts').RollupFn> = {
    show_original: 'original',
    show_unique: 'unique',
    count: 'count',
    count_all: 'count',
    count_values: 'countValues',
    count_unique_values: 'countUnique',
    unique: 'countUnique',
    sum: 'sum',
    average: 'average',
    min: 'min',
    max: 'max',
    earliest_date: 'earliest',
    latest_date: 'latest',
    percent_checked: 'percentChecked',
    percent_per_group: 'percentGroup',
  };
  return table[fn] ?? null;
}

// ---------- values ----------

/**
 * A Notion date as Obsidian writes one: `2026-10-30`, or `2026-10-30T10:00` in the wall clock of the owner. A time
 * with an offset keeps the clock it was written in; a UTC time moves to `offsetMinutes` (Moscow by default).
 */
export function notionDateValue(iso: string | undefined | null, offsetMinutes = 180): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(iso);
  if (!m) return null;
  if (m[3] && m[3] !== 'Z') return `${m[1]}T${m[2]}`;
  const ms = Date.parse(m[3] ? iso : `${iso}Z`) + offsetMinutes * 60_000;
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 16);
}

/** Where a link to a Notion page goes: a row or page of Buba, or nothing (not transferred). */
export interface LinkTarget {
  /** Vault path without `.md` for a page or a note; a row id for a row. */
  path: string;
  title: string;
  row?: boolean;
}

export interface TextContext {
  /** The Buba target of a Notion page id (with or without dashes). */
  page(id: string): LinkTarget | null;
  /** Owner's names of Notion users by id. */
  user?(id: string): string | null;
  offsetMinutes?: number;
}

const linkTo = (target: LinkTarget, label?: string): string =>
  target.row
    ? rowLink(target.path, label ?? target.title)
    : fileLink(`${target.path}.md`, label ?? target.title);

/**
 * Markdown escape of plain text: only what would turn into markup here. An underscore inside a word is no
 * emphasis in Markdown, so `file_name` stays as written.
 */
export const escapeMd = (s: string): string => s.replace(/([*`\\]|~~|\[\[|\]\])/g, '\\$1');

/** Notion rich text as Markdown: bold, italic, strikethrough, code, links, mentions of pages as Obsidian links. */
export function richToMarkdown(rich: readonly NotionRich[] | undefined, ctx: TextContext): string {
  let out = '';
  for (const r of rich ?? []) {
    if (r.type === 'mention' && r.mention) {
      const m = r.mention;
      const pageId = m.page?.id ?? m.database?.id;
      if (pageId) {
        const target = ctx.page(pageId);
        out += target ? linkTo(target) : escapeMd(r.plain_text);
        continue;
      }
      if (m.date) {
        const a = notionDateValue(m.date.start, ctx.offsetMinutes);
        const b = notionDateValue(m.date.end ?? null, ctx.offsetMinutes);
        out += a ? (b ? `${a} → ${b}` : a) : r.plain_text;
        continue;
      }
      if (m.user) {
        out += `@${ctx.user?.(m.user.id) ?? r.plain_text.replace(/^@/, '')}`;
        continue;
      }
      out += escapeMd(r.plain_text);
      continue;
    }
    if (r.type === 'equation' && r.equation) {
      out += `$${r.equation.expression}$`;
      continue;
    }
    const a = r.annotations ?? {};
    let text = a.code ? r.plain_text : escapeMd(r.plain_text);
    if (!text) continue;
    // Markup goes around the words, not around the spaces at the ends: `** word**` is not bold in Markdown.
    const lead = /^\s*/.exec(text)![0];
    const trail = /\s*$/.exec(text.slice(lead.length))![0];
    let core = text.slice(lead.length, text.length - trail.length);
    if (core) {
      if (a.code) core = `\`${core.replace(/`/g, 'ˋ')}\``;
      if (a.bold) core = `**${core}**`;
      if (a.italic) core = `*${core}*`;
      if (a.strikethrough) core = `~~${core}~~`;
      const href = r.href ?? null;
      if (href) {
        const target = notionPageOf(href, ctx);
        // A link inside Notion to a page not transferred (`/<id>`) stays a web link to Notion, not a dead path.
        const web = href.startsWith('/') ? `https://www.notion.so${href}` : href;
        core = target ? linkTo(target, linkLabel(r.plain_text)) : `[${core}](${web.replace(/\)/g, '%29')})`;
      }
    }
    text = lead + core + trail;
    out += text;
  }
  return out;
}

/** A Notion page id in a link (`/p/<id>`, `notion.so/<slug>-<id>`, `/<id>`), as a Buba target. */
function notionPageOf(href: string, ctx: TextContext): LinkTarget | null {
  const m =
    /(?:notion\.so|notion\.site|app\.notion\.com|^)\/(?:[^/?#]*\/)*(?:[^/?#]*-)?([0-9a-f]{32})(?:[?#]|$)/i.exec(
      href,
    );
  return m ? ctx.page(m[1]!) : null;
}

/** Plain text of rich text (titles, select-like texts). */
export const plainOf = (rich: readonly NotionRich[] | undefined): string =>
  (rich ?? []).map((r) => r.plain_text).join('');

// ---------- blocks ----------

export interface BlockContext extends TextContext {
  /** The vault path of a downloaded file of a block (image, file, pdf, video, audio), or `null`. */
  file(blockId: string): { path: string; name: string } | null;
  /** The embed of a base made of a Notion database (child_database block), or `null` when not transferred. */
  database(id: string): string[] | null;
  /**
   * The line in place of a database not transferred, by its title: says it was there and why (review 8, R8-7);
   * absent — the bare title.
   */
  missingDatabase?(id: string, title: string): string;
}

/**
 * A page's blocks as Markdown. Lists nest by indent; to-dos are tasks; a toggle is a folded callout; columns
 * follow each other; a table is a Markdown table; files are embeds of the downloaded copies; child pages are
 * links; child databases are embeds of their bases. A block Buba has nothing for keeps its text.
 */
export function blocksToMarkdown(blocks: readonly NotionBlock[], ctx: BlockContext): string {
  const lines: string[] = [];
  render(blocks, ctx, '', lines);
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const LIST = new Set(['bulleted_list_item', 'numbered_list_item', 'to_do']);

function render(blocks: readonly NotionBlock[], ctx: BlockContext, indent: string, out: string[]): void {
  let prevList = false;
  for (const block of blocks) {
    const data = (block[block.type] ?? {}) as Record<string, unknown>;
    const rich = data.rich_text as NotionRich[] | undefined;
    const text = richToMarkdown(rich, ctx);
    const isList = LIST.has(block.type);
    if (!isList && prevList && !indent) out.push('');
    prevList = isList;
    const kids = block.children ?? [];
    const sub = (prefix: string) => render(kids, ctx, prefix, out);
    const para = (line: string) => {
      out.push(indent + line);
      if (!indent) out.push('');
    };
    switch (block.type) {
      case 'paragraph':
        para(text);
        // A Markdown paragraph has no nesting marker. Indenting its children would turn them into code.
        if (kids.length) sub(indent);
        break;
      case 'heading_1':
      case 'heading_2':
      case 'heading_3': {
        const level = Number(block.type.slice(-1));
        if (data.is_toggleable && kids.length) {
          out.push(`${indent}> [!note]- ${text}`);
          const inner: string[] = [];
          render(kids, ctx, '', inner);
          for (const l of inner) out.push(`${indent}> ${l}`.trimEnd());
          out.push('');
        } else {
          para(`${'#'.repeat(level)} ${text}`);
          if (kids.length) sub(indent);
        }
        break;
      }
      case 'bulleted_list_item':
        out.push(`${indent}- ${text}`);
        sub(indent + '    ');
        break;
      case 'numbered_list_item':
        out.push(`${indent}1. ${text}`);
        sub(indent + '    ');
        break;
      case 'to_do':
        out.push(`${indent}- [${data.checked ? 'x' : ' '}] ${text}`);
        sub(indent + '    ');
        break;
      case 'quote':
      case 'callout':
      case 'toggle': {
        const head =
          block.type === 'quote'
            ? `> ${text}`
            : block.type === 'toggle'
              ? `> [!note]- ${text}`
              : `> [!note] ${calloutIcon(data)}${text}`.replace(/\s+$/, '');
        out.push(indent + head);
        for (const l of quoted(kids, ctx)) out.push(`${indent}> ${l}`.trimEnd());
        if (!indent) out.push('');
        break;
      }
      case 'code': {
        const lang = typeof data.language === 'string' && data.language !== 'plain text' ? data.language : '';
        out.push(`${indent}\`\`\`${lang}`);
        for (const l of plainOf(rich).split('\n')) out.push(indent + l);
        out.push(`${indent}\`\`\``);
        if (!indent) out.push('');
        break;
      }
      case 'divider':
        para('---');
        break;
      case 'equation':
        para(`$$${String((data as { expression?: string }).expression ?? '')}$$`);
        break;
      case 'image':
      case 'file':
      case 'pdf':
      case 'video':
      case 'audio': {
        const local = ctx.file(block.id);
        const caption = richToMarkdown(data.caption as NotionRich[] | undefined, ctx);
        // An embed without a label: `![[a.png|300]]` would read a numeric name as a width.
        if (local) para(`![[${local.path}]]`);
        else {
          const ext = (data.external as { url?: string } | undefined)?.url;
          if (ext) para(block.type === 'image' ? `![](${ext})` : `[${caption || ext}](${ext})`);
        }
        if (caption) para(caption);
        break;
      }
      case 'bookmark':
      case 'embed':
      case 'link_preview': {
        const url = str(data.url);
        const caption = richToMarkdown(data.caption as NotionRich[] | undefined, ctx);
        if (url) para(`[${caption || url}](${url})`);
        break;
      }
      case 'child_page': {
        const target = ctx.page(block.id);
        para(target ? linkTo(target) : escapeMd(str(data.title)));
        break;
      }
      case 'link_to_page': {
        const id = (data.page_id ?? data.database_id) as string | undefined;
        const target = id ? ctx.page(id) : null;
        if (target) para(linkTo(target));
        break;
      }
      case 'child_database': {
        const embeds = ctx.database(block.id);
        if (embeds?.length) for (const e of embeds) para(e);
        else para(ctx.missingDatabase?.(block.id, str(data.title)) ?? escapeMd(str(data.title)));
        break;
      }
      case 'table': {
        const rows = kids.filter((k) => k.type === 'table_row');
        rows.forEach((row, i) => {
          const cells = ((row.table_row as { cells?: NotionRich[][] })?.cells ?? []).map((c) =>
            richToMarkdown(c, ctx).replace(/\|/g, '\\|').replace(/\n/g, ' '),
          );
          out.push(`${indent}| ${cells.join(' | ')} |`);
          if (i === 0) out.push(`${indent}|${cells.map(() => ' --- ').join('|')}|`);
        });
        if (!indent) out.push('');
        break;
      }
      case 'column_list':
      case 'column':
      case 'synced_block':
        render(kids, ctx, indent, out);
        break;
      case 'table_of_contents':
      case 'breadcrumb':
      case 'unsupported':
        break;
      default:
        if (text) para(text);
        if (kids.length) sub(indent);
    }
  }
  if (prevList && !indent) out.push('');
}

/** Lines of child blocks for a quote or callout, without the blank lines at the end. */
function quoted(kids: readonly NotionBlock[], ctx: BlockContext): string[] {
  const inner: string[] = [];
  render(kids, ctx, '', inner);
  while (inner.length && !inner[inner.length - 1]!.trim()) inner.pop();
  return inner;
}

/** A text field of Notion data: strings and numbers as they are, anything else empty. */
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

function calloutIcon(data: Record<string, unknown>): string {
  const icon = data.icon as { type?: string; emoji?: string } | undefined;
  return icon?.type === 'emoji' && icon.emoji ? `${icon.emoji} ` : '';
}

/** The text of a block for quoting it beside a comment on it: one line, at most `max` characters. */
export function blockExcerpt(block: NotionBlock, max = 80): string {
  const data = (block[block.type] ?? {}) as Record<string, unknown>;
  const text = plainOf(data.rich_text as NotionRich[] | undefined)
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// ---------- comments ----------

export interface NotionComment {
  id: string;
  created_time: string;
  rich_text: NotionRich[];
  created_by?: { id: string };
  attachments?: unknown[];
}

/**
 * A Notion comment as the text of a Buba comment: its Markdown, the quoted block it was left on, its author
 * when not the owner, and the names of its attachments (the files themselves go to the row's folder).
 */
export function commentText(
  comment: NotionComment,
  ctx: TextContext,
  extra: { quote?: string; author?: string | null; files?: string[] } = {},
): string {
  const parts: string[] = [];
  if (extra.quote) parts.push(`«${extra.quote}»`);
  const body = richToMarkdown(comment.rich_text, ctx).trim();
  parts.push(extra.author ? `${extra.author}: ${body}` : body);
  for (const f of extra.files ?? []) parts.push(f);
  return parts.filter(Boolean).join('\n');
}

// ---------- YAML ----------

/**
 * YAML of plain data, as the files of a base hold it: block style, every string double-quoted (a JSON string is a
 * YAML string), keys quoted when they are not plain words. Enough for `.base` files and frontmatter.
 */
export function toYaml(value: unknown, indent = ''): string {
  if (Array.isArray(value)) {
    if (!value.length) return `${indent}[]`;
    return value
      .map((item) => {
        if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item as object).length) {
          const inner = toYaml(item, `${indent}  `).split('\n');
          return `${indent}- ${inner[0]!.trimStart()}\n${inner.slice(1).join('\n')}`.replace(/\n$/, '');
        }
        return `${indent}- ${scalar(item, indent)}`;
      })
      .join('\n');
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (!entries.length) return `${indent}{}`;
    return entries
      .map(([k, v]) => {
        const key = /^[A-Za-z_][\w.-]*$/.test(k) ? k : JSON.stringify(k);
        if (v && typeof v === 'object' && (Array.isArray(v) ? v.length : Object.keys(v).length))
          return `${indent}${key}:\n${toYaml(v, `${indent}  `)}`;
        return `${indent}${key}: ${scalar(v, indent)}`;
      })
      .join('\n');
  }
  return `${indent}${scalar(value, indent)}`;
}

function scalar(v: unknown, _indent: string): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return '[]';
  if (typeof v === 'object') return '{}';
  return JSON.stringify(typeof v === 'string' ? v : str(v));
}

/** A row note: frontmatter of `fm` and the text. */
export function noteText(fm: Record<string, unknown>, body: string): string {
  const yaml = toYaml(fm);
  return `---\n${yaml}\n---\n${body ? `${body}\n` : ''}`;
}

// ---------- resolved discussions ----------

/** A comment of a discussion Notion's API does not give (a resolved one), as the Notion connector prints it. */
export interface ConnectorComment {
  id: string;
  /** ISO time. */
  at: string;
  /** Notion user id of the author. */
  user: string | null;
  text: string;
  /** Pictures attached: the connector gives their count, not the files. */
  images: number;
  resolved: boolean;
  /** «page» — on the page; otherwise on a block of its text. */
  context: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescapeXml = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (ENTITIES[e] ?? whole),
  );

/**
 * Comments of the `<discussions>` text the Notion connector returns (`get-comments` with resolved ones): the
 * API leaves resolved discussions out, the connector does not. Markup becomes Markdown: line breaks, bold, code,
 * mentions as their text.
 */
export function parseDiscussions(xml: string): ConnectorComment[] {
  const out: ConnectorComment[] = [];
  const attr = (tag: string, name: string) =>
    new RegExp(String.raw`\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
  for (const d of xml.matchAll(/<discussion\b([^>]*)>([\s\S]*?)<\/discussion>/g)) {
    const head = d[1]!;
    const resolved = attr(head, 'resolved') === 'true';
    const context = attr(head, 'context') ?? 'page';
    for (const c of d[2]!.matchAll(/<comment\b([^>]*)>([\s\S]*?)<\/comment>/g)) {
      const tag = c[1]!;
      const id = attr(tag, 'id');
      const at = attr(tag, 'datetime');
      if (!id || !at || !Number.isFinite(Date.parse(at))) continue;
      const user = /user:\/\/([0-9a-f-]+)/i.exec(attr(tag, 'user-url') ?? '')?.[1]?.replace(/-/g, '') ?? null;
      const text = unescapeXml(
        c[2]!
          .replace(/<br\s*\/?>/g, '\n')
          .replace(/<\/?b>/g, '**')
          .replace(/<\/?code>/g, '`')
          .replace(/<mention\b[^>]*>([\s\S]*?)<\/mention>/g, '$1')
          .replace(/<[^>]+>/g, ''),
      ).trim();
      out.push({
        id,
        at: new Date(Date.parse(at)).toISOString(),
        user,
        text,
        images: Number(attr(tag, 'image-attached-count') ?? 0) || 0,
        resolved,
        context,
      });
    }
  }
  return out;
}
// ---------- writing into a vault ----------

/* 
                                                                                                                 
                                                                                                                 
                                                                                       
 */
export const pathKey = (path: string): string =>
  path
    .split('/')
    .map((s) =>
      s
        .normalize('NFC')
        // NTFS compares names by upper case («ς» and «σ» are one «Σ»), macOS by folding: both, so no two names one
        // system keeps as one file get two keys (recheck 03.11, W5).
        .toLowerCase()
        .toUpperCase()
        .normalize('NFC')
        .replace(/[. ]+$/, ''),
    )
    .join('/');

/**
 * `text` cut to `points` code points and `bytes` bytes of UTF-8, never inside a surrogate pair (recheck 03.11, W4):
 * a lone half is written as «�» on disk, and the planned path is not the file's name then. Every system keeps a name
 * part within 255 bytes (W3); the caps leave room for « 12» and a temporary `.<name>.<8 hex>.part`.
 */
export function cutName(text: string, points: number, bytes: number): string {
  const chars = [...text].slice(0, points);
  while (chars.length && new TextEncoder().encode(chars.join('')).length > bytes) chars.pop();
  return chars.join('');
}

/* 
                                                                                                                      
                                                                                                                    
                                          
 */
export function freePath(
  taken: Set<string>,
  dir: string,
  stem: string,
  ext: string,
  onDisk?: (path: string) => boolean,
): string {
  const used = (path: string) => taken.has(pathKey(path)) || !!onDisk?.(path);
  let path = `${dir}/${stem}${ext}`;
  for (let i = 2; used(path); i++) path = `${dir}/${stem} ${i}${ext}`;
  taken.add(pathKey(path));
  return path;
}

/** A file extension kept from a name in Notion: a dot and up to ten letters or digits (S3-2). */
export const FILE_EXT = /^\.[A-Za-z0-9]{1,10}$/;

/** Names Windows keeps for devices, with any extension: `CON`, `NUL.txt`, `com1`, `LPT²` (Win32 reads ¹²³ as digits)… */
const RESERVED = /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i;

/** Whether Windows takes a name part for a device (`CON`, `aux.md`): the part up to its first dot, spaces trimmed. */
export const reservedName = (part: string): boolean => RESERVED.test(part.split('.')[0]!.trim());

/**
 * The longest name part a run writes, in UTF-8 bytes: 255 (ext4, NTFS by UTF-16 units is never less) less room for
 * the hidden temp name `.<name>.<8 hex>.part` a copy goes through (recheck of 04.11, W3).
 */
export const PART_BYTES = 255 - 15;

/* 
                                                                                                                
                                                                                                                  
                                                                                                                   
                                                                                                            
 */
export function windowsBadPaths(paths: Iterable<string>): string[] {
  const utf8 = new TextEncoder();
  const bad = (part: string) =>
    /[<>:"\\|?*]/.test(part) ||
    [...part].some((c) => c.charCodeAt(0) < 0x20) ||
    /[. ]$/.test(part) ||
    reservedName(part) ||
    utf8.encode(part).length > PART_BYTES;
  return [...paths].filter((path) => path.split('/').some(bad)).sort();
}

/** What a run writes: the planned files not on disk yet; those already there are kept as they are. */
export interface TransferWrites<D> {
  write: [path: string, data: D][];
  kept: string[];
}

/**
 * The files of the plan to write: only those not on disk. A file already there — a row, a field, a view, a page,
 * a downloaded file — is what Buba holds now, the owner's edits in it, and a run never rewrites it; there is no
 * deletion at all (review 8, R8-2). Two planned paths that would be one file on disk are a bug of the plan:
 * thrown, before anything is written (R8-1).
 */
export function transferWrites<D>(
  planned: ReadonlyMap<string, D>,
  onDisk: (path: string) => boolean,
): TransferWrites<D> {
  const keys = new Map<string, string>();
  for (const path of planned.keys()) {
    const had = keys.get(pathKey(path));
    if (had) throw new Error(`one file on disk for two paths of the plan: ${had} and ${path}`);
    keys.set(pathKey(path), path);
  }
  const out: TransferWrites<D> = { write: [], kept: [] };
  for (const [path, data] of planned) {
    if (onDisk(path)) out.kept.push(path);
    else out.write.push([path, data]);
  }
  return out;
}

/** A line of a comments journal, as far as telling lines apart goes. */
export interface JournalLine {
  op: string;
  id: string;
}

/**
 * Lines of a journal to append to the text already there: those whose `op` and `id` it does not hold yet. Lines
 * there are never changed or dropped: a second run adds the comments Notion has got since, nothing else.
 */
export function journalAdditions<L extends JournalLine>(existing: string, lines: readonly L[]): L[] {
  const have = new Set<string>();
  for (const raw of existing.split('\n')) {
    if (!raw.trim()) continue;
    try {
      const l = JSON.parse(raw) as Partial<JournalLine>;
      if (typeof l.op === 'string' && typeof l.id === 'string') have.add(`${l.op}:${l.id}`);
    } catch {
      // A line cut by an unfinished write is no line of the journal: nothing to compare with.
    }
  }
  return lines.filter((l) => !have.has(`${l.op}:${l.id}`));
}

/** What a vault already holds of a transfer and of the tracker, from its `base.json` files. */
export interface VaultState {
  /** Bases a transfer made: marked `importedFrom: notion`, or (made before the mark) with an id of the plan. */
  transferred: BaseInfo[];
  /** The tracker the transfer made, by template. */
  ownTracker: Partial<Record<TemplateKind, BaseInfo>>;
  /** A tracker made in Buba (a template of «New base»): the oldest of each kind, as quick add takes it. */
  ownerTracker: Partial<Record<TemplateKind, BaseInfo>>;
}

/** The mark of a base the transfer made, in its `base.json`; every later write of Buba keeps it (unknown key). */
export const TRANSFER_MARK = { importedFrom: 'notion' } as const;

export function vaultState(bases: readonly BaseInfo[], planned: ReadonlySet<string>): VaultState {
  const ours = (b: BaseInfo) => b.extra?.importedFrom === TRANSFER_MARK.importedFrom || planned.has(b.id);
  const sorted = [...bases].sort((a, b) => (a.created ?? '').localeCompare(b.created ?? ''));
  const state: VaultState = { transferred: [], ownTracker: {}, ownerTracker: {} };
  for (const b of sorted) {
    if (ours(b)) state.transferred.push(b);
    const side = ours(b) ? state.ownTracker : state.ownerTracker;
    if (b.template && !side[b.template]) side[b.template] = b;
  }
  return state;
}

/**
 * Why a run is refused, before anything is written; `null` — it may go. A second run never deletes or rewrites
 * what was made in Buba after the transfer (review 8, R8-2): with a transfer there (its bases or its comments
 * journal) it goes only with `addMissing`, which writes what is not there yet. A tracker made in Buba gets no
 * second one beside it (R8-4): the run goes only with `intoTracker`, which puts the rows into that one.
 */
export function transferRefusal(
  state: VaultState,
  journal: boolean,
  opts: { addMissing: boolean; intoTracker: boolean; withoutTracker?: boolean },
): 'transferred' | 'tracker' | null {
  if ((state.transferred.length || journal) && !opts.addMissing) return 'transferred';
  if (trackerKinds(state, opts.withoutTracker).into.length && !opts.intoTracker) return 'tracker';
  return null;
}

/**
 * Which bases of the tracker a run makes and which it puts rows into: a kind the transfer made is its own (made
 * again with the same ids, so nothing new); a kind made only in Buba is the owner's, rows go there; the rest are
 * made. A whole tracker of the transfer wins over one the owner made beside it later.
 */
export function trackerKinds(
  state: VaultState,
  withoutTracker = false,
): { make: TemplateKind[]; into: TemplateKind[] } {
  const make: TemplateKind[] = [];
  const into: TemplateKind[] = [];
  // Without the tracker (E12: the tracker module takes its four Notion sources itself) none is made or filled.
  if (withoutTracker) return { make, into };
  for (const kind of TRACKER_TEMPLATES)
    (state.ownerTracker[kind] && !state.ownTracker[kind] ? into : make).push(kind);
  return { make, into };
}

/** Roles of the tracker's fields that Notion properties go to. */
export type TrackerRole =
  'status' | 'priority' | 'due' | 'assignee' | 'attention' | 'project' | 'parent' | 'area';

/** A field named as a dictionary key says in any language: the tracker may have been made in another one. */
const namedAs = (field: FieldSchema, key: string): boolean => {
  const names = new Set(
    Object.values(strings)
      .map((d) => (d as Partial<Record<string, unknown>>)[key])
      .filter((w): w is string => typeof w === 'string' && !!w)
      .map((w) => fold(safeName(w, 'field'))),
  );
  return names.has(fold(propName(field.prop))) || (!!field.label && names.has(fold(field.label)));
};

/* 
                                                                                                              
                                                                                                              
                                                                                                      
 */
export function trackerFields(
  kind: TemplateKind,
  info: Pick<BaseInfo, 'subitems'>,
  fields: readonly FieldSchema[],
  targets: { projects?: string; areas?: string },
): Partial<Record<TrackerRole, FieldSchema>> {
  const out: Partial<Record<TrackerRole, FieldSchema>> = {};
  const status = fields.find((f) => f.type === 'status');
  if (status) out.status = status;
  if (kind === 'areas') return out;
  const priority = fields.find((f) => f.type === 'priority');
  if (priority) out.priority = priority;
  const dates = fields.filter((f) => f.type === 'date');
  const repeat = fields.find((f) => f.type === 'repeat' && f.dateField);
  const due = dates.find((f) => namedAs(f, 'tplDue')) ?? dates.find((f) => f.prop === repeat?.dateField);
  if (due) out.due = due;
  const assignee = fields.find((f) => f.type === 'select' && namedAs(f, 'tplAssignee'));
  if (assignee) out.assignee = assignee;
  const link = (target?: string) =>
    target ? fields.find((f) => f.type === 'relation' && !f.reverseOf && f.target === target) : undefined;
  if (kind === 'tasks') {
    const attention = fields.find((f) => f.type === 'select' && namedAs(f, 'tplAttention'));
    if (attention) out.attention = attention;
    const project = link(targets.projects);
    if (project) out.project = project;
    const parent = fields.find((f) => f.id === info.subitems && f.type === 'relation');
    if (parent) out.parent = parent;
  } else {
    const area = link(targets.areas);
    if (area) out.area = area;
  }
  return out;
}

const CURRENCY: Record<string, string> = {
  dollar: '$',
  canadian_dollar: 'CA$',
  australian_dollar: 'A$',
  singapore_dollar: 'S$',
  hong_kong_dollar: 'HK$',
  new_zealand_dollar: 'NZ$',
  euro: '€',
  pound: '£',
  yen: '¥',
  yuan: 'CN¥',
  rupee: '₹',
  won: '₩',
  real: 'R$',
  lira: '₺',
  franc: 'CHF',
  krona: 'kr',
  zloty: 'zł',
  shekel: '₪',
};

/* 
                                                                                                             
                                                                                                                
                                                                        
 */
export function notionCurrency(format: string | undefined): string | null {
  if (!format || notionNumberFormat(format) || /^number/.test(format)) return null;
  return CURRENCY[format] ?? format.replace(/_/g, ' ');
}

// ---------- the tracker module (E12) ----------

/**
 * Whether the tracker module is on in a vault: `trackerEnabled: true` in Buba's `data.json` (its text, `null` — no
 * file), as the module reads its switch; anything else is off.
 */
export function trackerEnabledIn(dataJson: string | null): boolean {
  if (!dataJson) return false;
  try {
    const data: unknown = JSON.parse(dataJson);
    return (
      !!data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      (data as Record<string, unknown>).trackerEnabled === true
    );
  } catch {
    return false;
  }
}

/**
 * Whether a run leaves the tracker's four Notion sources (tasks, project tasks, projects, areas) to the tracker
 * module (E12; tracker migration §5.4): `--without-tracker` says so; with the tracker on in the vault it is the
 * default, and `--with-tracker` takes them into Bases anyway.
 */
export function skipsTracker(
  flags: { withoutTracker: boolean; withTracker: boolean },
  trackerOn: boolean,
): boolean {
  if (flags.withoutTracker) return true;
  if (flags.withTracker) return false;
  return trackerOn;
}

// ---------- people ----------

/**
 * The type of a field of the vault's people (D-4) for a Notion people property: a select of people, or a
 * multi-select when a row of the pull holds several (`most` — the most people one row holds).
 */
export const notionPeopleType = (most: number): 'select' | 'multi' => (most > 1 ? 'multi' : 'select');

/** The kind of a person of the vault for a Notion user: a bot (an integration, Notion Calendar) is an agent. */
export const notionPersonKind = (type: string | undefined): 'person' | 'agent' =>
  type === 'bot' ? 'agent' : 'person';

/**
 * The value of a people field from the names a Notion people property holds, none lost (G10): all of them in a
 * multi-select; in a select the first, the others in `more` (the transfer writes them into a second field named
 * after the first with a «more» suffix, as a date's end goes into its own «end» field). A name twice is taken once.
 */
export function peopleValue(
  names: readonly string[],
  type: 'select' | 'multi',
): { value: string | string[] | null; more: string[] } {
  const all: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (name && !all.some((n) => n.toLocaleLowerCase() === name.toLocaleLowerCase())) all.push(name);
  }
  if (!all.length) return { value: null, more: [] };
  if (type === 'multi') return { value: all, more: [] };
  return { value: all[0]!, more: all.slice(1) };
}

// ---------- the copy before writing (data safety) ----------

/** The kind of the transfer's copy among the module's copies (`__buba-data/backup/`). */
export const TRANSFER_BACKUP_KIND = 'notion';

/** Files «Restore from a copy» reads as text (platform/bases/backup.ts `TEXT`); others it tells by size and time. */
export const backupText = (path: string): boolean => /\.(md|json|base)$/i.test(path);

/**
 * The copy of a run in the module's own format (core/bases/backup.ts), so «Restore from a copy» in Buba takes the
 * run back. Written before the first write: the text before of every file the run changes, and every text file it
 * makes as «was not there» (`null`) — a run cut off midway is restored too (the restore of an unfinished copy
 * trashes those and writes the changed ones back).
 */
export function transferBackupStart(
  label: string,
  build: string,
  made: Date,
  changed: Readonly<Record<string, string>>,
  created: readonly string[],
): BackupFile {
  const copy = newBackup(TRANSFER_BACKUP_KIND, label, build, made);
  for (const path of created) if (backupText(path)) copy.kept[path] = null;
  // Every file it is to make, texts and the rest (pull files, journals), so «Restore» of a run cut off midway knows them
  // as its own and keeps no base for them (recheck 03.11, K2).
  copy.created = [...created].sort();
  for (const [path, text] of Object.entries(changed)) copy.kept[path] = text;
  return copy;
}

/**
 * The copy as the run ended: the files it changed (their text before kept) and made, with the hash of each as the
 * run left it (`after`: `textHash` of a text; of `bin:<size>:<mtime>` for a file the restore does not read as text —
 * pictures, journals), so the restore trashes what the run made and leaves what was edited since.
 */
export function transferBackupEnd(
  copy: BackupFile,
  changed: readonly string[],
  created: readonly string[],
  after: Readonly<Record<string, string>>,
): BackupFile {
  const kept: Record<string, string | null> = {};
  for (const path of changed) {
    const text = copy.kept[path];
    if (typeof text === 'string') kept[path] = text;
  }
  return {
    ...copy,
    kept,
    changed: [...changed].sort(),
    removed: [],
    created: [...created].sort(),
    after: { ...after },
    done: true,
  };
}
