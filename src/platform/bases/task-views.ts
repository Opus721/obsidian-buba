// Read-only catalog for task screens. Schema lookup is per base, row values are read on demand through its Db.
import { t } from '../../core/i18n/dict/bases.ts';
import { t as ts } from '../../core/i18n/dict/task-sources.ts';
import { t as tr } from '../../core/i18n/dict/bases-roles.ts';
import {
  fieldLabel,
  noteKey,
  TITLE_PROP,
  typeLabel,
  type FieldSchema,
  type FieldType,
  type SelectOption,
} from '../../core/bases/fields.ts';
import type { FilterNode } from '../../core/bases/filter-tree.ts';
import { screenFields, type ScreenFields } from '../../core/bases/screens.ts';
import type { TaskView, TaskViewCatalog, TaskViewField } from '../../core/bases/task-views.ts';
import type { TaskScreens } from './screens.ts';
import type { Db } from './ui/db.ts';

const roles: Record<keyof ScreenFields, () => string> = {
  status: () => t('typeStatus'),
  priority: () => t('typePriority'),
  assignee: () => t('tplAssignee'),
  due: () => t('tplDue'),
  attention: () => t('tplAttention'),
  number: () => tr('roleNumber'),
  project: () => t('tplProject'),
  blockedBy: () => tr('roleBlockedBy'),
};

interface SourceField {
  field: FieldSchema;
  sourceId: string;
}

type FieldsBySource = Map<string, SourceField[]>;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const scopedKey = ({ field, sourceId }: SourceField): string => JSON.stringify([sourceId, field.id]);

function savedKeys(view?: Partial<TaskView>): Set<string> {
  const keys = new Set([...(view?.desktop ?? []), ...(view?.phone ?? [])]);
  for (const { prop } of view?.filters ?? []) keys.add(prop);
  for (const { prop } of view?.sorts ?? (view?.sort ? [view.sort] : [])) keys.add(prop);
  if (view?.group) keys.add(view.group);
  if (view?.listPin) keys.add(view.listPin);
  const add = (node: FilterNode) => {
    if (node.kind === 'rule') keys.add(node.prop);
    if (node.kind === 'group') node.items.forEach(add);
  };
  if (view?.filterTree) add(view.filterTree);
  return keys;
}

function describe(key: string, label: string, schemas: SourceField[]): TaskViewField {
  const options = new Map<string, SelectOption>();
  for (const { field } of schemas)
    for (const option of field.options ?? []) if (!options.has(option.name)) options.set(option.name, option);
  return {
    key,
    label,
    type: schemas[0]!.field.type,
    ...(options.size ? { options: [...options.values()] } : {}),
    sourceIds: schemas.map(({ sourceId }) => sourceId),
  };
}

