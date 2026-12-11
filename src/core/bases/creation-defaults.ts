import { civilToday, type CivilDate } from './dates.ts';
import { addDays, civilText } from './days.ts';
import { exprType, matchFilter, ME_VALUE, type FilterNode } from './filter-tree.ts';
import { filterDefaults, type LinkWriter } from './filters.ts';
import { fitsType } from './fits.ts';
import { noteKey, READ_ONLY_TYPES, type FieldSchema } from './fields.ts';
import { SERVICE_KEYS } from './row.ts';

interface CreationContext {
  schema(prop: string): FieldSchema;
  links: LinkWriter;
  me?: string;
  today?: CivilDate;
  /** A status explicitly selected by a template when creating in this view. */
  status?: unknown;
  selected?: Record<string, unknown>;
  chooseStatus?(key: string, names: string[]): void;
}

function singleProperty(node: FilterNode): string | undefined {
  if (node.kind === 'rule') return node.prop;
  if (node.kind !== 'group' || !node.items.length) return;
  const props = new Set(node.items.map(singleProperty));
  if (props.size === 1) return props.values().next().value;
}

/** Values required by the positive AND terms across the base and view. Ranges and alternatives supply no guess. */
export function creationDefaults(trees: FilterNode[], ctx: CreationContext): Record<string, unknown> {
  const groups = new Map<string, { rules: FilterNode[]; candidates: unknown[]; nativeList?: boolean }>();
  const group = (prop: string) => {
    let entry = groups.get(prop);
    if (!entry) {
      entry = { rules: [], candidates: [] };
      groups.set(prop, entry);
    }
    return entry;
  };
  const today = ctx.today ?? civilToday();
  const collect = (node: FilterNode): void => {
    if (node.kind === 'group') {
      if (node.conj === 'and') node.items.forEach(collect);
      else {
        // A disjunction supplies no value, but can rule out a candidate chosen by another condition.
        const prop = singleProperty(node);
        if (prop) group(prop).rules.push(node);
      }
      return;
    }
    if (node.kind === 'raw') {
      // Native expressions not modeled as panel rules, e.g. list(Project).contains(this.file).
      for (const [key, value] of Object.entries(filterDefaults(node.data, ctx.links))) {
        const entry = group(`note.${key}`);
        entry.candidates.push(value);
        // Embedded page relations can live in ordinary frontmatter without a field schema.
        if (typeof node.data === 'string' && /^\s*list\(/.test(node.data)) entry.nativeList = true;
      }
      return;
    }
    const { prop, op } = node;
    const field = ctx.schema(prop);
    const entry = group(prop);
    entry.rules.push(node);
    let value: unknown = node.value === ME_VALUE ? ctx.me : node.value;
    if (field.type === 'checkbox' && (op === 'checked' || op === 'unchecked')) value = op === 'checked';
    else if (op === 'isEmpty') {
      entry.candidates.push(field.type === 'checkbox' ? false : null);
      return;
    } else if (op !== 'is' && op !== 'contains') return;
    if (value === undefined || value === '') return;
    if (field.type === 'relation' && typeof value === 'string')
      value = ctx.links.link?.(value) ?? `[[${value.replace(/\.md$/, '')}]]`;
    if (op === 'is' && field.type === 'date' && typeof value === 'string') {
      if (value === 'today' || value === 'tomorrow' || value === 'yesterday')
        value = civilText(addDays(today, value === 'today' ? 0 : value === 'tomorrow' ? 1 : -1));
    }
    if (op === 'contains') {
      if (field.type === 'select' && field.people) entry.candidates.push(value);
      else if (['multi', 'tags', 'relation', 'files'].includes(field.type)) entry.candidates.push([value]);
    } else entry.candidates.push(value);
  };
  trees.forEach(collect);

  const values = new Map<string, unknown>();
  for (const [prop, { rules, candidates, nativeList }] of groups) {
    const key = noteKey(prop);
    if (!key || (key !== 'title' && SERVICE_KEYS.has(key)) || key.startsWith('buba-')) continue;
    const field = ctx.schema(prop);
    if (field.reverseOf || (field.type !== 'title' && READ_ONLY_TYPES.includes(field.type))) continue;
    const fits = (raw: unknown) =>
      (raw === null || fitsType(field.type, raw)) &&
      matchFilter(
        { kind: 'group', conj: 'and', items: rules },
        () => ({ raw, type: exprType(field), options: field.options }),
        today,
        { me: ctx.me },
      );
    if (
      !candidates.length &&
      field.type === 'status' &&
      rules.some((r) => r.kind === 'rule' && r.op === 'inGroup')
    ) {
      const choices = field.options?.filter((option) => fits(option.name)) ?? [];
      const preferred =
        ctx.status &&
        typeof ctx.status === 'object' &&
        'prop' in ctx.status &&
        ctx.status.prop === prop &&
        'value' in ctx.status
          ? ctx.status.value
          : undefined;
      const selected =
        choices.find((option) => option.name === ctx.selected?.[key]) ??
        choices.find((option) => option.name === preferred);
      if (selected) candidates.push(selected.name);
      else if (choices.length === 1) candidates.push(choices[0]!.name);
      else if (choices.length > 1)
        ctx.chooseStatus?.(
          key,
          choices.map((option) => option.name),
        );
    }
    if (!candidates.length) continue;
    let value = candidates[0];
    if (candidates.every(Array.isArray)) {
      const members = [...new Set(candidates.flat())];
      if (field.limit === 'one' || field.type === 'select') {
        if (members.length !== 1) continue;
        value = members[0];
      } else if (['multi', 'tags', 'relation', 'files'].includes(field.type) || (!field.id && nativeList))
        value = members;
      else continue;
    } else if (candidates.some((v) => v !== value)) continue;
    if (
      value !== null &&
      (field.type === 'select' || field.type === 'status') &&
      !field.people &&
      field.options?.length &&
      !field.options.some((option) => option.name === value)
    )
      continue;
    if (fits(value)) values.set(key, value);
  }
  return Object.fromEntries(values);
}
