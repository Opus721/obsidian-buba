import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

interface Schema extends DBSchema {
  barrier: { key: string; value: true };
}
const writeError = (value: unknown): Error =>
  value instanceof Error ? value : new Error('github-observation-write-failed', { cause: value });

/** Same versionchange handoff as RowFormatLatches: an updater cannot begin its payload transaction
 * until every older reader has synchronously lost and closed its witness. Only durable writes use
 * an upgrade; ordinary admission/rendering only opens an existing version. No broadcast is authority. */
export class ObservationCoherence {
  readonly #name: string;
  #connection: IDBPDatabase<Schema> | null = null;
  #closed = false;
  #opening: Promise<void> | null = null;
  constructor(name: string) {
    this.#name = name;
  }
  async ready(): Promise<object> {
    if (this.#closed) throw new Error('github-observation-closed');
    if (!this.#connection) {
      await (this.#opening ??= openDB<Schema>(this.#name, undefined, {
        upgrade(db) {
          db.createObjectStore('barrier');
        },
      })
        .then((connection) => {
          this.#adopt(connection);
        })
        .finally(() => {
          this.#opening = null;
        }));
    }
    return this.#connection!;
  }
  current(witness: object): boolean {
    return !this.#closed && this.#connection === witness;
  }
  #adopt(connection: IDBPDatabase<Schema>) {
    if (this.#closed) {
      connection.close();
      return;
    }
    if (this.#connection && this.#connection !== connection) this.#connection.close();
    this.#connection = connection;
    const invalidate = () => {
      if (this.#connection === connection) this.#connection = null;
      connection.close();
    };
    connection.onversionchange = invalidate;
    connection.onclose = invalidate;
  }
  async write<T>(write: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const previous = (await this.ready()) as IDBPDatabase<Schema>,
        version = previous.version + 1;
      if (this.#connection === previous) this.#connection = null;
      previous.close();
      let ran = false,
        failure: Error | undefined,
        result!: T;
      let work = Promise.resolve(),
        completion = Promise.resolve();
      try {
        const connection = await openDB<Schema>(this.#name, version, {
          upgrade(_db, _old, _next, tx) {
            ran = true;
            let active = true;
            const pump = () => {
              if (active)
                void tx
                  .objectStore('barrier')
                  .get('@payload')
                  .then(pump, () => {});
            };
            pump();
            completion = tx.done.catch((error: unknown) => {
              failure ??= writeError(error);
            });
            work = write().then(
              (value) => {
                result = value;
                active = false;
              },
              (error) => {
                failure = writeError(error);
                active = false;
                try {
                  tx.abort();
                } catch {
                  /* Already aborted. */
                }
              },
            );
          },
        });
        await work;
        await completion;
        if (failure) {
          connection.close();
          throw failure;
        }
        this.#adopt(connection);
        if (ran) return result;
      } catch (error) {
        await work;
        await completion;
        if (failure) throw failure;
        if ((error as { name?: string })?.name !== 'VersionError') throw error;
      }
    }
    throw new Error('github-observation-concurrent-generation');
  }
  close() {
    this.#closed = true;
    this.#connection?.close();
    this.#connection = null;
  }
}
