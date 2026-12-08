//                                                                                                       
import { isLogTime } from '../bases/log/value.ts';
import { exactCanonicalJson } from '../link/canonical.ts';

export const COMMENT_SOURCE_MAX = 64 * 1024;
export interface LinearCommentPerson {
  id: string;
  name: string;
  [key: string]: unknown;
}
export interface LinearCommentSource {
  kind: 'linear';
  v: 1;
  workspace: string;
  id: string;
  originalAt: string;
  sourceHash: string;
  /** Original Linear identity, independently of FileComment.person's imported local person id. */
  author: LinearCommentPerson | null;
  onBehalfOf?: LinearCommentPerson | null;
  editedAt?: string;
  latestRevisionOnly?: boolean;
  /** Original resolution, retained even after the current owner reopens the thread. */
  resolvedAt?: string | null;
  /** Full imported fields when they exceed the old comment's bounded preview. Local only, never wire duplicates. */
  originalQuote?: string;
  originalFiles?: string[];
  [key: string]: unknown;
}

const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= 200 &&
  !/[/\\]/.test(v) &&
  ![...v].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
const person = (v: unknown): v is LinearCommentPerson =>
  object(v) &&
  id(v.id) &&
  typeof v.name === 'string' &&
  v.name.length > 0 &&
  v.name.length <= 1000 &&
  ![...v.name].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);

/** Strict known fields; all unknown JSON metadata retained, copied and bounded, never clipped or normalized. */
export function readCommentSource(value: unknown): LinearCommentSource | null {
  const text = exactCanonicalJson(value, COMMENT_SOURCE_MAX);
  if (
    text === null ||
    !object(value) ||
    value.kind !== 'linear' ||
    value.v !== 1 ||
    !id(value.workspace) ||
    !id(value.id) ||
    !isLogTime(value.originalAt) ||
    typeof value.sourceHash !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.sourceHash) ||
    (value.author !== null && !person(value.author)) ||
    (value.onBehalfOf !== undefined && value.onBehalfOf !== null && !person(value.onBehalfOf)) ||
    (value.editedAt !== undefined && !isLogTime(value.editedAt)) ||
    (value.latestRevisionOnly !== undefined && typeof value.latestRevisionOnly !== 'boolean') ||
    (value.resolvedAt !== undefined && value.resolvedAt !== null && !isLogTime(value.resolvedAt)) ||
    (value.originalQuote !== undefined &&
      (typeof value.originalQuote !== 'string' || value.originalQuote.length === 0)) ||
    (value.originalFiles !== undefined &&
      (!Array.isArray(value.originalFiles) ||
        !value.originalFiles.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 1000)))
  )
    return null;
  return JSON.parse(text) as LinearCommentSource;
}

/** Presence itself protects future/unreadable provenance too; malformed metadata cannot grant edit rights. */
export function historicalComment(comment: { source?: unknown; provenanceUnknown?: unknown }): boolean {
  return comment.source !== undefined || comment.provenanceUnknown === true;
}

/** Agent readers/wire get metadata only: unknown/raw source text stays in the local journal and backups. */
export function commentSourceForRead(value: unknown): LinearCommentSource | null {
  const source = readCommentSource(value);
  if (!source) return null;
  const person = (p: LinearCommentPerson | null): LinearCommentPerson | null =>
    p ? { id: p.id, name: p.name } : null;
  return {
    kind: 'linear',
    v: 1,
    workspace: source.workspace,
    id: source.id,
    originalAt: source.originalAt,
    sourceHash: source.sourceHash,
    author: person(source.author),
    ...(source.onBehalfOf !== undefined ? { onBehalfOf: person(source.onBehalfOf) } : {}),
    ...(source.editedAt !== undefined ? { editedAt: source.editedAt } : {}),
    ...(source.latestRevisionOnly !== undefined ? { latestRevisionOnly: source.latestRevisionOnly } : {}),
    ...(source.resolvedAt !== undefined ? { resolvedAt: source.resolvedAt } : {}),
  };
}

/** Import must fail explicitly when old optional-field readers would silently drop or truncate its data. */
export function exactImportedCommentFields(
  value: {
    when?: unknown;
    thread?: unknown;
    quote?: unknown;
    files?: unknown;
    replaces?: unknown;
    restores?: unknown;
  },
  source: LinearCommentSource,
  quoteMax: number,
  filesMax: number,
): boolean {
  const quote = source.originalQuote?.slice(0, quoteMax);
  const files = source.originalFiles?.slice(0, filesMax);
  const actualFiles = value.files;
  return (
    (quote === undefined || value.quote === quote) &&
    (files === undefined ||
      (Array.isArray(actualFiles) &&
        files.length === actualFiles.length &&
        files.every((file, n) => file === actualFiles[n]))) &&
    (value.when === undefined || value.when === source.originalAt) &&
    [value.thread, value.replaces, value.restores].every((v) => v === undefined || id(v)) &&
    (value.quote === undefined ||
      (typeof value.quote === 'string' && value.quote.length > 0 && value.quote.length <= quoteMax)) &&
    (value.files === undefined ||
      (Array.isArray(value.files) &&
        value.files.length <= filesMax &&
        value.files.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 1000)))
  );
}
