import { CONNECTIONS, REQUIRED_SCHEMA, SCHEMA_ORIGIN } from './catalog-data.ts';
import { sha256Hex } from '../../link/sign.ts';

export { CONNECTIONS, REQUIRED_SCHEMA, SCHEMA_ORIGIN };
export type ConnectionSpec = (typeof CONNECTIONS)[number];
export type SourceNode = Record<string, unknown> & { id: string };
export type Variables = { after?: string | null; parentId?: string };
export type PreparedQuery = { id: string; query: string; variables: Variables };
const ref = 'kind name ofType { kind name ofType { kind name ofType { kind name } } }';
export const PREFLIGHT_QUERY = `query BubaExportSchema { organization { id name urlKey previousUrlKeys } viewer { id name email app admin guest } __schema { types { name fields(includeDeprecated:true) { name type { ${ref} } args { name type { ${ref} } } } } } }`;

export function operation(spec: ConnectionSpec, census = false): string {
  const args = ['first:50', 'after:$after'];
  if (spec.includeArchived) args.push('includeArchived:true');
  if (spec.includeDisabled) args.push('includeDisabled:true');
  const conn = `${spec.field}(${args.join(',')}) { nodes { ${census ? 'id updatedAt archivedAt' : spec.selection} } pageInfo { endCursor hasNextPage } }`;
  return spec.owner === 'Query'
    ? `query ${census ? 'BubaCensus' : 'BubaExport'}_${spec.id}($after:String) { ${conn} }`
    : `query BubaExport_${spec.id.replaceAll('.', '_')}($after:String,$parentId:String!) { ${'parentField' in spec ? spec.parentField : ''}(id:$parentId) { ${conn} } }`;
}
// Capture exact source-controlled documents once. Exported descriptors cannot expand the transport whitelist.
const DOCUMENTS = new Map<string, string>([
  ['preflight', PREFLIGHT_QUERY],
  ...CONNECTIONS.map((spec): [string, string] => [spec.id, operation(spec)]),
  ...CONNECTIONS.filter((spec) => spec.owner === 'Query').map((spec): [string, string] => [
    `census.${spec.id}`,
    operation(spec, true),
  ]),
]);
export function prepare(id: string, variables: Variables = {}): PreparedQuery {
  if (id === 'preflight') {
    if (Object.keys(variables).length) throw new Error('export.invalid-variables');
    return { id, query: PREFLIGHT_QUERY, variables: {} };
  }
  const census = id.startsWith('census.');
  const spec = CONNECTIONS.find(
    (item) => item.id === (census ? id.slice(7) : id) && (!census || item.owner === 'Query'),
  );
  if (!spec) throw new Error('export.unknown-query');
  if (Object.keys(variables).some((key) => key !== 'after' && key !== 'parentId'))
    throw new Error('export.invalid-variables');
  if (variables.after != null && (typeof variables.after !== 'string' || variables.after.length > 8192))
    throw new Error('export.invalid-cursor');
  if (
    spec.owner !== 'Query' &&
    (typeof variables.parentId !== 'string' || !variables.parentId || variables.parentId.length > 256)
  )
    throw new Error('export.invalid-parent');
  if (spec.owner === 'Query' && variables.parentId !== undefined) throw new Error('export.invalid-parent');
  const query = DOCUMENTS.get(id);
  if (!query) throw new Error('export.unknown-query');
  return { id, query, variables: { ...variables } };
}
/** Transport accepts the exact prepared operation and variables only; no caller-provided GraphQL documents. */
export function isPrepared(input: PreparedQuery): boolean {
  try {
    return prepare(input.id, input.variables).query === input.query;
  } catch {
    return false;
  }
}
export async function digest(value: unknown): Promise<string> {
  return sha256Hex(new TextEncoder().encode(JSON.stringify(value)));
}
export async function catalogDigest(): Promise<string> {
  return digest([...DOCUMENTS.entries()]);
}
export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function typeName(value: unknown): string {
  const t = object(value);
  if (!t) return '';
  if (t.kind === 'NON_NULL') return `${typeName(t.ofType)}!`;
  if (t.kind === 'LIST') return `[${typeName(t.ofType)}]`;
  return typeof t.name === 'string' ? t.name : '';
}
type SchemaFieldContract = { readonly type: string; readonly args: Readonly<Record<string, string>> };
const expectedSchema: Readonly<Record<string, Readonly<Record<string, SchemaFieldContract>>>> =
  REQUIRED_SCHEMA;
/** A changed required field/argument is a schema failure; unrelated additions are harmless. */
export function checkSchema(schema: unknown): string[] {
  const types = object(schema)?.types;
  if (!Array.isArray(types)) return ['__schema.types'];
  const actual = new Map(
    types.map((raw) => {
      const t = object(raw);
      return [t?.name, t];
    }),
  );
  const errors: string[] = [];
  for (const [name, required] of Object.entries(expectedSchema)) {
    const fields = actual.get(name)?.fields;
    const table = new Map(
      (Array.isArray(fields) ? fields : []).map((raw) => {
        const f = object(raw);
        return [f?.name, f];
      }),
    );
    for (const [key, expected] of Object.entries(required)) {
      const field = table.get(key);
      if (typeName(field?.type) !== expected.type) errors.push(`${name}.${key}`);
      const args = field?.args;
      const argumentsByName = new Map(
        (Array.isArray(args) ? args : []).map((raw) => {
          const a = object(raw);
          return [a?.name, a];
        }),
      );
      for (const [arg, type] of Object.entries(expected.args)) {
        if (typeName(argumentsByName.get(arg)?.type) !== type) errors.push(`${name}.${key}(${arg})`);
      }
      // A newly required argument must also fail rather than sending an invalid old query.
      for (const [arg, value] of argumentsByName) {
        if (typeof arg === 'string' && typeName(value?.type).endsWith('!') && !(arg in expected.args))
          errors.push(`${name}.${key}(${arg})`);
      }
    }
  }
  return errors;
}
