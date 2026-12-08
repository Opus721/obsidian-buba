//                                                                                        
// `__buba-data/bases/<baseId>/schema/<fieldId>.json`, so that Sync, which keeps the last write of a non-Markdown
// file, never loses an edit of another field made on a second device. A schema file keeps keys this build does
// not know, so an older build rewriting a field written by a newer one loses nothing.
import { readMilestoneField, type MilestoneField } from './milestone-schema.ts';
import { CURRENCY_IDS, DECIMALS_MAX, type CurrencyId } from './currency.ts';
import { OPTION_COLORS, optionColorName } from './colors.ts';
import { DATE_STYLES, TIME_STYLES, type DateStyle, type TimeStyle } from './dates.ts';
import { parseConditions } from './conditional.ts';
import { isStatusGroup, STATUS_GROUPS, type StatusGroup, type StatusKind } from './status-group.ts';
import { strings, t } from '../i18n/dict/bases.ts';
import { t as ts } from '../i18n/dict/bases-stamps.ts';
import { storedUidLabels, t as tr } from '../i18n/dict/bases-roles.ts';
import { isPrefix } from './log/numbers.ts';
import { isMark, type Mark } from '../storage/types.ts';
import { ROW_FORMAT_KEY, STATUS_RECEIPT_KEY } from './row-format.ts';

/*                                                                                 */
export const FIELDS_FORMAT = 3;
export const newerFieldVersion = (version: unknown): boolean =>
  version !== undefined &&
  (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || version > FIELDS_FORMAT);
export const newerField = (
  field: Pick<FieldSchema, 'version' | 'unreadVersion' | 'unreadMilestone' | 'milestone'>,
): boolean =>
  Object.hasOwn(field, 'unreadVersion') ||
  Object.hasOwn(field, 'unreadMilestone') ||
  (!!field.milestone && (FIELDS_FORMAT < 3 || (field.version ?? 1) < 3)) ||
  newerFieldVersion(field.version);

