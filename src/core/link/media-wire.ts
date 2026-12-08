//                                                                                                         
import { IMAGE_HEADER_LIMITS } from '../media/headers-common.ts';
import type { ImageMime } from '../media/image-headers.ts';

const statusId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  !/[/\\]/.test(value) &&
  ![...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);
const statusObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const mediaWireId = statusId;
export const mediaWireObject = statusObject;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export type ImageTarget =
  | { kind: 'field'; field: string }
  | { kind: 'comment'; first: string; version: string }
  | { kind: 'new-comment'; step: 0 };
export interface ImageLinkStep {
  k: 'image-link';
  mediaId: string;
  target: ImageTarget;
}
export interface AgentImageSource {
  kind: 'agent-image';
  uploadId: string;
  mediaId: string;
  sha256: string;
}
export interface MediaRef {
  v: 1;
  id: string;
  base: string;
  row: string;
  slot: string;
  sha256: string;
  bytes: number;
  mime: ImageMime;
  name: string;
  width: number;
  height: number;
  frames: number;
}
export interface CommittedMediaBinding {
  ref: MediaRef;
  uploadId: string;
  /** Independently authenticated upload principal, never taken from source. */
  role: string;
  by?: string;
  space: string;
  epoch: string;
  consentAt: string;
}
const exact = (raw: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(raw).length === keys.length && keys.every((key) => Object.hasOwn(raw, key));
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function parseImageTarget(raw: unknown): ImageTarget | null {
  if (!statusObject(raw)) return null;
  if (raw.kind === 'field' && exact(raw, ['kind', 'field']) && statusId(raw.field))
    return { kind: 'field', field: raw.field };
  if (
    raw.kind === 'comment' &&
    exact(raw, ['kind', 'first', 'version']) &&
    statusId(raw.first) &&
    statusId(raw.version)
  )
    return { kind: 'comment', first: raw.first, version: raw.version };
  if (raw.kind === 'new-comment' && exact(raw, ['kind', 'step']) && raw.step === 0)
    return { kind: 'new-comment', step: 0 };
  return null;
}
export function parseImageLinkStep(raw: unknown): ImageLinkStep | null {
  if (
    !statusObject(raw) ||
    !exact(raw, ['k', 'mediaId', 'target']) ||
    raw.k !== 'image-link' ||
    !statusId(raw.mediaId)
  )
    return null;
  const target = parseImageTarget(raw.target);
  return target ? { k: 'image-link', mediaId: raw.mediaId, target } : null;
}
export function parseAgentImageSource(raw: unknown): AgentImageSource | null {
  return statusObject(raw) &&
    exact(raw, ['kind', 'uploadId', 'mediaId', 'sha256']) &&
    raw.kind === 'agent-image' &&
    statusId(raw.uploadId) &&
    statusId(raw.mediaId) &&
    typeof raw.sha256 === 'string' &&
    SHA256_HEX.test(raw.sha256)
    ? { kind: 'agent-image', uploadId: raw.uploadId, mediaId: raw.mediaId, sha256: raw.sha256 }
    : null;
}
export function imageSlot(target: ImageTarget, oid: string): string {
  return target.kind === 'field'
    ? `field:${target.field}`
    : target.kind === 'comment'
      ? `comment:${target.first}`
      : `comment-op:${oid}`;
}
/*                                                                                                        */
export function parseMediaRef(raw: unknown): MediaRef | null {
  if (
    !statusObject(raw) ||
    !exact(raw, [
      'v',
      'id',
      'base',
      'row',
      'slot',
      'sha256',
      'bytes',
      'mime',
      'name',
      'width',
      'height',
      'frames',
    ]) ||
    raw.v !== 1 ||
    !statusId(raw.id) ||
    !statusId(raw.base) ||
    !statusId(raw.row) ||
    typeof raw.slot !== 'string' ||
    raw.slot.length > 220 ||
    !/^(field|comment|comment-op):/.test(raw.slot) ||
    !statusId(raw.slot.slice(raw.slot.indexOf(':') + 1)) ||
    typeof raw.sha256 !== 'string' ||
    !SHA256_HEX.test(raw.sha256) ||
    !positive(raw.bytes) ||
    raw.bytes > IMAGE_HEADER_LIMITS.bytes ||
    !positive(raw.width) ||
    !positive(raw.height) ||
    raw.width > IMAGE_HEADER_LIMITS.side ||
    raw.height > IMAGE_HEADER_LIMITS.side ||
    !positive(raw.frames) ||
    raw.width * raw.height * raw.frames > IMAGE_HEADER_LIMITS.pixels ||
    !['image/png', 'image/apng', 'image/jpeg', 'image/webp', 'image/gif'].includes(raw.mime as string) ||
    typeof raw.name !== 'string' ||
    !raw.name ||
    raw.name.length > 1000 ||
    /[/\\]/.test(raw.name) ||
    [...raw.name].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
  )
    return null;
  if (raw.mime === 'image/jpeg' && raw.frames !== 1) return null;
  if ((raw.mime === 'image/gif' || raw.mime === 'image/webp') && raw.frames > IMAGE_HEADER_LIMITS.frames)
    return null;
  return { ...raw } as unknown as MediaRef;
}
