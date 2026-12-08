// Native milestone assignment. Delivery is borrowed from the signed ordinary exchange; local intent is
// private crash evidence, never authority. A file without every exact durable journal step stays pending.
import type { App, TFile } from 'obsidian';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { parseBase } from '../../../core/bases/base.ts';
import { parseField } from '../../../core/bases/fields.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { rowPath } from '../../../core/bases/paths.ts';
import { ROWS_FORMAT } from '../../../core/bases/row-format.ts';
import { milestoneState } from '../../../core/bases/ops/milestone-plan.ts';
import type { OpsWorld } from '../../../core/bases/ops/world.ts';
import { isDeviceId } from '../../../core/storage/types.ts';
import {
  authorizeOpV2,
  verifyAppliedMilestoneOp,
  type MilestoneOpV2,
  type V2Current,
} from '../../../core/link/op-v2.ts';
import { exactCanonicalJson, stableJson } from '../../../core/link/canonical.ts';
import { readFeaturePolicy } from '../../../core/link/features.ts';
import { readStep, isWireId } from '../../../core/link/wire.ts';
import { operationHash } from '../../../core/link/op-context.ts';
import { sha256Hex } from '../../../core/link/sign.ts';
import { parseLogLine } from '../../../core/bases/log/line.ts';
import { RowFormatLatches, ROW_FORMAT_SCOPE_KEY } from '../row-format.ts';
import { WriteRefused, type BasesStore } from '../store.ts';
import { currentDeviceDelivery, type DeviceDelivery } from './operation-delivery.ts';
import type { DeviceFeatureSession } from './feature-session.ts';
import type { AppliedDeviceStatus } from './github-status-device.ts';
import type { RowRead, VaultRows } from './snapshot.ts';
import type { UploadSource } from './uploader.ts';

export interface DeviceMilestoneOptions {
  app: App;
  store: BasesStore;
  device: string;
  features: DeviceFeatureSession;
  source: UploadSource;
  rows: VaultRows;
  open(base: string): boolean;
  current(): boolean;
}
export interface MilestoneIntent {
  v: 1;
  operation: string;
  hash: string;
  phase: 'intent' | 'written';
  history: { part: string; bytes: number; hash: string }[];
}
export interface MilestoneIntentDatabase extends DBSchema {
  intents: { key: string; value: MilestoneIntent; indexes: { phase: string } };
}
/** Device-private storage claim only. It creates neither authorization nor evidence of a native mutation. */
export async function claimMilestoneIntent(
  db: IDBPDatabase<MilestoneIntentDatabase>,
  key: string,
  record: MilestoneIntent,
): Promise<boolean> {
  const tx = db.transaction('intents', 'readwrite', { durability: 'strict' }),
    store = tx.objectStore('intents');
  try {
    if ((await store.get(key)) || (await store.index('phase').count('intent')) >= 256) {
      await tx.done;
      return false;
    }
    await store.add(record, key);
    await tx.done;
    return true;
  } catch (error) {
    await tx.done.catch(() => {});
    throw error;
  }
}
/** Called only after the owning native primitive returned its complete durable journal result. */
async function finishMilestoneIntent(
  db: IDBPDatabase<MilestoneIntentDatabase>,
  key: string,
  operation: string,
  hash: string,
): Promise<boolean> {
  const tx = db.transaction('intents', 'readwrite', { durability: 'strict' });
  try {
    const record = await tx.store.get(key);
    if (!record || record.operation !== operation || record.hash !== hash || record.phase !== 'intent') {
      await tx.done;
      return false;
    }
    await tx.store.put({ ...record, phase: 'written' }, key);
    await tx.done;
    return true;
  } catch (error) {
    await tx.done.catch(() => {});
    throw error;
  }
}
const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const keyOf = (base: string, row: string) => JSON.stringify([base, row]);
type CapturedRow = { base: string; id: string; file: TFile; read: RowRead; version: number; stamp: string };

export class DeviceMilestones {
  readonly #options: DeviceMilestoneOptions;
  readonly #db: Promise<IDBPDatabase<MilestoneIntentDatabase>>;
  #disposed = false;
  #generation = 0;
  #vaultScope: string | null = null;