export const FIELD_TYPES = [
  'title',
  'text',
  'number',
  'select',
  'multi',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'files',
  'relation',
  'status',
  'priority',
  'rollup',
  'tags',
  'formula',
  'file',
  'repeat',
  'created',
  'edited',
  'uid',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Types a note property can be given in the field menu. */
export const EDITABLE_TYPES: readonly FieldType[] = [
  'text',
  'number',
  'select',
  'multi',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
  'files',
  'relation',
  'status',
  'priority',
  'rollup',
  'tags',
  'repeat',
];

/*                                                                                                  */
export const DEFAULT_TYPES: readonly FieldType[] = [
  'status',
  'select',
  'multi',
  'priority',
  'checkbox',
  'date',
];

/** Number formats: plain, currencies (rubles; dollars and euros as in Notion, audit 31.10), percent. */
/*                                                                                                           */
export const NUMBER_FORMATS = ['plain', 'percent', ...CURRENCY_IDS] as const;
export type NumberFormat = 'plain' | 'percent' | CurrencyId;

/** Option colors: the palette as in Notion (core/bases/colors.ts), Default first. */
export const COLOR_IDS = OPTION_COLORS;
export type ColorId = (typeof COLOR_IDS)[number];

export interface SelectOption {
  name: string;
  color: string;
  /** Status options: the group the option belongs to (core/bases/status.ts). */
  group?: StatusGroup;
  /** Status options: a "Backlog" look in "Not started", a "Cancelled" look in "Done", as Linear draws them. */
  kind?: StatusKind;
  /** Multi-select options: the name of the option group it is in (`FieldSchema.optionSets`, D-5). */
  set?: string;
  /* 
                                                                                                                 
                                                                                                                   
                                                                                
   */
  extra?: Record<string, unknown>;
}

/* 
                                                                                                                    
                                                                                         
 */
export interface OptionSet {
  name: string;
  one?: true;
  /** Keys and values of a newer build this one does not read, written back (`SelectOption.extra`). */
  extra?: Record<string, unknown>;
}

/* 
                                                                                                                   
                                                                                                                
                                                                                             
 */
export interface Unread {
  type: string;
  keys: Record<string, { raw: unknown; read: unknown }>;
}

/** How rows of a relation's target base are summed up (core/bases/rollup.ts). */
export const ROLLUP_FNS = [
  'original',
  'unique',
  'count',
  'countValues',
  'countUnique',
  'sum',
  'average',
  'min',
  'max',
  'percentChecked',
  'percentGroup',
  'earliest',
  'latest',
] as const;
export type RollupFn = (typeof ROLLUP_FNS)[number];

export interface RollupConfig {
  /** The relation property of this base whose rows are summed up (forward or two-way reverse). */
  relation: string;
  /** The property of the related base that is summed up; the title for counts. */
  prop: string;
  fn: RollupFn;
  /** `percentGroup`: the status group counted ("done": percent done). */
  group?: StatusGroup;
  /* 
                                                                                                                  
                                                                                                     
   */
  only?: string[];
}

/** A condition of a relation filter (which rows the picker offers): the operators of conditional color. */
export interface PickCondition {
  prop: string;
  op: string;
  value?: string | number;
}

/*                                                                              */
export const TITLE_PROP = 'note.title';

export interface FieldSchema {
  /** File name in `schema/`: a permanent id, so a renamed field keeps its file. */
  id: string;
  /** Bases property id: `note.<frontmatter key>` or `formula.<name>`. */
  prop: string;
  type: FieldType;
  /** Label shown in views; the frontmatter key when absent. */
  label?: string;
  /** Own icon of the field: a Lucide id with an optional `:color`. */
  icon?: string;
  /** Options of select and multi-select fields, in their order. */
  options?: SelectOption[];
  /** Multi-select: the groups its options are gathered in, in their order (D-5). */
  optionSets?: OptionSet[];
  /** Relation: id of the target base. */
  target?: string;
  /** Relation: "one" — a single link, a new pick replaces it; absent — any number. */
  limit?: 'one';
  /* 
                                                                                                            
                                                                                                      
   */
  reverseOf?: string;
  /** Typed milestone meaning; still an ordinary relation for storage and native links. */
  milestone?: MilestoneField;
  /** Unknown protected descriptor, preserved verbatim and never writable through a known semantic. */
  unreadMilestone?: unknown;
  /** Relation: properties of the target base shown beside each row in the picker, in this order. */
  pickerProps?: string[];
  /** Row-page presentation of this relation, independent on either side; absent means chips. */
  relationDisplay?: 'chips' | 'count' | 'list';
  /** Relation: the picker offers only rows that meet all of these (e.g. status not "Done"). */
  pickerFilter?: PickCondition[];
  /** Display order and grouping of the related rows. They never reorder the stored links. */
  pickerSort?: string;
  pickerDescending?: true;
  pickerGroup?: string;
  /* 
                                                                                                         
                                                                                                            
                
   */
  default?: string | string[];
  /** Status: drawn as a Linear circle (default) or as a checkbox ("done / not done"). */
  display?: 'circle' | 'checkbox';
  /** Status, priority: the label beside the icon, not only on hover. */
  showLabel?: boolean;
  /* 
                                                                                                               
                                                                                              
   */
  people?: boolean;
  /** Rollup: what it sums up and how. */
  rollup?: RollupConfig;
  /** A percent rollup drawn as a ring with the number (a project's progress on its card) instead of a bar. */
  percentStyle?: 'ring';
  /* 
                                                                                                               
                                                                                                                    
                                                                                                                
   */
  openOnly?: true;
  /** Repeat: the date field a done task moves to its next time (the first date field when absent). */
  dateField?: string;
  format?: NumberFormat;
  /* 
                                                                                                                    
                    
   */
  decimals?: number;
  /** Date field: how the date and its time are shown (core/bases/dates.ts); absent — Buba's settings. */
  dateFormat?: DateStyle;
  timeFormat?: TimeStyle;
  /** Ordinary dates highlight today and tomorrow by default. Overdue is independent. */
  highlightNearDates?: false;
  /**
   * Date field: the note key of its end (core/bases/date-value.ts, E5) — a second date property of the row, set by
   * «End date» in the date window; absent — no row has had an end yet.
   */
  end?: string;
  /**
   * The reverse side of a relation whose "Show in …" was turned off (review 4, NEW-3): the field is kept, out of
   * every list and view, with the column it had in each view (view name → column index), so turning it on again
   * brings the same field back — its id, name, place and the rollups built on it.
   */
  archived?: Record<string, number>;
  /** Keys of a newer build, written back untouched. */
  extra?: Record<string, unknown>;
  /** Values of known keys this build did not read as they came, written back while unchanged (`Unread`). */
  unread?: Unread;
  /*                                                                                                        */
  many?: true;
  /*                                                                                */
  prefix?: string;
  /** «ID»: the letters it had before, newest first: still an address of the rows. */
  prefixPast?: string[];
  /** The format version the schema file was written in (`FIELDS_FORMAT`); absent — 1. */
  version?: number;
  /** Explicit malformed version, preserved as read and always read-only. */
  unreadVersion?: unknown;
  /**
   * A type of a newer build: the field reads as text, and its file is written back with this type and all its keys
   * as they came (`extra`), so an older build on another device does not strip a newer field's options or links.
   */
  rawType?: string;
  /* 
                                                                                                                   
                                                                                          
   */
  fixed?: true;
}

const KNOWN = new Set([
  'id',
  'prop',
  'type',
  'label',
  'icon',
  'options',
  'optionSets',
  'target',
  'format',
  'decimals',
  'dateFormat',
  'timeFormat',
  'highlightNearDates',
  'end',
  'limit',
  'reverseOf',
  'milestone',
  'pickerProps',
  'relationDisplay',
  'pickerFilter',
  'pickerSort',
  'pickerDescending',
  'pickerGroup',
  'default',
  'display',
  'showLabel',
  'people',
  'rollup',
  'archived',
  'percentStyle',
  'openOnly',
  'dateField',
  'prefix',
  'prefixPast',
  'many',
  'version',
]);

export function isFieldType(value: unknown): value is FieldType {
  return (FIELD_TYPES as readonly unknown[]).includes(value);
}

/** Lucide icon of a field type. */
export const TYPE_ICONS: Readonly<Record<FieldType, string>> = {
  title: 'letter-text',
  text: 'align-left',
  number: 'hash',
  select: 'circle-chevron-down',
  multi: 'list',
  date: 'calendar',
  checkbox: 'square-check',
  url: 'link',
  email: 'at-sign',
  phone: 'phone',
  files: 'paperclip',
  relation: 'arrow-up-right',
  status: 'circle',
  priority: 'buba-priority',
  rollup: 'search-check',
  tags: 'tags',
  formula: 'sigma',
  file: 'info',
  repeat: 'repeat',
  created: 'clock-plus',
  edited: 'history',
  uid: 'buba-uid',
};

/** Label of a field type in the current language. */
export function typeLabel(type: FieldType): string {
  switch (type) {
    case 'title':
      return t('typeTitle');
    case 'text':
      return t('typeText');
    case 'number':
      return t('typeNumber');
    case 'select':
      return t('typeSelect');
    case 'multi':
      return t('typeMulti');
    case 'date':
      return t('typeDate');
    case 'checkbox':
      return t('typeCheckbox');
    case 'url':
      return t('typeUrl');
    case 'email':
      return t('typeEmail');
    case 'phone':
      return t('typePhone');
    case 'files':
      return t('typeFiles');
    case 'relation':
      return t('typeRelation');
    case 'status':
      return t('typeStatus');
    case 'priority':
      return t('typePriority');
    case 'rollup':
      return t('typeRollup');
    case 'tags':
      return t('typeTags');
    case 'formula':
      return t('typeFormula');
    case 'file':
      return t('typeFile');
    case 'repeat':
      return t('typeRepeat');
    case 'created':
      return ts('typeCreated');
    case 'edited':
      return ts('typeEdited');
    case 'uid':
      return tr('typeUid');
  }
}

/* 
                                                                                                                
                                                                                                              
                                                                                                      
 */
export type MenuType = FieldType | 'people' | 'mark';

/* 
                                                                                                                      
                                                                                                                  
                                                                                                 
 */
export const MARK_PROP = 'note.buba-mark';

/** Whether the field is a base's «Mark». */
export const isMarkField = (field: Pick<FieldSchema, 'prop' | 'type'> | undefined): boolean =>
  !!field && field.prop === MARK_PROP && field.type === 'select';

/** The option colour of a mark: the palette's own, grey by the options' name for it. */
export const markOptionColor = (mark: Mark): string => (mark === 'grey' ? 'gray' : mark);

/** The mark an option colour stands for; `null` — no mark's colour. */
export function markOfColor(color: string | undefined): Mark | null {
  const mark = color === 'gray' ? 'grey' : color;
  return isMark(mark) ? mark : null;
}
/* 
                                                                                                                  
                                                                                                                   
                                                                     
 */
export const MENU_TYPE_GROUPS: readonly {
  readonly key: 'typesBasic' | 'typesAdvanced';
  readonly types: readonly MenuType[];
}[] = [
  {
    key: 'typesBasic',
    types: [
      'text',
      'number',
      'select',
      'multi',
      'status',
      'priority',
      'date',
      'people',
      'files',
      'checkbox',
      'url',
      'email',
      'phone',
    ],
  },
  { key: 'typesAdvanced', types: ['relation', 'rollup', 'created', 'edited', 'uid', 'mark'] },
];
export const MENU_TYPES: readonly MenuType[] = MENU_TYPE_GROUPS.flatMap((g) => g.types);

/** The type a field shows in the menu: «People» for a select or multi-select of people. */
export const menuType = (f: Pick<FieldSchema, 'type' | 'people'> & { prop?: string }): MenuType =>
  f.prop === MARK_PROP && f.type === 'select'
    ? 'mark'
    : (f.type === 'select' || f.type === 'multi') && f.people
      ? 'people'
      : f.type;

export const menuTypeLabel = (type: MenuType): string =>
  type === 'people' ? t('typePeople') : type === 'mark' ? t('typeMark') : typeLabel(type);

export const menuTypeIcon = (type: MenuType): string =>
  type === 'people' ? 'users' : type === 'mark' ? 'circle' : TYPE_ICONS[type];

/** Label of an option color in the current language. */
export function colorLabel(color: string): string {
  switch (optionColorName(color)) {
    case 'default':
      return t('colorDefault');
    case 'brown':
      return t('colorBrown');
    case 'orange':
      return t('colorOrange');
    case 'yellow':
      return t('colorYellow');
    case 'green':
      return t('colorGreen');
    case 'blue':
      return t('colorBlue');
    case 'purple':
      return t('colorPurple');
    case 'pink':
      return t('colorPink');
    case 'red':
      return t('colorRed');
    case 'gray':
      return t('colorGray');
    default:
      //                                                                                                  
      return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : t('colorGray');
  }
}

/** Frontmatter key of a `note.` property; `null` for formulas and file properties. */
export function noteKey(prop: string): string | null {
  return prop.startsWith('note.') ? prop.slice('note.'.length) : null;
}

/** Name of a property without its `note.`, `formula.` or `file.` prefix. */
export function propName(prop: string): string {
  const dot = prop.indexOf('.');
  return /^(note|formula|file)\./.test(prop) ? prop.slice(dot + 1) : prop;
}

/**
 * The type Obsidian is told for the property of a field (review 6B, R6-1): with none, Obsidian sorts a fresh
 * property as unknown until it restarts and reads its values, so a new tracker's date sorts did nothing.
 * Only types whose sort differs from text; `null` for the rest, for formulas and for computed reverse sides.
 */
export function obsidianType(field: Pick<FieldSchema, 'prop' | 'type' | 'reverseOf'>): string | null {
  if (!noteKey(field.prop) || field.reverseOf) return null;
  switch (field.type) {
    case 'date':
      return 'date';
    case 'number':
    case 'uid':
      return 'number';
    case 'checkbox':
      return 'checkbox';
    default:
      return null;
  }
}

/** A property as Bases writes it in a view: `Status` is `note.Status`. */
export function fullProp(prop: string): string {
  return /^(note|file|formula)\./.test(prop) ? prop : `note.${prop}`;
}

/**
 * What of an item a newer build may have written and this one does not read: keys not in `known`, and the words
 * under `words` keys that this build does not know (`isKnown`); `undefined` when there is none. A value of a known
 * key of the wrong kind (a number for a name, `one: "yes"`) is no newer value but damage: it is dropped, as before.
 */
function newerOf(
  raw: Record<string, unknown>,
  known: readonly string[],
  words: Record<string, (value: unknown) => boolean> = {},
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw))
    if (!known.includes(key)) out[key] = value;
    else if (words[key] && typeof value === 'string' && value && !words[key](value)) out[key] = value;
  return Object.keys(out).length ? out : undefined;
}

