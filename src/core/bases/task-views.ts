// Saved task views use role names across bases and stable field IDs within one source.
import { t } from '../i18n/dict/bases.ts';
import { DEFAULT_DATE_LOOK } from '../inspector/date.ts';
import { isRuleOp, opsFor, type Condition } from './conditional.ts';
import { civilToday, formatFieldDate, weekStart, type CivilDate } from './dates.ts';
import { isDateLike, type FieldSchema, type FieldType, type SelectOption } from './fields.ts';
import {
  FILTER_DEPTH,
  FILTER_MAX,
  exprType,
  filterOpsOf,
  isComplete,
  matchFilter,
  ownGroup,
  type FilterGroup,
  type FilterNode,
} from './filter-tree.ts';
import {
  arrangeGroups,
  bucketDate,
  DATE_BUCKETS,
  dateBucket,
  dateBucketLabel,
  datePeriodKey,
  datePeriodLabel,
  datePeriodStart,
  defaultGroupOrder,
  groupRows,
  letterKey,
  NO_VALUE,
  parseGroupPrefs,
  prefsWhileSearching,
  statusGroupKey,
  statusGroupOrder,
  statusGroupSample,
  valueKeys,
  type GroupPrefs,
} from './groups.ts';
import { parseLink } from './links.ts';
import { sortKey, sortRows } from './own-sort.ts';
import { screenList, type ScreenId, type ScreenQuery, type ScreenSection, type TaskFact } from './screens.ts';
import {
  groupLabel,
  isStatusGroup,
  parsePriority,
  priorityLabel,
  statusLook,
  type StatusLook,
} from './status.ts';
import { asList, intlLanguage } from './values.ts';

export type TaskPreset = ScreenId | 'all';
export const TASK_NO_GROUP = 'none';

export interface TaskView {
  id: string;
  preset: TaskPreset;
  name?: string;
  desktop?: string[];
  phone?: string[];
  filters?: Condition[];
  filterTree?: FilterGroup;
  sort?: { prop: string; direction: 'ASC' | 'DESC' };
  group?: string;
  groupPrefs?: Record<string, GroupPrefs>;
  bases?: string[];
  sorts?: NonNullable<TaskView['sort']>[];
  listDensity?: 'compact' | 'medium' | 'spacious';
  listHoverReveal?: boolean;
  phoneTwoLines?: boolean;
  groupLines?: boolean;
  subitemsShow?: 'nested' | 'flat' | 'off';
  subitemsInclude?: 'parents' | 'all' | 'subs';
  listPin?: string | false;
  openIn?: 'page' | 'center';
}

export interface TaskViewField {
  key: string;
  label: string;
  type: FieldType;
  options?: SelectOption[];
  sourceIds?: readonly string[];
}

export interface TaskViewCatalog {
  fields: TaskViewField[];
  resolve(baseId: string, key: string): FieldSchema | null;
  read(fact: TaskFact, key: string): unknown;
  me?: string;
  link?(fact: TaskFact, path: string, key?: string): { path: string; title: string } | null;
}

export interface TaskViewSection extends ScreenSection {
  /** Present only for grouping by a property. An empty key denotes the no-value group. */
  key?: string;
  label?: string;
  color?: string;
  look?: StatusLook;
  sample?: unknown;
}