export function taskViewCatalog(
  screens: TaskScreens,
  dbs: ReadonlyMap<string, Db>,
  bases = screens.taskBases(),
  view?: Partial<TaskView>,
) {
  const fields: TaskViewField[] = [
    { key: 'title', label: t('typeTitle'), type: 'title' },
    { key: 'base', label: ts('source'), type: 'text' },
  ];
  const byBase = new Map<string, Map<string, FieldSchema>>();
  const common = new Map<keyof ScreenFields, SourceField[]>();
  const byName = new Map<string, Map<FieldType, FieldsBySource>>();
  const aliases = new Map<string, { label: string; schema: SourceField }>();
  const referenced = savedKeys(view);
  const baseNames = new Map(bases.map((b) => [b.id, b.name]));
  const usedNames = new Set<string>();
  const duplicateNames = new Set<string>();
  for (const { name } of bases) {
    if (usedNames.has(name)) duplicateNames.add(name);
    usedNames.add(name);
  }
  const scope = (id: string): string => {
    const name = baseNames.get(id) ?? id;
    return duplicateNames.has(name) ? `${name} (${id})` : name;
  };

  for (const info of [...bases].sort((a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id))) {
    const source = screens.store.fields(info.id);
    const parts = screenFields(info, source);
    if (!parts) continue;
    const map = new Map<string, FieldSchema>();
    byBase.set(info.id, map);
    const roleIds = new Set<string>();
    for (const key of Object.keys(roles) as (keyof ScreenFields)[]) {
      const field = parts[key];
      if (!field) continue;
      map.set(key, field);
      roleIds.add(field.id);
      const sameRole = common.get(key) ?? [];
      sameRole.push({ field, sourceId: info.id });
      common.set(key, sameRole);
    }
    const db = dbs.get(info.id);
    for (const field of source) {
      // Formula/file properties are computed by a live Bases view. Standalone task rows can read note fields.
      if (
        field.archived ||
        field.prop === TITLE_PROP ||
        !noteKey(field.prop) ||
        (db && !db.isUserProp(field.prop))
      )
        continue;
      const item = { field, sourceId: info.id };
      const key = scopedKey(item);
      const name = db?.displayName(field.prop) ?? fieldLabel(field);
      map.set(key, field);
      if (referenced.has(key)) aliases.set(key, { label: `${name} (${scope(info.id)})`, schema: item });
      if (roleIds.has(field.id)) continue;
      const types = byName.get(name) ?? new Map<FieldType, FieldsBySource>();
      const sources = types.get(field.type) ?? new Map<string, SourceField[]>();
      const sameSource = sources.get(info.id) ?? [];
      sameSource.push(item);
      sources.set(info.id, sameSource);
      types.set(field.type, sources);
      byName.set(name, types);
    }
  }
  for (const [key, schemas] of common) fields.push(describe(key, roles[key](), schemas));

  const reserved = new Set(fields.map(({ label }) => label));
  for (const [name, types] of byName) {
    const alternatives = [...types].sort(([a, left], [b, right]) => right.size - left.size || compare(a, b));
    const usedLabels = new Set<string>();
    for (const [type, sources] of alternatives) {
      const matched: SourceField[] = [];
      for (const [sourceId, schemas] of sources) {
        if (schemas.length === 1) {
          matched.push(schemas[0]!);
          continue;
        }
        // The source has two different properties with the same label and type. Neither can substitute for the other.
        for (const item of schemas) {
          const key = scopedKey(item);
          aliases.delete(key);
          fields.push(describe(key, `${name} (${scope(sourceId)}, ${noteKey(item.field.prop)})`, [item]));
        }
      }
      if (!matched.length) continue;
      // The name and type are the saved identity, regardless of which sources are selected or get the plain label.
      const key = JSON.stringify(['field', type, name]);
      for (const { field, sourceId } of matched) byBase.get(sourceId)!.set(key, field);
      const qualified = `${name} (${matched.map(({ sourceId }) => scope(sourceId)).join(', ')})`;
      const plain = type === alternatives[0]![0] && !reserved.has(name);
      const label = plain
        ? name
        : usedLabels.has(qualified)
          ? `${qualified} · ${typeLabel(type)}`
          : qualified;
      usedLabels.add(label);
      fields.push(describe(key, label, matched));
    }
  }
  const labels = new Set(fields.map(({ label }) => label));
  for (const [key, { label, schema }] of aliases)
    fields.push(
      describe(key, labels.has(label) ? `${label} · ${noteKey(schema.field.prop)}` : label, [schema]),
    );
  const resolve = (baseId: string, key: string) => byBase.get(baseId)?.get(key) ?? null;
  return {
    fields,
    resolve,
    me: screens.store.people?.me().name ?? undefined,
    read(fact, key) {
      if (key === 'title') return fact.title;
      if (key === 'base') return baseNames.get(fact.baseId);
      const field = resolve(fact.baseId, key);
      const db = dbs.get(fact.baseId);
      if (!field || !db) return undefined;
      const file = screens.app.vault.getFileByPath(fact.path);
      return file ? db.raw(file, field.prop) : undefined;
    },
    link(fact, path, key?: string) {
      const db = dbs.get(fact.baseId);
      if (!db) return null;
      const field = key ? resolve(fact.baseId, key) : null;
      const target = db.resolve(path, fact.path, field);
      return target ? { path: target.path, title: db.title(target) } : null;
    },
  } satisfies TaskViewCatalog;
}