/** A word of a newer build under a known key: a string this build does not know. */
const newerWord = (value: unknown, known: readonly unknown[]): value is string =>
  typeof value === 'string' && !!value && !known.includes(value);

/** `written` with the keys of `extra` it does not set: what this build sets wins, the rest comes back as it came. */
function withExtra(
  written: Record<string, unknown>,
  extra: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!extra) return written;
  const out = { ...written };
  for (const [key, value] of Object.entries(extra)) if (!(key in out)) out[key] = value;
  return out;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function cleanOptions(value: unknown): SelectOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: SelectOption[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { name, color, group, kind, set } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !name || out.some((o) => o.name === name)) continue;
    const option: SelectOption = { name, color: typeof color === 'string' && color ? color : 'gray' };
    if (isStatusGroup(group)) option.group = group;
    if (kind === 'backlog' || kind === 'cancelled' || kind === 'inbox') option.kind = kind;
    if (typeof set === 'string' && set.trim()) option.set = set;
    const extra = newerOf(item as Record<string, unknown>, ['name', 'color', 'group', 'kind', 'set'], {
      group: isStatusGroup,
      kind: (v) => v === 'backlog' || v === 'cancelled' || v === 'inbox',
    });
    if (extra) option.extra = extra;
    out.push(option);
  }
  return out;
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function cleanSets(value: unknown): OptionSet[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: OptionSet[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { name, one } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || out.some((x) => x.name === name)) continue;
    const set: OptionSet = one === true ? { name, one: true } : { name };
    const extra = newerOf(item as Record<string, unknown>, ['name', 'one']);
    if (extra) set.extra = extra;
    out.push(set);
  }
  return out.length ? out : undefined;
}

