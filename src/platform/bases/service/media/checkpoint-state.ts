// Shared checkpoint schema and validator; no browser database runtime.
import {
  chunkCount,
  chunkLength,
  hashId,
  MEDIA_CHUNK_BYTES,
  mediaMime,
  object,
  readMediaRef,
  requireMedia,
  type MediaRef,
} from './protocol.ts';
import type { MediaGrant } from './access.ts';
import type { ImageMime } from '../../../../core/media/image-headers.ts';
import { IMAGE_HEADER_LIMITS } from '../../../../core/media/image-headers.ts';

export interface CheckpointKey {
  space: string;
  epoch: string;
  base: string;
  row: string;
  sha256: string;
  uploadId: string;
}
export interface MediaCheckpoint extends CheckpointKey {
  v: 1;
  direction: 'upload' | 'download';
  slot: string;
  idem: string;
  grant: MediaGrant;
  bytes: number;
  mime: ImageMime;
  name: string;
  width: number;
  height: number;
  frames: number;
  chunkBytes: number;
  done: number[];
  hashes?: Record<string, string>;
  operationId?: string;
  ref?: MediaRef;
  sourcePath?: string;
  fileRevisions?: Record<string, string>;
}
export const checkpointId = (key: CheckpointKey): string =>
  JSON.stringify([key.space, key.epoch, key.base, key.row, key.sha256, key.uploadId]);
export interface MediaCheckpoints {
  get(key: CheckpointKey): Promise<MediaCheckpoint | null>;
  put(record: MediaCheckpoint): Promise<void>;
  list(base?: string): Promise<MediaCheckpoint[]>;
  chunk(key: CheckpointKey, index: number): Promise<Uint8Array | null>;
  putChunk(key: CheckpointKey, index: number, bytes: Uint8Array): Promise<void>;
  drop(key: CheckpointKey): Promise<void>;
}
function valid(record: MediaCheckpoint): void {
  requireMedia(
    object(record) &&
      record.v === 1 &&
      hashId(record.sha256) &&
      mediaMime(record.mime) &&
      Number.isSafeInteger(record.bytes) &&
      record.bytes > 0 &&
      record.bytes <= IMAGE_HEADER_LIMITS.bytes,
    'cache',
    'Unknown or malformed media checkpoint',
  );
  requireMedia(
    Number.isSafeInteger(record.chunkBytes) &&
      record.chunkBytes > 0 &&
      record.chunkBytes <= MEDIA_CHUNK_BYTES,
    'cache',
    'Invalid checkpoint chunk limit',
  );
  requireMedia(
    Array.isArray(record.done) &&
      record.done.length <= chunkCount(record.bytes, record.chunkBytes) &&
      new Set(record.done).size === record.done.length &&
      record.done.every(
        (n) => Number.isSafeInteger(n) && n >= 0 && n < chunkCount(record.bytes, record.chunkBytes),
      ),
    'cache',
    'Invalid checkpoint chunk indexes',
  );
  requireMedia(
    object(record.grant) &&
      typeof record.grant.pair === 'string' &&
      typeof record.grant.generation === 'string',
    'cache',
    'Missing checkpoint authority identity',
  );
  if (record.fileRevisions !== undefined)
    requireMedia(
      object(record.fileRevisions) &&
        Object.keys(record.fileRevisions).length <= 32 &&
        Object.entries(record.fileRevisions).every(
          ([key, value]) => key.length <= 2048 && typeof value === 'string' && value.length <= 1000,
        ),
      'cache',
      'Invalid local file revision bindings',
    );
  if (record.ref !== undefined) {
    const ref = readMediaRef(record.ref);
    requireMedia(
      ref.base === record.base &&
        ref.row === record.row &&
        ref.sha256 === record.sha256 &&
        ref.bytes === record.bytes &&
        ref.mime === record.mime,
      'cache',
      'Cached manifest disagrees with its transfer',
    );
  }
}
export { valid as validateMediaCheckpoint };
