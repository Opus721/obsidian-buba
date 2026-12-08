import { seededId, isId } from '../../bases/ids.ts';
import { exactCanonicalJson } from '../../link/canonical.ts';
import { sha256Hex } from '../../link/sign.ts';
import type {
  LinearImportDiagnostic,
  LinearImportInput,
  PreparedLinearImport,
  PreparedLinearObject,
} from './types.ts';

const sourceId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const sourceType = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z][A-Za-z0-9]{0,63}$/.test(value);
export const isSha256 = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** API UTC dates with or without fractional seconds; impossible calendar dates are refused, never rolled. */
export function importTime(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))
    return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const normalized = new Date(time).toISOString();
  return normalized.slice(0, 19) === value.slice(0, 19) ? normalized : null;
}

/** Identity/preflight stage, usable before the rendering plan: no filesystem, network, or mutable global locale. */
export async function prepareLinearImport(input: LinearImportInput): Promise<PreparedLinearImport> {
  const errors: LinearImportDiagnostic[] = [];
  const error = (code: string, type?: string, id?: string) =>
    errors.push({ code, ...(type ? { type } : {}), ...(id ? { id } : {}), retryable: false });
  if (
    !sourceId(input.workspace) ||
    typeof input.run !== 'string' ||
    !input.run.length ||
    input.run.length > 200 ||
    Array.from(input.run).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    !isSha256(input.exportDigest)
  )
    error('invalid-import-scope');
  if (!input.complete) error('incomplete-export');
  const used = new Set(input.occupiedIds ?? []);
  if ([...used].some((id) => !isId(id))) error('invalid-occupied-id');
  const objects = new Map<string, PreparedLinearObject>();
  for (const entry of input.objects) {
    const canonical = exactCanonicalJson(entry.node, 32 * 1024 * 1024);
    if (canonical === null) {
      error('invalid-source-json');
      continue;
    }
    const raw = JSON.parse(canonical) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      error('invalid-source-json');
      continue;
    }
    const id = raw.id;
    if (!sourceType(entry.type) || !sourceId(id)) {
      error('invalid-source-identity');
      continue;
    }
    const key = `${entry.type}:${id}`;
    const createdAt = importTime(raw.createdAt ?? raw.startedAt);
    const updatedAt = importTime(raw.updatedAt ?? raw.createdAt ?? raw.startedAt);
    if (!createdAt || !updatedAt) {
      error('missing-source-time', entry.type, id);
      continue;
    }
    if (entry.parent && (!sourceType(entry.parent.type) || !sourceId(entry.parent.id))) {
      error('invalid-parent-identity', entry.type, id);
      continue;
    }
    // The exportRoot sourceHash is the exact canonical JSONL node, including its terminal newline.
    const sourceHash = await sha256Hex(`${canonical}\n`);
    const previous = objects.get(key);
    if (previous && previous.sourceHash !== sourceHash) {
      error('source-object-conflict', entry.type, id);
      continue;
    }
    const object = previous ?? {
      key,
      type: entry.type,
      id,
      targetId: '',
      node: raw,
      sourceHash,
      parents: [],
      connections: [],
      memberships: [],
      createdAt,
      updatedAt,
    };
    if (
      entry.parent &&
      !object.parents.some((parent) => parent.type === entry.parent!.type && parent.id === entry.parent!.id)
    )
      object.parents.push({ ...entry.parent });
    if (entry.connection && !object.connections.includes(entry.connection))
      object.connections.push(entry.connection);
    const membership = {
      ...(entry.parent ? { parent: { ...entry.parent } } : {}),
      ...(entry.connection ? { connection: entry.connection } : {}),
    };
    if (
      (entry.parent || entry.connection) &&
      !object.memberships?.some((previous) => JSON.stringify(previous) === JSON.stringify(membership))
    )
      object.memberships!.push(membership);
    objects.set(key, object);
  }
  for (const source of objects.values())
    for (const parent of source.parents)
      if (
        !objects.has(`${parent.type}:${parent.id}`) &&
        !(parent.type === 'Organization' && parent.id === input.workspace)
      )
        error('source-parent-missing', source.type, source.id);
  for (const blob of input.blobs) {
    if (
      !sourceType(blob.sourceType) ||
      !sourceId(blob.sourceId) ||
      !isSha256(blob.sha256) ||
      blob.sourceBlob !== `source/blobs/${blob.sha256}` ||
      !Number.isSafeInteger(blob.bytes) ||
      blob.bytes < 0 ||
      (blob.extension !== undefined && !/^[a-z0-9]{1,16}$/.test(blob.extension))
    )
      error('invalid-source-blob', blob.sourceType, blob.sourceId);
    if (!objects.has(`${blob.sourceType}:${blob.sourceId}`))
      error('blob-owner-missing', blob.sourceType, blob.sourceId);
  }
  if (errors.length) return { ok: false, errors };
  const sorted = [...objects.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const object of sorted) {
    let suffix = 0;
    let id: string;
    do {
      id = seededId(
        Date.parse(object.createdAt),
        `linear:${input.workspace}:${object.type}:${object.id}${suffix ? `:${suffix}` : ''}`,
      );
      suffix++;
    } while (used.has(id));
    used.add(id);
    object.targetId = id;
    object.parents.sort((a, b) => (`${a.type}:${a.id}` < `${b.type}:${b.id}` ? -1 : 1));
    object.connections.sort();
    object.memberships?.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  return { ok: true, objects: sorted };
}