function cleanRollup(value: unknown): RollupConfig | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { relation, prop, fn, group, only } = value as Record<string, unknown>;
  if (!isStr(relation) || !isStr(prop) || !(ROLLUP_FNS as readonly unknown[]).includes(fn)) return undefined;
  const out: RollupConfig = { relation, prop, fn: fn as RollupFn };
  if (isStatusGroup(group)) out.group = group;
  if (Array.isArray(only) && only.length && only.every(isStr)) out.only = [...only];
  return out;
}

function cleanConditions(value: unknown): PickCondition[] | undefined {
  const out = parseConditions(value);
  return out.length ? out : undefined;
}

/** A schema file's JSON to a field, or `null` when it is not one (no id, property or known type). */
export function parseField(raw: unknown): FieldSchema | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.id !== 'string' || !data.id) return null;
  if (typeof data.prop !== 'string' || !/^(note|formula)\../.test(data.prop)) return null;
  if ([`note.${ROW_FORMAT_KEY}`, `note.${STATUS_RECEIPT_KEY}`].includes(data.prop)) return null;
  const field: FieldSchema = {
    id: data.id,
    prop: data.prop,
    type: isFieldType(data.type) ? data.type : 'text',
  };
  if (typeof data.label === 'string' && data.label) field.label = data.label;
  if (typeof data.icon === 'string' && data.icon) field.icon = data.icon;
  if (typeof data.version === 'number' && Number.isSafeInteger(data.version) && data.version >= 1)
    field.version = data.version;
  else if (Object.hasOwn(data, 'version')) field.unreadVersion = structuredClone(data.version);
  // A type this build does not know: everything but the name and icon is kept as it came (data safety).
  if (!isFieldType(data.type)) {
    if (typeof data.type === 'string' && data.type) field.rawType = data.type;
    const raw = Object.fromEntries(
      Object.entries(data).filter(
        ([key]) => !['id', 'prop', 'type', 'label', 'icon', 'version'].includes(key),
      ),
    );
    if (Object.keys(raw).length) field.extra = raw;
    return field;
  }
  if (Object.hasOwn(data, 'milestone')) {
    const marker = readMilestoneField(data.milestone);
    if (marker) field.milestone = marker;
    else field.unreadMilestone = structuredClone(data.milestone);
  }
  const options = cleanOptions(data.options);
  if (options) field.options = options;
  const sets = cleanSets(data.optionSets);
  if (sets) field.optionSets = sets;
  if (typeof data.target === 'string' && data.target) field.target = data.target;
  if (data.limit === 'one') field.limit = 'one';
  if (isStr(data.reverseOf)) field.reverseOf = data.reverseOf;
  if (Array.isArray(data.pickerProps)) {
    const props = data.pickerProps.filter(isStr);
    if (props.length) field.pickerProps = [...new Set(props)];
  }
  if (data.relationDisplay === 'count' || data.relationDisplay === 'list')
    field.relationDisplay = data.relationDisplay;
  const filter = cleanConditions(data.pickerFilter);
  if (filter) field.pickerFilter = filter;
  if (isStr(data.pickerSort)) {
    field.pickerSort = data.pickerSort;
    if (data.pickerDescending === true) field.pickerDescending = true;
  }
  if (isStr(data.pickerGroup)) field.pickerGroup = data.pickerGroup;
  if (isStr(data.default)) field.default = data.default;
  else if (Array.isArray(data.default) && data.default.some(isStr))
    field.default = data.default.filter(isStr);
  if (data.display === 'checkbox') field.display = 'checkbox';
  if (data.showLabel === true) field.showLabel = true;
  if (data.people === true) field.people = true;
  const rollup = cleanRollup(data.rollup);
  if (rollup) field.rollup = rollup;
  if (data.percentStyle === 'ring') field.percentStyle = 'ring';
  if (field.type === 'rollup' && data.openOnly === true) field.openOnly = true;
  if (isStr(data.dateField)) field.dateField = data.dateField;
  if (field.type === 'url' && data.many === true) field.many = true;
  if (field.type === 'uid' && isPrefix(data.prefix)) field.prefix = data.prefix;
  if (field.type === 'uid' && Array.isArray(data.prefixPast)) {
    const past = [...new Set(data.prefixPast.filter(isPrefix))];
    if (past.length) field.prefixPast = past;
  }
  if (data.format !== 'plain' && (NUMBER_FORMATS as readonly unknown[]).includes(data.format))
    field.format = data.format as NumberFormat;
  if (typeof data.decimals === 'number' && Number.isInteger(data.decimals))
    field.decimals = Math.min(DECIMALS_MAX, Math.max(0, data.decimals));
  if (data.dateFormat !== 'default' && (DATE_STYLES as readonly unknown[]).includes(data.dateFormat))
    field.dateFormat = data.dateFormat as DateStyle;
  if (data.timeFormat !== 'default' && (TIME_STYLES as readonly unknown[]).includes(data.timeFormat))
    field.timeFormat = data.timeFormat as TimeStyle;
  if (field.type === 'date' && data.highlightNearDates === false) field.highlightNearDates = false;
  if (field.type === 'date' && isStr(data.end) && data.end.trim()) field.end = data.end;
  if (data.archived && typeof data.archived === 'object' && !Array.isArray(data.archived))
    field.archived = Object.fromEntries(
      Object.entries(data.archived as Record<string, unknown>).filter(
        (e): e is [string, number] => typeof e[1] === 'number' && Number.isInteger(e[1]) && e[1] >= 0,
      ),
    );
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !KNOWN.has(key)));
  if (Object.keys(extra).length) field.extra = extra;
  const unread = unreadOf(data, field);
  if (unread) field.unread = unread;
  return field;
}

