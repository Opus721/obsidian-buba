// Path-free application attestation from the authenticated paired writer, never an ACK or upload manifest.
import { isLogTime } from '../bases/log/value.ts';
import { isDeviceId } from '../storage/types.ts';
import {
  mediaWireId as id,
  mediaWireObject as object,
  parseImageTarget,
  type ImageTarget,
} from './media-wire.ts';
export const IMAGE_APPLICATIONS_MAX = 32;
export const IMAGE_APPLICATION_BYTES_MAX = 4096;
export interface ImageApplication {
  v: 1;
  oid: string;
  operationHash: string;
  space: string;
  epoch: string;
  recipient: string;
  base: string;
  row: string;
  mediaId: string;
  sha256: string;
  target: ImageTarget;
  journal:
    | { kind: 'field'; field: string; at: string; dev: string }
    | { kind: 'comment'; id: string; first: string; replaces?: string };
}
const exact = (raw: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) =>
  required.every((key) => Object.hasOwn(raw, key)) &&
  Object.keys(raw).every((key) => required.includes(key) || optional.includes(key));
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** Shape once at the signed request boundary; semantic binding and actual durable consequence are separate. */
export function readImageApplication(raw: unknown): ImageApplication | null {
  if (
    !object(raw) ||
    !exact(raw, [
      'v',
      'oid',
      'operationHash',
      'space',
      'epoch',
      'recipient',
      'base',
      'row',
      'mediaId',
      'sha256',
      'target',
      'journal',
    ]) ||
    raw.v !== 1 ||
    !['oid', 'space', 'epoch', 'recipient', 'base', 'row', 'mediaId'].every((key) => id(raw[key])) ||
    !hash(raw.operationHash) ||
    !hash(raw.sha256)
  )
    return null;
  const target = parseImageTarget(raw.target),
    journal = raw.journal;
  if (!target || !object(journal)) return null;
  if (journal.kind === 'field') {
    if (
      !exact(journal, ['kind', 'field', 'at', 'dev']) ||
      !id(journal.field) ||
      !isLogTime(journal.at) ||
      !isDeviceId(journal.dev) ||
      target.kind !== 'field' ||
      target.field !== journal.field
    )
      return null;
  } else if (journal.kind === 'comment') {
    if (
      !exact(journal, ['kind', 'id', 'first'], ['replaces']) ||
      !id(journal.id) ||
      !id(journal.first) ||
      (journal.replaces !== undefined && !id(journal.replaces)) ||
      target.kind === 'field' ||
      (target.kind === 'comment' &&
        (journal.first !== target.first || journal.replaces !== target.version)) ||
      (target.kind === 'new-comment' && journal.replaces !== undefined)
    )
      return null;
  } else return null;
  if (new TextEncoder().encode(JSON.stringify(raw)).length > IMAGE_APPLICATION_BYTES_MAX) return null;
  return structuredClone(raw) as unknown as ImageApplication;
}
export function readImageApplications(raw: unknown): ImageApplication[] | null {
  if (!Array.isArray(raw) || raw.length > IMAGE_APPLICATIONS_MAX) return null;
  const result: ImageApplication[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const item = readImageApplication(value);
    if (!item || seen.has(item.oid)) return null;
    seen.add(item.oid);
    result.push(item);
  }
  return result;
}
