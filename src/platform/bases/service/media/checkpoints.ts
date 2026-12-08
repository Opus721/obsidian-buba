// Device-local, durable IndexedDB checkpoints. Nothing here enters Sync, row journals or data.json.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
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

import {
  checkpointId,
  validateMediaCheckpoint as valid,
  type CheckpointKey,
  type MediaCheckpoint,
  type MediaCheckpoints,
} from './checkpoint-state.ts';
export {
  checkpointId,
  validateMediaCheckpoint,
  type CheckpointKey,
  type MediaCheckpoint,
  type MediaCheckpoints,
} from './checkpoint-state.ts';
interface CheckpointSchema extends DBSchema {
  records: { key: string; value: MediaCheckpoint };
  chunks: {
    key: [string, number];
    value: { id: string; index: number; bytes: Uint8Array };
    indexes: { transfer: string };
  };
  counters: { key: 'chunk-bytes'; value: number };
}
const RECORDS_MAX = 256;
const CACHE_BYTES_MAX = 64 * 1024 * 1024;

export class IndexedDbMediaCheckpoints implements MediaCheckpoints {
  readonly #name: string;
  #db: Promise<IDBPDatabase<CheckpointSchema>> | undefined;
  constructor(name: string) {
    requireMedia(/^[A-Za-z0-9_-]{1,200}$/.test(name), 'cache', 'Invalid local database name');
    this.#name = name;
  }
  #open(): Promise<IDBPDatabase<CheckpointSchema>> {
    return (this.#db ??= openDB<CheckpointSchema>(this.#name, 1, {
      upgrade(db) {
        db.createObjectStore('records');
        db.createObjectStore('chunks').createIndex('transfer', 'id');
        db.createObjectStore('counters');
      },
    }).catch((error) => {
      this.#db = undefined;
      throw error;
    }));
  }
  async close(): Promise<void> {
    (await this.#db)?.close();
    this.#db = undefined;
  }
  async get(key: CheckpointKey): Promise<MediaCheckpoint | null> {
    const value = await (await this.#open()).get('records', checkpointId(key));
    if (value) valid(value);
    return value ?? null;
  }
  async put(record: MediaCheckpoint): Promise<void> {
    valid(record);
    const db = await this.#open(),
      id = checkpointId(record);
    const tx = db.transaction(['records', 'chunks', 'counters'], 'readwrite', { durability: 'strict' });
    const records = tx.objectStore('records');
    if (!(await records.get(id)) && (await records.count()) >= RECORDS_MAX) {
      const ready = (await records.getAll()).find(
        (candidate) => candidate.direction === 'upload' && candidate.ref,
      );
      if (!ready) {
        tx.abort();
        await tx.done.catch(() => {});
        throw new Error('Local pending media checkpoint capacity reached');
      }
      valid(ready);
      const key = checkpointId(ready);
      let total = (await tx.objectStore('counters').get('chunk-bytes')) ?? 0;
      for (const chunk of await tx.objectStore('chunks').index('transfer').getAll(key)) {
        total -= chunk.bytes.byteLength;
        await tx.objectStore('chunks').delete([key, chunk.index]);
      }
      await tx.objectStore('counters').put(Math.max(0, total), 'chunk-bytes');
      await records.delete(key);
    }
    await records.put(structuredClone(record), id);
    await tx.done;
  }
  async list(base?: string): Promise<MediaCheckpoint[]> {
    const records = await (await this.#open()).getAll('records');
    records.forEach(valid);
    return records.filter((record) => base === undefined || record.base === base);
  }
  async chunk(key: CheckpointKey, index: number): Promise<Uint8Array | null> {
    const value = await (await this.#open()).get('chunks', [checkpointId(key), index]);
    return value?.bytes ?? null;
  }
  async putChunk(key: CheckpointKey, index: number, bytes: Uint8Array): Promise<void> {
    requireMedia(
      bytes.byteLength <= MEDIA_CHUNK_BYTES && Number.isSafeInteger(index),
      'cache',
      'Invalid cached media chunk',
    );
    const db = await this.#open(),
      id = checkpointId(key);
    const tx = db.transaction(['records', 'chunks', 'counters'], 'readwrite', { durability: 'strict' });
    const record = await tx.objectStore('records').get(id);
    if (
      !record ||
      index < 0 ||
      index >= chunkCount(record.bytes, record.chunkBytes) ||
      bytes.byteLength !== chunkLength(record.bytes, index, record.chunkBytes)
    ) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error('Cached chunk disagrees with its transfer');
    }
    const old = await tx.objectStore('chunks').get([id, index]);
    const total =
      ((await tx.objectStore('counters').get('chunk-bytes')) ?? 0) -
      (old?.bytes.byteLength ?? 0) +
      bytes.byteLength;
    if (total > CACHE_BYTES_MAX) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error('Local media chunk capacity reached');
    }
    await tx.objectStore('chunks').put({ id, index, bytes: new Uint8Array(bytes) }, [id, index]);
    await tx.objectStore('counters').put(total, 'chunk-bytes');
    await tx.done;
  }
  async drop(key: CheckpointKey): Promise<void> {
    const db = await this.#open(),
      id = checkpointId(key);
    const tx = db.transaction(['records', 'chunks', 'counters'], 'readwrite', { durability: 'strict' });
    let total = (await tx.objectStore('counters').get('chunk-bytes')) ?? 0;
    for (const item of await tx.objectStore('chunks').index('transfer').getAll(id)) {
      total -= item.bytes.byteLength;
      await tx.objectStore('chunks').delete([id, item.index]);
    }
    await tx.objectStore('counters').put(Math.max(0, total), 'chunk-bytes');
    await tx.objectStore('records').delete(id);
    await tx.done;
  }
}