/** Words of known keys: a string a newer build may put there that this build does not know. */
const WORDS: Record<string, readonly unknown[]> = {
  format: NUMBER_FORMATS,
  dateFormat: DATE_STYLES,
  timeFormat: TIME_STYLES,
  display: ['circle', 'checkbox'],
  limit: ['one'],
  relationDisplay: ['chips', 'count', 'list'],
  percentStyle: ['ring'],
};
const ROLLUP_KEYS = ['relation', 'prop', 'fn', 'group', 'only'];

/**
 * What a newer build wrote under the field's known keys that this build did not read: a word it does not know (a
 * number format, a rollup function), a key it does not know inside a rollup or a picker condition — with what this
 * build would write there. Damage (a number for a word, a broken list) is not kept: the file is cleaned as before.
 */
function unreadOf(data: Record<string, unknown>, field: FieldSchema): Unread | undefined {
  const written = fieldData(field);
  const keys: Unread['keys'] = {};
  for (const [key, known] of Object.entries(WORDS))
    if (newerWord(data[key], known)) keys[key] = { raw: data[key], read: written[key] };
  const rollup = data.rollup;
  if (rollup && typeof rollup === 'object' && !Array.isArray(rollup)) {
    const r = rollup as Record<string, unknown>;
    const newer =
      newerWord(r.fn, ROLLUP_FNS) ||
      newerWord(r.group, STATUS_GROUPS) ||
      Object.keys(r).some((key) => !ROLLUP_KEYS.includes(key));
    if (newer && isStr(r.relation) && isStr(r.prop)) keys.rollup = { raw: rollup, read: written.rollup };
  }
  if (Array.isArray(data.pickerFilter)) {
    const valid = (data.pickerFilter as unknown[]).filter((c): c is Record<string, unknown> => {
      if (!c || typeof c !== 'object') return false;
      const { prop, op } = c as Record<string, unknown>;
      return isStr(prop) && isStr(op);
    });
    if (valid.some((c) => Object.keys(c).some((key) => !['prop', 'op', 'value'].includes(key))))
      keys.pickerFilter = { raw: valid, read: written.pickerFilter };
  }
  return Object.keys(keys).length ? { type: field.type, keys } : undefined;
}

