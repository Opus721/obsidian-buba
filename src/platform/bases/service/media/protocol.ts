//                                                                                                       
import { IMAGE_HEADER_LIMITS, type ImageMime } from '../../../../core/media/image-headers.ts';
import { isWireId } from '../../../../core/link/wire-id.ts';

import {
  MEDIA_CHUNK_BYTES,
  readMediaLimits as decodeMediaLimits,
  type MediaLimits,
} from '../../../../core/link/media-limits.ts';
export { MEDIA_CHUNK_BYTES, type MediaLimits } from '../../../../core/link/media-limits.ts';
export const MEDIA_JSON_BYTES = 256 * 1024;
export const MEDIA_ACTIONS = ['begin', 'chunk', 'commit', 'read', 'abort'] as const;
export type MediaAction = (typeof MEDIA_ACTIONS)[number];
export interface MediaScope {
  base: string;
  row: string;
}
export interface MediaRef extends MediaScope {
  v: 1;
  id: string;
  slot: string;
  sha256: string;
  bytes: number;
  mime: ImageMime;
  name: string;
  width: number;
  height: number;
  frames: number;
}
export function readMediaLimits(raw: unknown): MediaLimits {
  const limits = decodeMediaLimits(raw);
  requireMedia(limits, 'answer', 'Invalid or missing signed media limits');
  return limits;
}
export interface BeginInput extends MediaScope {
  slot: string;
  name: string;
  mime: ImageMime;
  bytes: number;
  sha256: string;
  idem: string;
  consentAt: string;
}
export interface BeginAnswer {
  uploadId: string;
  missing: number[];
  limits: MediaLimits;
  ref?: MediaRef;
}
export interface ChunkInput {
  uploadId: string;
  index: number;
  sha256: string;
  data: string;
  idem: string;
}
export interface ReadInput extends MediaScope {
  refId: string;
  index: number;
}
export interface ReadAnswer {
  manifest: MediaRef;
  index: number;
  sha256: string;
  data: string;
}
export interface MediaTransport {
  /** The adapter signs only the fixed media action. `prepare`/`canSend` run for every physical retry. */
  call(action: MediaAction, input: Record<string, unknown>, guard: MediaSendGuard): Promise<unknown>;
}
export interface MediaSendGuard {
  prepare(): Promise<void>;
  canSend(): boolean;
}

export class MediaError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly reason?: string;
  readonly limit?: number;
  constructor(
    code: string,
    message: string,
    retryable = false,
    detail?: { reason?: string; limit?: number },
  ) {
    super(message);
    this.name = 'MediaError';
    this.code = code;
    this.retryable = retryable;
    if (detail?.reason && /^[a-z][a-z0-9-]{0,63}$/.test(detail.reason)) this.reason = detail.reason;
    if (Number.isSafeInteger(detail?.limit) && detail!.limit! > 0) this.limit = detail!.limit;
  }
}
export function requireMedia(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new MediaError(code, message);
}
export const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export const mediaId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
/** Existing row/base wire identity semantics; filesystem names and opaque upload/ref IDs remain separate. */
export const mediaScopeId = isWireId;
export const hashId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const mediaMime = (value: unknown): value is ImageMime =>
  typeof value === 'string' &&
  ['image/png', 'image/apng', 'image/jpeg', 'image/gif', 'image/webp'].includes(value);
export const extensionOf = (mime: ImageMime): string =>
  ({
    'image/png': 'png',
    'image/apng': 'apng',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
  })[mime];
export const mimeOfName = (name: string): ImageMime | null => {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return (
    (
      {
        png: 'image/png',
        apng: 'image/apng',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        jpe: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
      } as Record<string, ImageMime>
    )[extension ?? ''] ?? null
  );
};
export function readMediaRef(raw: unknown): MediaRef {
  requireMedia(object(raw), 'answer', 'Missing media manifest');
  requireMedia(
    raw.v === 1 &&
      mediaId(raw.id) &&
      mediaScopeId(raw.base) &&
      mediaScopeId(raw.row) &&
      typeof raw.slot === 'string' &&
      raw.slot.length > 0 &&
      raw.slot.length <= 400 &&
      hashId(raw.sha256) &&
      mediaMime(raw.mime),
    'answer',
    'Invalid media manifest identity',
  );
  requireMedia(
    typeof raw.name === 'string' &&
      raw.name.length <= 1000 &&
      typeof raw.bytes === 'number' &&
      Number.isSafeInteger(raw.bytes) &&
      raw.bytes > 0 &&
      raw.bytes <= IMAGE_HEADER_LIMITS.bytes,
    'answer',
    'Invalid media manifest size',
  );
  for (const key of ['width', 'height', 'frames'] as const)
    requireMedia(
      typeof raw[key] === 'number' && Number.isSafeInteger(raw[key]) && raw[key] > 0,
      'answer',
      'Invalid media dimensions',
    );
  requireMedia(
    (raw.width as number) <= IMAGE_HEADER_LIMITS.side &&
      (raw.height as number) <= IMAGE_HEADER_LIMITS.side &&
      (raw.width as number) * (raw.height as number) * (raw.frames as number) <= IMAGE_HEADER_LIMITS.pixels &&
      (!['image/gif', 'image/webp'].includes(raw.mime) ||
        (raw.frames as number) <= IMAGE_HEADER_LIMITS.frames),
    'answer',
    'Media manifest exceeds image limits',
  );
  // Copy only the normative envelope; unknown server properties cannot become a local file path or capability.
  return {
    v: 1,
    id: raw.id,
    base: raw.base,
    row: raw.row,
    slot: raw.slot,
    sha256: raw.sha256,
    bytes: raw.bytes,
    mime: raw.mime,
    name: raw.name,
    width: raw.width as number,
    height: raw.height as number,
    frames: raw.frames as number,
  };
}
export const chunkCount = (bytes: number, chunkBytes = MEDIA_CHUNK_BYTES): number =>
  Math.ceil(bytes / chunkBytes);
export const chunkLength = (bytes: number, index: number, chunkBytes = MEDIA_CHUNK_BYTES): number =>
  Math.min(chunkBytes, bytes - index * chunkBytes);
export function sameRef(left: MediaRef, right: MediaRef): boolean {
  return (Object.keys(left) as (keyof MediaRef)[]).every((key) => left[key] === right[key]);
}
export function encodeChunk(bytes: Uint8Array): string {
  requireMedia(bytes.byteLength <= MEDIA_CHUNK_BYTES, 'chunk', 'Media chunk exceeds the wire bound');
  let binary = '';
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}
export function decodeChunk(text: unknown, expected: number): Uint8Array {
  requireMedia(
    typeof text === 'string' &&
      text.length <= Math.ceil(MEDIA_CHUNK_BYTES / 3) * 4 &&
      text.length % 4 === 0 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text),
    'chunk',
    'Invalid base64 media chunk',
  );
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new MediaError('chunk', 'Invalid base64 media chunk');
  }
  requireMedia(binary.length === expected, 'chunk', 'Media chunk size disagrees with manifest');
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  requireMedia(encodeChunk(bytes) === text, 'chunk', 'Noncanonical media base64');
  return bytes;
}