function groupedRows(
  rows: TaskFact[],
  group: TaskViewField,
  catalog: TaskViewCatalog,
  prefs: GroupPrefs,
  today: CivilDate,
  language: string,
  every: boolean,
): TaskViewSection[] {
  const period = isDateLike(group.type) && prefs.dates !== 'relative' ? prefs.dates : undefined;
  const relative = group.type === 'date' && prefs.dates === 'relative';
  const status = group.type === 'status' && prefs.by === 'group';
  const letters = (group.type === 'title' || group.type === 'text') && prefs.by === 'letter';
  const week = weekStart(language);
  const groups = groupRows(rows, (fact) => {
    const raw = catalog.read(fact, group.key);
    if (group.key === 'base') return [{ key: fact.baseId, value: raw }];
    const field = group.key === 'title' ? group : catalog.resolve(fact.baseId, group.key);
    if (!field) return [{ key: NO_VALUE, value: null }];
    if (status) {
      const key = statusGroupKey(raw, field.options);
      return [{ key, value: statusGroupSample(key, field.options) }];
    }
    if (letters) return [{ key: letterKey(raw), value: undefined }];
    if (relative) {
      const key = dateBucket(raw, today);
      return [{ key, value: bucketDate(key, today) }];
    }
    if (period) {
      const key = datePeriodKey(raw, period, week);
      return [{ key, value: datePeriodStart(key) }];
    }
    return valueKeys(raw, field.type, (path) => catalog.link?.(fact, path, group.key)?.path ?? null);
  });

  const result = (key: string): TaskViewSection => {
    const section = groups.get(key);
    const items = section?.items ?? [];
    const first = items[0];
    let sample: unknown = section?.sample ?? (key === NO_VALUE ? null : key);
    let label = key || t('noValue');
    let color: string | undefined;
    let look: StatusLook | undefined;
    if (relative) label = dateBucketLabel(key);
    else if (status && isStatusGroup(key)) {
      label = groupLabel(key);
      look = key;
      color = 'gray';
      sample = section?.sample ?? statusGroupSample(key, group.options);
    } else if (key && period) label = datePeriodLabel(key, period, today.year, language);
    else if (group.key === 'base') label = typeof sample === 'string' ? sample : key;
    else if (key && group.type === 'priority') label = priorityLabel(parsePriority(key));
    else if (key && group.type === 'checkbox') {
      label = t(key === 'true' ? 'checked' : 'unchecked');
      sample = key === 'true';
    } else if (key && group.type === 'relation' && first) {
      label = catalog.link?.(first, key, group.key)?.title ?? parseLink(sample)?.label ?? key;
    } else if (key && isDateLike(group.type))
      label = formatFieldDate(key, {}, DEFAULT_DATE_LOOK, today, language) || key;
    else if (key && (group.type === 'status' || group.type === 'select' || group.type === 'multi')) {
      const option = group.options?.find((item) => item.name === key);
      color = option?.color;
      if (group.type === 'status') look = statusLook(option);
    }
    if (letters) sample = undefined;
    return { group: 'all', key, label, items, sample, color, look };
  };
  const seen = groups.keys();
  let defaults: string[];
  if (status) defaults = statusGroupOrder(seen, prefs.desc);
  else if (relative) {
    const buckets = DATE_BUCKETS.filter((key) => key !== NO_VALUE);
    if (prefs.desc) buckets.reverse();
    defaults = [...buckets, NO_VALUE].filter((key) => every || groups.has(key));
  } else if (group.key === 'base' || group.type === 'relation') {
    const labels = new Map([...groups.keys()].map((key) => [key, result(key).label ?? key]));
    const direction = prefs.desc ? -1 : 1;
    defaults = [...groups.keys()].sort((a, b) =>
      !a ? 1 : !b ? -1 : direction * (labels.get(a)!.localeCompare(labels.get(b)!) || a.localeCompare(b)),
    );
  } else
    defaults = defaultGroupOrder(period || letters ? 'text' : group.type, group.options, seen, prefs.desc);
  const ordered = arrangeGroups(defaults, (key) => groups.get(key)?.items.length ?? 0, prefs);
  return (every ? ordered.ordered : ordered.shown).map(result);
}

/** Read known condition nodes within the editor's limits, preserving drafts for the next opening. */
export function parseTaskFilterTree(raw: unknown): FilterGroup | undefined {
  let remainingRules = FILTER_MAX;
  let remainingNodes = FILTER_MAX * (FILTER_DEPTH + 1) + 1;
  const read = (value: unknown, depth: number): FilterNode | undefined => {
    if (!value || typeof value !== 'object' || remainingNodes <= 0) return;
    const node = value as Record<string, unknown>;
    --remainingNodes;
    if (node.kind === 'group' && depth <= FILTER_DEPTH && Array.isArray(node.items)) {
      const conj = node.conj;
      if (conj !== 'and' && conj !== 'or' && conj !== 'not') return;
      const items: FilterNode[] = [];
      for (const child of node.items.slice(0, remainingNodes)) {
        const parsed = read(child, depth + 1);
        if (parsed) items.push(parsed);
      }
      return { kind: 'group', conj, items };
    }
    if (
      node.kind !== 'rule' ||
      typeof node.prop !== 'string' ||
      !node.prop ||
      typeof node.op !== 'string' ||
      !node.op
    )
      return;
    if (remainingRules <= 0) return;
    --remainingRules;
    const rule: FilterNode = { kind: 'rule', prop: node.prop, op: node.op };
    if (typeof node.value === 'string' || (typeof node.value === 'number' && Number.isFinite(node.value)))
      rule.value = node.value;
    return rule;
  };
  const root = read(raw, 0);
  return root?.kind === 'group' ? root : undefined;
}