/** A field as written to its schema file: fixed key order, defaults left out, unknown keys kept. */
export function fieldData(field: FieldSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { id: field.id, prop: field.prop, type: field.rawType ?? field.type };
  if (field.label) out.label = field.label;
  if (field.milestone) out.milestone = { ...field.milestone };
  else if (Object.hasOwn(field, 'unreadMilestone')) out.milestone = structuredClone(field.unreadMilestone);
  if (field.icon) out.icon = field.icon;
  if ((field.type === 'select' || field.type === 'multi') && field.options?.length)
    out.options = field.options.map((o) =>
      withExtra(
        field.type === 'multi' && o.set
          ? { name: o.name, color: o.color, set: o.set }
          : { name: o.name, color: o.color },
        o.extra,
      ),
    );
  if (field.type === 'multi' && field.optionSets?.length)
    out.optionSets = field.optionSets.map((x) =>
      withExtra(x.one ? { name: x.name, one: true } : { name: x.name }, x.extra),
    );
  if (field.type === 'status' && field.options?.length)
    out.options = field.options.map((o) => {
      const opt: Record<string, unknown> = { name: o.name, color: o.color };
      // A group of a newer build stays as it came instead of becoming «Not started».
      if (o.group || !o.extra || !('group' in o.extra)) opt.group = o.group ?? 'todo';
      if (o.kind) opt.kind = o.kind;
      return withExtra(opt, o.extra);
    });
  if (field.type === 'relation') {
    if (field.target) out.target = field.target;
    if (field.relationDisplay && field.relationDisplay !== 'chips')
      out.relationDisplay = field.relationDisplay;
    if (field.limit === 'one') out.limit = 'one';
    if (field.reverseOf) out.reverseOf = field.reverseOf;
    if (field.pickerProps?.length) out.pickerProps = [...field.pickerProps];
    if (field.pickerFilter?.length) out.pickerFilter = field.pickerFilter.map((c) => ({ ...c }));
    if (field.pickerSort) {
      out.pickerSort = field.pickerSort;
      if (field.pickerDescending) out.pickerDescending = true;
    }
    if (field.pickerGroup) out.pickerGroup = field.pickerGroup;
  }
  if (field.type === 'status' && field.display === 'checkbox') out.display = 'checkbox';
  // The default is one value, a multi-select's a list (core/bases/row.ts `defaultValue`).
  const def = field.default;
  if (DEFAULT_TYPES.includes(field.type) && (Array.isArray(def) ? def.length : def))
    out.default = Array.isArray(def) ? [...def] : def;
  if ((field.type === 'status' || field.type === 'priority') && field.showLabel) out.showLabel = true;
  if ((field.type === 'select' || field.type === 'multi') && field.people) out.people = true;
  if (field.type === 'rollup' && field.rollup) out.rollup = { ...field.rollup };
  if (field.type === 'rollup' && field.percentStyle) out.percentStyle = field.percentStyle;
  if (field.type === 'rollup' && field.openOnly) out.openOnly = true;
  if (field.type === 'repeat' && field.dateField) out.dateField = field.dateField;
  if (field.type === 'url' && field.many) out.many = true;
  if (field.type === 'uid' && field.prefix) out.prefix = field.prefix;
  if (field.type === 'uid' && field.prefixPast?.length) out.prefixPast = [...field.prefixPast];
  if (field.format && field.format !== 'plain') out.format = field.format;
  if (field.decimals !== undefined) out.decimals = field.decimals;
  if (isDateLike(field.type) && field.dateFormat && field.dateFormat !== 'default')
    out.dateFormat = field.dateFormat;
  if (isDateLike(field.type) && field.timeFormat && field.timeFormat !== 'default')
    out.timeFormat = field.timeFormat;
  if (field.type === 'date' && field.highlightNearDates === false) out.highlightNearDates = false;
  if (field.type === 'date' && field.end) out.end = field.end;
  if (field.archived) out.archived = { ...field.archived };
  // A value of a newer build this one did not read goes back as it came, while the field is what it was read as.
  if (field.unread && field.unread.type === field.type)
    for (const [key, { raw, read }] of Object.entries(field.unread.keys))
      if (same(out[key], read)) out[key] = raw;
  //                                                                                                              
  const version = Math.max(field.version ?? 1, fieldNeeds(field));
  if (version > 1) out.version = version;
  if (Object.hasOwn(field, 'unreadVersion') && field.version === undefined) out.version = field.unreadVersion;
  return { ...field.extra, ...out };
}