  constructor(options: DeviceMilestoneOptions) {
    if (ROWS_FORMAT < 4 || !options.store.history) throw new Error('milestone-writer-unavailable');
    this.#options = options;
    if (!isDeviceId(options.device) || options.source.device !== options.device)
      throw new Error('milestone-device-identity');
    this.#db = (async () => {
      // Reuse the already serialized durable vault identity of the native format owner. A second random
      // localStorage bootstrap could split the first two windows into independent intent databases.
      await options.source.ready?.();
      const scope = this.#scope();
      if (!scope || !RowFormatLatches.of(options.app).beforeCommit())
        throw new Error('milestone-vault-scope-unavailable');
      this.#vaultScope = scope;
      return openDB<MilestoneIntentDatabase>(`buba-milestone-applications-${scope}-${options.device}`, 1, {
        upgrade(db) {
          db.createObjectStore('intents').createIndex('phase', 'phase');
        },
      });
    })();
  }

  #scope(): string | null {
    const raw: unknown = this.#options.app.loadLocalStorage(ROW_FORMAT_SCOPE_KEY);
    return raw &&
      typeof raw === 'object' &&
      'v' in raw &&
      raw.v === 1 &&
      'idb' in raw &&
      raw.idb === true &&
      'id' in raw &&
      typeof raw.id === 'string' &&
      /^[a-f0-9]{32}$/.test(raw.id)
      ? raw.id
      : null;
  }

  dispose(): void {
    this.#disposed = true;
    void this.#db.then(
      (db) => db.close(),
      () => {},
    );
  }

  async ready(): Promise<void> {
    await this.#db;
  }

  async #capture(op: MilestoneOpV2, ticket: DeviceDelivery | null, canCommit: () => boolean) {
    const { app, store, source, features, rows } = this.#options,
      open = (id: string) => this.#options.open(id),
      connection = features.current(),
      delivery = currentDeviceDelivery(ticket, op),
      ids = [...new Set([op.base, op.source.projectsBase, op.source.catalogBase])];
    if (
      !connection ||
      connection.binding.device !== this.#options.device ||
      !connection.capabilities.some((cap: string) => cap === 'milestones-v1') ||
      !connection.capabilities.includes('op-v2') ||
      !delivery ||
      delivery.issued.binding.kind !== 'milestone' ||
      ids.length !== 3
    )
      return null;
    const scopeCurrent = () =>
      !this.#disposed &&
      this.#vaultScope !== null &&
      this.#scope() === this.#vaultScope &&
      this.#options.current() &&
      canCommit() &&
      delivery.current() &&
      features.stillCurrent(connection) &&
      ids.every((id) => open(id) && !source.newer(id)) &&
      RowFormatLatches.of(app).beforeCommit();
    await source.ready?.();
    if (!scopeCurrent()) return null;
    const sight = source.sightGeneration(),
      history = source.historyGeneration();
    const raw = await Promise.all(ids.map((id) => source.schema(id))),
      policies = await Promise.all(ids.map((id) => source.policy(id)));
    if (
      raw.some((schema, i) => !schema || schema.base.id !== ids[i] || schema.base.agents !== true) ||
      policies.some((raw, i) => {
        const policy = readFeaturePolicy(raw);
        return !policy?.on || policy.base !== ids[i];
      })
    )
      return null;
    const schemas = raw.filter((schema) => !!schema),
      bases = schemas.map((schema) => parseBase(schema.base)),
      fields = schemas.map((schema) => schema.fields.map(parseField));
    if (bases.some((base) => !base) || fields.some((list) => list.some((field) => !field))) return null;
    const references = [
      { baseId: op.base, rowId: op.row },
      op.source.before.project,
      op.source.after.project,
      op.source.before.stage,
      op.source.after.stage,
    ].filter((ref) => !!ref);
    const captured = new Map<string, CapturedRow>();
    for (const ref of references) {
      const key = keyOf(ref.baseId, ref.rowId);
      if (captured.has(key)) continue;
      const file = rows.file(ref.baseId, ref.rowId),
        version = file && store.rowVersion(file.path),
        stamp = source.rowStamp(ref.baseId, ref.rowId),
        read = file && (await rows.read(ref.baseId, ref.rowId));
      if (
        !file ||
        !read ||
        read.formatHeld !== false ||
        version === null ||
        version === undefined ||
        rows.file(ref.baseId, ref.rowId) !== file ||
        store.rowVersion(file.path) !== version ||
        !same(store.frontmatter(file), read.fm)
      )
        return null;
      captured.set(key, { base: ref.baseId, id: ref.rowId, file, read, version, stamp });
    }
    const liveSchema = stableJson(ids.map((id) => [store.base(id), store.fields(id)]));
    const active = () =>
      scopeCurrent() &&
      source.sightGeneration() === sight &&
      source.historyGeneration() === history &&
      stableJson(ids.map((id) => [store.base(id), store.fields(id)])) === liveSchema &&
      [...captured.values()].every(
        (row) =>
          rows.file(row.base, row.id) === row.file &&
          row.file.path === rowPath(row.base, row.id, store.root) &&
          store.rowVersion(row.file.path) === row.version &&
          source.rowStamp(row.base, row.id) === row.stamp &&
          same(store.frontmatter(row.file), row.read.fm),
      );
    const world: OpsWorld = {
      kind: 'vault',
      build: 'native-milestone-capture',
      now: () => 0,
      bases: () => bases.filter((base) => !!base),
      fields: (id) => (fields[ids.indexOf(id)] ?? []).filter((field) => !!field),
      rows: (id) =>
        [...captured.values()]
          .filter((row) => row.base === id)
          .map((row) => ({ id: row.id, title: row.read.title })),
      frontmatter: (base, row) => structuredClone(captured.get(keyOf(base, row))?.read.fm ?? {}),
      milestoneSchema: (id) => structuredClone(schemas[ids.indexOf(id)] ?? null),
      milestoneEvidence: (base, row) =>
        structuredClone(captured.get(keyOf(base, row))?.read.milestone ?? null),
      rowFormatHeld: (base, row) => captured.get(keyOf(base, row))?.read.formatHeld ?? null,
      resolve: (link, from) => {
        const path = parseLink(link)?.path ?? link,
          direct = [...captured.values()].filter((row) => row.id === path);
        if (direct.length === 1) return { baseId: direct[0]!.base, rowId: direct[0]!.id };
        const file = app.metadataCache.getFirstLinkpathDest(
          path,
          rowPath(from.baseId, from.rowId, store.root),
        );
        const found = file && [...captured.values()].find((row) => row.file === file);
        return found ? { baseId: found.base, rowId: found.id } : null;
      },
      text: async () => ({ body: null, hash: '', length: 0 }),
      comments: () => [],
      lines: async () => [],
      people: () => store.people?.list(true) ?? [],
    };
    const facts = await milestoneState(world, op),
      task = captured.get(keyOf(op.base, op.row));
    if (!facts || !task || !active()) return null;
    const owner = store.people?.me();
    const current: V2Current = {
      generation: ++this.#generation,
      recipient: { id: connection.binding.pair, space: connection.binding.space, epoch: connection.epoch },
      delivery: {
        recipient: delivery.issued.recipient,
        space: delivery.issued.space,
        epoch: delivery.issued.epoch,
        oid: op.oid,
        base: op.base,
        row: op.row,
        principal: delivery.issued.producer,
        issued: delivery.issued,
      },
      capabilities: connection.capabilities,
      base: schemas[0]!.base,
      fields: schemas[0]!.fields,
      row: {
        base: op.base,
        id: op.row,
        fm: task.read.fm,
        comments: task.read.comments,
        ownerAccepted: false,
        formatHeld: false,
        owner: owner ? { id: owner.id, name: owner.name } : null,
      },
      policy: policies[0],
      configAck: null,
      expectedAck: null,
      milestone: facts,
    };
    const readCurrent = () => {
      if (!active()) throw new WriteRefused();
      return current;
    };
    return { current, readCurrent, active, file: task.file, connection };
  }

  async #frontier(base: string): Promise<MilestoneIntent['history'] | null> {
    const parts = await this.#options.store.history!.logs.rawHistory(base);
    if (parts.length > 512) return null;
    return Promise.all(
      parts.map(async (part) => ({ part: part.part, bytes: part.bytes, hash: await sha256Hex(part.text) })),
    );
  }

  async #journal(op: MilestoneOpV2, intent: MilestoneIntent): Promise<boolean> {
    const history = this.#options.store.history;
    if (!history) return false;
    // rawHistory flushes queued writes and refuses nondurable parts; the outer Applier also checks projection holds.
    const parts = await history.logs.rawHistory(op.base);
    if (!Array.isArray(intent.history) || intent.history.length > 512 || parts.length > 512) return false;
    const previous = new Map(intent.history.map((part) => [part.part, part]));
    if (
      previous.size !== intent.history.length ||
      intent.history.some((part) => !parts.some((now) => now.part === part.part))
    )
      return false;
    for (const part of parts) {
      const before = previous.get(part.part),
        bytes = new TextEncoder().encode(part.text);
      if (
        before &&
        (!Number.isSafeInteger(before.bytes) ||
          before.bytes < 0 ||
          before.bytes > bytes.length ||
          (await sha256Hex(bytes.subarray(0, before.bytes))) !== before.hash)
      )
        return false;
      const tail = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(before?.bytes ?? 0));
      if (tail && !tail.endsWith('\n')) return false;
      for (const text of tail.split('\n').filter((line) => line.trim())) {
        const parsed = parseLogLine(text);
        if (parsed.kind !== 'line') {
          const raw: unknown = JSON.parse(text);
          // The ordinary held barrier uses this same explicit row scope. Independent rows continue;
          // missing or malformed routing cannot establish that the appended evidence is unrelated.
          if (
            raw &&
            typeof raw === 'object' &&
            'row' in raw &&
            isWireId(raw.row) &&
            raw.row !== op.row &&
            !('oid' in raw && raw.oid === op.oid)
          )
            continue;
          return false;
        }
        const line = parsed.line;
        if (!('row' in line) || line.row !== op.row) continue;
        if (line.op === 'row.set' || line.op === 'row.repair') {
          if (!op.do.some((step) => step.f === line.f)) continue;
          if (
            line.op !== 'row.set' ||
            line.oid !== op.oid ||
            line.dev !== this.#options.device ||
            line.via !== 'svc'
          )
            return false;
        } else if (['row.new', 'row.del', 'row.back'].includes(line.op)) return false;
      }
    }
    const entries = await history.operation(op.base, op.oid);
    if (entries.length !== op.do.length) return false;
    for (const step of op.do) {
      const exact = entries.filter(
        ({ line }) =>
          line.op === 'row.set' &&
          line.row === op.row &&
          line.dev === this.#options.device &&
          line.via === 'svc' &&
          line.by === op.by &&
          line.f === step.f &&
          same(line.was, step.was) &&
          same(line.now, step.now),
      );
      if (exact.length !== 1) return false;
    }
    // Byte membership, rather than HLC sorting, detects late Sync/manual ABA after the captured intent.
    return true;
  }

  async apply(
    op: MilestoneOpV2,
    ticket: DeviceDelivery | null,
    canCommit: () => boolean,
    beforeMutation: () => boolean = () => true,
  ): Promise<AppliedDeviceStatus | null> {
    try {
      const frame = await this.#capture(op, ticket, canCommit);
      if (!frame) return null;
      const operation = exactCanonicalJson(op, 256 * 1024),
        hash = await operationHash(op);
      if (!operation || !hash || !frame.active()) return null;
      const binding = frame.connection.binding,
        key = stableJson([binding, frame.connection.epoch, op.oid]),
        db = await this.#db;
      const existing = await db.get('intents', key);
      if (existing && (existing.operation !== operation || existing.hash !== hash)) return null;
      // An interrupted/declined intent proves preparation only. Public history and matching current values
      // cannot promote it to our native effect after a restart or a refused write.
      if (existing && existing.phase !== 'written') return null;
      let again = !!existing;
      if (!existing) {
        // A missing private claim never permits re-authoring a known historical oid, including a conditional
        // no-op whose literal was/now still match after a cache loss or a previous private build.
        if ((await this.#options.store.history!.operation(op.base, op.oid)).length) return null;
        const baseline = await this.#frontier(op.base);
        if (!baseline || !frame.active()) return null;
        const authorization = await authorizeOpV2(op, { readCurrent: frame.readCurrent }, readStep);
        if (authorization.kind !== 'allowed' || !frame.active() || !beforeMutation()) return null;
        if (
          !(await claimMilestoneIntent(db, key, {
            v: 1,
            operation,
            hash,
            phase: 'intent',
            history: baseline,
          }))
        )
          return null;
        if (!frame.active() || !beforeMutation()) return null;
        if (
          (await this.#options.store.writeAuthorizedMilestone(
            frame.file,
            op,
            authorization.permit,
            frame.readCurrent,
            () => frame.active() && beforeMutation(),
          )) !== 'written'
        )
          return null;
        if (!(await finishMilestoneIntent(db, key, operation, hash))) return null;
        again = false;
      }
      const complete = async () => {
        const record = await db.get('intents', key);
        if (!record || record.operation !== operation || record.hash !== hash || record.phase !== 'written')
          return null;
        const fresh = await this.#capture(op, ticket, canCommit);
        if (
          !fresh ||
          !(await this.#journal(op, record)) ||
          !(await verifyAppliedMilestoneOp(op, { readCurrent: fresh.readCurrent }, readStep)) ||
          !fresh.active()
        )
          return null;
        if (!fresh.active()) return null;
        return fresh.active() ? { current: fresh.active } : null;
      };
      return (await complete()) ? { again, status: false, complete } : null;
    } catch {
      return null;
    }
  }
}