export function taskViewFilters(view: TaskView): FilterGroup {
  return view.filterTree ?? ownGroup(view.filters, false);
}

export function taskViewSorts(view: TaskView): readonly NonNullable<TaskView['sort']>[] {
  return view.sorts ?? (view.sort ? [view.sort] : []);
}

export function taskViewList(
  view: TaskView,
  facts: readonly TaskFact[],
  query: ScreenQuery,
  catalog: TaskViewCatalog,
  everyGroup = false,
): TaskViewSection[] {
  const bases = view.bases
    ? new Set(view.bases.filter((id) => !query.bases || query.bases.has(id)))
    : query.bases;
  const sections = screenList(view.preset, facts, { ...query, bases }, view.group === undefined);
  const sorts = taskViewSorts(view);
  const filter = taskViewFilters(view);
  if (!sections.length || (!filter.items.length && !sorts.length && !view.group)) return sections;

  const fields = new Map(catalog.fields.map((f) => [f.key, f]));
  const schema = (fact: TaskFact, key: string) =>
    key === 'base' || key === 'title' ? fields.get(key) : catalog.resolve(fact.baseId, key);
  const executable = (node: FilterGroup): FilterGroup => ({
    ...node,
    items: node.items.flatMap<FilterNode>((child) => {
      if (child.kind === 'group') return [executable(child)];
      if (child.kind !== 'rule' || !isRuleOp(child.op) || !isComplete(child)) return [];
      const field = fields.get(child.prop);
      const source = field?.sourceIds?.[0];
      const schema = (source ? catalog.resolve(source, child.prop) : null) ?? field;
      if (schema && !filterOpsOf(schema).includes(child.op) && !opsFor(schema.type).includes(child.op))
        return [];
      return [child];
    }),
  });
  const filters = executable(filter);
  const today = civilToday();
  const language = intlLanguage();

  for (const section of sections) {
    if (filters.items.length) {
      section.items = section.items.filter((fact) =>
        matchFilter(
          filters,
          (key) => {
            const field = schema(fact, key);
            if (!field) return { available: false, raw: undefined, type: 'text' };
            return {
              raw: catalog.read(fact, key),
              type: exprType(field),
              options: field.options,
              ...(field.type === 'relation'
                ? {
                    relationPath: (item: unknown) => {
                      const path = parseLink(item)?.path ?? (typeof item === 'string' ? item : '');
                      if (!path) return null;
                      return (
                        catalog.link?.(fact, path, key)?.path ?? (path.endsWith('.md') ? path : `${path}.md`)
                      );
                    },
                  }
                : {}),
            };
          },
          today,
          { rowDone: fact.done, language, me: catalog.me },
        ),
      );
    }
    if (sorts.length) {
      section.items = sortRows(
        section.items,
        sorts.map(({ prop, direction }) => ({
          descending: direction === 'DESC',
          key: (fact) => {
            const field = schema(fact, prop);
            if (!field) return null;
            // Local option indices cannot be compared between two different source schemas.
            const shared = fields.get(prop);
            const order = shared?.type === field.type && shared.options ? shared : field;
            return sortKey(catalog.read(fact, prop), order, (raw) =>
              asList(raw).map((value) => {
                const link = parseLink(value);
                return link ? (catalog.link?.(fact, link.path, prop)?.title ?? link.label) : String(value);
              }),
            );
          },
        })),
      );
    }
  }
  if (view.group && view.group !== TASK_NO_GROUP) {
    const group = fields.get(view.group);
    if (group) {
      const prefs = prefsWhileSearching(
        parseGroupPrefs(view.groupPrefs?.[view.group]),
        !!query.search.trim(),
      );
      return groupedRows(sections[0]!.items, group, catalog, prefs, today, language, everyGroup);
    }
  }
  return sections.filter((s) => s.items.length);
}