/* 
                                                                                                                      
                                                                                                            
 */
export const fieldNeeds = (
  field: Pick<FieldSchema, 'type' | 'many' | 'milestone' | 'unreadMilestone'>,
): number =>
  field.milestone || Object.hasOwn(field, 'unreadMilestone')
    ? 3
    : field.type === 'uid' || (field.type === 'url' && field.many)
      ? 2
      : 1;

/** What of a fixed field never changes (E3): its type, its key, its relation target and limit. */
export const FIXED_KEYS = ['type', 'prop', 'target', 'limit', 'reverseOf'] as const;

/**
 * A fixed field over the schema file of its property: the file gives the look a person set (name, icon, display…),
 * the module wins on every key it defines, and the field keeps the module's id. By rule, not by the order of ids.
 */
export function mergeFixed(fixed: FieldSchema, file: FieldSchema | undefined): FieldSchema {
  return { ...(file ?? {}), ...fixed, id: fixed.id, fixed: true };
}

/** The first key of a fixed field a save would change (`type`, `prop`, `target`…), or `null`. */
export function fixedChange(fixed: FieldSchema, next: Partial<FieldSchema>): string | null {
  for (const key of FIXED_KEYS) if ((next[key] ?? null) !== (fixed[key] ?? null)) return key;
  return null;
}

