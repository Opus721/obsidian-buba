// Device-private durable application ledger. Paths/preimages never enter the signed wire tuple.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { readImageApplication, type ImageApplication } from '../../../core/link/image-application.ts';
import { stableJson } from '../../../core/link/canonical.ts';
import type { ImageLinkStep } from '../../../core/link/media-wire.ts';
import type { ImageOpV2 } from '../../../core/link/op-v2.ts';
import { isDeviceId, type FileComment } from '../../../core/storage/types.ts';

export interface ImageWriterBinding {
  origin: string;
  pair: string;
  space: string;
  epoch: string;
  recipient: string;
}
export interface ImageApplicationRecord {
  v: 1;
  device: string;
  binding: ImageWriterBinding;
  op: ImageOpV2;
  operationHash: string;
  path: string;
  rowPath: string;
  field?: { key: string; before: unknown; after: string[] };
  commentBefore?: FileComment;
  application?: ImageApplication;
  acknowledged: boolean;
}
export interface ImageApplicationLedger {
  get(binding: ImageWriterBinding, oid: string): Promise<ImageApplicationRecord | null>;
  begin(record: ImageApplicationRecord): Promise<boolean>;
  finish(record: ImageApplicationRecord): Promise<void>;
  pending(binding: ImageWriterBinding): Promise<ImageApplicationRecord[]>;
  acknowledge(binding: ImageWriterBinding, oids: readonly string[]): Promise<void>;
}
interface Schema extends DBSchema {
  records: { key: string; value: ImageApplicationRecord };
  terminals: { key: string; value: ImageApplicationRecord };
}
const key = (binding: ImageWriterBinding, oid: string) => stableJson([binding, oid]);
const immutable = (record: ImageApplicationRecord) => {
  const { application: _application, acknowledged: _acknowledged, ...rest } = record;
  return stableJson(rest);
};
function validate(record: ImageApplicationRecord): void {
  if (
    record.v !== 1 ||
    !isDeviceId(record.device) ||
    !record.binding.pair ||
    !record.binding.origin ||
    !record.op?.oid ||
    !/^[a-f0-9]{64}$/.test(record.operationHash) ||
    typeof record.acknowledged !== 'boolean' ||
    typeof record.path !== 'string' ||
    typeof record.rowPath !== 'string' ||
    new TextEncoder().encode(stableJson(record)).length > 256 * 1024
  )
    throw new Error('image-ledger-record');
  if (record.application) {
    const a = readImageApplication(record.application),
      b = record.binding;
    if (
      !a ||
      a.oid !== record.op.oid ||
      a.operationHash !== record.operationHash ||
      a.space !== b.space ||
      a.epoch !== b.epoch ||
      a.recipient !== b.recipient ||
      a.base !== record.op.base ||
      a.row !== record.op.row ||
      a.sha256 !== record.op.source.sha256 ||
      a.mediaId !== record.op.source.mediaId ||
      stableJson(a.target) !== stableJson((record.op.do.at(-1)! as ImageLinkStep).target)
    )
      throw new Error('image-ledger-binding');
  }
}
/** Only active/ambiguous records count toward the bound. Terminal replay evidence is indexed by exact oid. */
export class IndexedDbImageApplications implements ImageApplicationLedger {
  #db?: Promise<IDBPDatabase<Schema>>;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(name)) throw new Error('image-ledger-name');
  }
  #open() {
    if (this.#db) return this.#db;
    const opening = (async () => {
      let migration = Promise.resolve();
      let database: IDBPDatabase<Schema> | undefined;
      try {
        database = await openDB<Schema>(this.name, 2, {
          upgrade(db, previous, _next, tx) {
            // idb does not await upgrade callbacks. Start the same IDB-only work synchronously, then join it
            // to the open promise and abort the versionchange transaction on any migration failure.
            migration = (async () => {
              if (previous < 1) db.createObjectStore('records');
              db.createObjectStore('terminals');
              // The earlier private ledger was bounded to 256 entries, so this migration is bounded too.
              for await (const cursor of tx.objectStore('records')) {
                if (!cursor.value.acknowledged) continue;
                await tx.objectStore('terminals').put(cursor.value, cursor.key);
                await cursor.delete();
              }
            })();
            void migration.catch(() => {
              try {
                tx.abort();
              } catch {
                // The original request may already have aborted it; migration still rejects below.
              }
            });
            void tx.done.catch(() => {});
          },
        });
        await migration;
        return database;
      } catch (error) {
        database?.close();
        await migration;
        throw error;
      }
    })();
    this.#db = opening;
    void opening.catch(() => {
      if (this.#db === opening) this.#db = undefined;
    });
    return opening;
  }
  async close(): Promise<void> {
    const opening = this.#db;
    this.#db = undefined;
    // Only the detached opening belongs to this close. A subsequent open owns a different connection/promise.
    const database = await opening?.catch(() => undefined);
    database?.close();
  }
  async get(binding: ImageWriterBinding, oid: string) {
    const db = await this.#open(),
      id = key(binding, oid);
    const tx = db.transaction(['records', 'terminals']);
    const record = (await tx.objectStore('records').get(id)) ?? (await tx.objectStore('terminals').get(id));
    await tx.done;
    if (record) validate(record);
    return record ?? null;
  }
  async begin(record: ImageApplicationRecord): Promise<boolean> {
    validate(record);
    if (record.application || record.acknowledged) throw new Error('image-ledger-intent');
    const tx = (await this.#open()).transaction(['records', 'terminals'], 'readwrite', {
      durability: 'strict',
    });
    const records = tx.objectStore('records'),
      terminals = tx.objectStore('terminals'),
      id = key(record.binding, record.op.oid);
    const prior = (await records.get(id)) ?? (await terminals.get(id));
    if (prior) {
      await tx.done;
      if (immutable(prior) !== immutable(record)) throw new Error('image-ledger-collision');
      return false;
    }
    if ((await records.count()) >= 256) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error('image-ledger-full');
    }
    await records.add(structuredClone(record), id);
    await tx.done;
    return true;
  }
  async finish(record: ImageApplicationRecord): Promise<void> {
    validate(record);
    if (!record.application) throw new Error('image-ledger-receipt');
    const tx = (await this.#open()).transaction(['records', 'terminals'], 'readwrite', {
      durability: 'strict',
    });
    const records = tx.objectStore('records'),
      terminals = tx.objectStore('terminals'),
      id = key(record.binding, record.op.oid);
    const active = await records.get(id),
      prior = active ?? (await terminals.get(id));
    if (
      !prior ||
      immutable(prior) !== immutable(record) ||
      (prior.application && stableJson(prior.application) !== stableJson(record.application))
    ) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error('image-ledger-collision');
    }
    await (active ? records : terminals).put(
      { ...structuredClone(record), acknowledged: prior.acknowledged },
      key(record.binding, record.op.oid),
    );
    await tx.done;
  }
  async pending(binding: ImageWriterBinding): Promise<ImageApplicationRecord[]> {
    return (await (await this.#open()).getAll('records')).filter((record) => {
      validate(record);
      return stableJson(record.binding) === stableJson(binding) && !record.acknowledged;
    });
  }
  async acknowledge(binding: ImageWriterBinding, oids: readonly string[]): Promise<void> {
    const tx = (await this.#open()).transaction(['records', 'terminals'], 'readwrite', {
      durability: 'strict',
    });
    for (const oid of oids) {
      const id = key(binding, oid),
        record = await tx.objectStore('records').get(id);
      if (record?.application) {
        validate(record);
        await tx.objectStore('terminals').put({ ...record, acknowledged: true }, id);
        await tx.objectStore('records').delete(id);
      }
    }
    await tx.done;
  }
}