/** The JSON text of a schema file. */
export function fieldJson(field: FieldSchema): string {
  return `${JSON.stringify(fieldData(field), null, 2)}\n`;
}

const PALETTE: readonly string[] = [
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'yellow',
  'red',
  'brown',
  'gray',
];

/** Words that give a status option its color, in every language of the dictionary: data has no language. */
function meaningColors(): [RegExp, string][] {
  const out: [RegExp, string][] = [];
  const pairs = [
    ['meaningDone', 'green'],
    ['meaningProgress', 'blue'],
    ['meaningCancelled', 'red'],
    ['meaningWaiting', 'orange'],
    ['meaningTodo', 'gray'],
  ] as const;
  for (const [key, color] of pairs) {
    const words = Object.values(strings)
      .map((dict) => (dict as Partial<Record<string, unknown>>)[key])
      .filter((w): w is string => typeof w === 'string' && !!w);
    out.push([new RegExp(words.join('|'), 'i'), color]);
  }
  return out;
}

/** Color for a new option: by the meaning of a status name, else the first one not used yet. */
export function nextColor(used: readonly SelectOption[], name = ''): string {
  if (name) for (const [re, color] of meaningColors()) if (re.test(name)) return color;
  const taken = new Set(used.map((o) => o.color));
  return PALETTE.find((c) => !taken.has(c)) ?? PALETTE[used.length % PALETTE.length]!;
}

/**
 * The option a select or multi-select picker offers to create for the text typed in its search (as in Notion):
 * the text trimmed; `null` when it is empty or already an option, in any case of letters.
 */
export function optionToCreate(options: readonly SelectOption[], typed: string): string | null {
  const name = typed.trim();
  if (!name) return null;
  const low = name.toLocaleLowerCase();
  return options.some((o) => o.name.toLocaleLowerCase() === low) ? null : name;
}

export function optionsFrom(names: readonly string[]): SelectOption[] {
  const out: SelectOption[] = [];
  for (const name of names)
    if (!out.some((o) => o.name === name)) out.push({ name, color: nextColor(out, name) });
  return out;
}

/** Saved options plus the values met in rows that are not options yet, appended in the order met. */
export function mergeOptions(
  saved: readonly SelectOption[] | undefined,
  seen: readonly string[],
): SelectOption[] {
  const out = [...(saved ?? [])];
  for (const name of seen)
    if (!out.some((o) => o.name === name)) out.push({ name, color: nextColor(out, name) });
  return out;
}

/** Label of a field: its own, else the frontmatter key or formula name. */
export function fieldLabel(
  field: Pick<FieldSchema, 'prop' | 'label'> & Partial<Pick<FieldSchema, 'type'>>,
): string {
  const label = field.label || propName(field.prop);
  // Older Russian schemas keep their original default label and frontmatter key. Only the displayed default
  //                                                                                                   
  const key = propName(field.prop);
  const defaultKey =
    (!field.label && key === 'buba-number') || (label === 'id' && (key === 'id' || key === 'buba-number'));
  return field.type === 'uid' && (storedUidLabels.has(label) || defaultKey) ? tr('roleNumber') : label;
}

/**
 * Types not edited by a click on their value in a list row, a table cell or a card (the title opens the row;
 * computed values have nothing to edit). Views and keys read it from here, so a new computed type joins once.
 */
export const READ_ONLY_TYPES: readonly FieldType[] = [
  'title',
  'formula',
  'file',
  'rollup',
  'created',
  'edited',
  'uid',
];

/**
 * «Created» and «Last edited» (G22): read-only fields over the row's own stamps, never written by a person. Types
 * of their own, not dates: every «first date field» rule (a swipe's «tomorrow», quick add, a repeat) would one day
 * write a date field, and a stamp must never be.
 */
export const STAMP_TYPES = ['created', 'edited'] as const;
export type StampType = (typeof STAMP_TYPES)[number];

export const isStampType = (type: string | undefined): type is StampType =>
  type === 'created' || type === 'edited';

/** The property a stamp field reads: the row key the module writes (core/bases/row.ts). */
export const STAMP_PROPS: Readonly<Record<StampType, string>> = {
  created: 'note.buba-created',
  edited: 'note.buba-edited',
};

/** A date, or a stamp read as one: filters, sorting, groups, summaries and colours treat them alike. */
export const isDateLike = (type: string | undefined): boolean => type === 'date' || isStampType(type);
