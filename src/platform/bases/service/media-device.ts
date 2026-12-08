import type { App } from 'obsidian';
import { evaluateGithubConfig } from '../../../core/bases/github-config.ts';
import { stableJson } from '../../../core/link/canonical.ts';
import {
  authorizeOpV2,
  type ImageOpV2,
  type V2Current,
  type ImageReceiptCurrent,
} from '../../../core/link/op-v2.ts';
import { imageSlot } from '../../../core/link/media-wire.ts';
import { readStep } from '../../../core/link/wire.ts';
import { readFeaturePolicy } from '../../../core/link/features.ts';
import type { ImageApplication } from '../../../core/link/image-application.ts';
import type { BubaStorage, CommentEdit } from '../../../core/storage/types.ts';
import type { BasesStore } from '../store.ts';
import { RowFormatLatches } from '../row-format.ts';
import type { PairStore } from './state.ts';
import type { LinkClient } from './client.ts';
import { DeviceFeatureSession, expectedFeatureAck } from './feature-session.ts';
import type { UploadSource } from './uploader.ts';
import type { VaultRows } from './snapshot.ts';
import { currentDeviceDelivery, type DeviceDelivery } from './operation-delivery.ts';
import { DeviceImageWriter, type AppliedDeviceImage } from './image-writer.ts';
import { IndexedDbImageApplications, type ImageWriterBinding } from './image-applications.ts';
import { MediaAccess, type MediaRuntimeSnapshot } from './media/access.ts';
import { MediaTransfers } from './media/engine.ts';
import { IndexedDbMediaCheckpoints } from './media/checkpoints.ts';
import { VaultMediaSources } from './media/sources.ts';
import { deviceMediaTransport } from './media/transport.ts';
import { nativeDeviceMediaFiles, type NativeDeviceMediaFiles } from './media/native.ts';
import type { MediaScope } from './media/protocol.ts';
import { OPEN_DIR } from './opened.ts';
import type { ImageApplicationRecord } from './image-applications.ts';
import type { MediaSlotProof } from './media/engine.ts';
import { operationHash } from '../../../core/link/op-context.ts';

type Journal = BubaStorage & CommentEdit & { reload(): Promise<void> };
type Raw = { base: Record<string, unknown>; fields: Record<string, unknown>[] };
interface Configuration {
  raw: Raw;
  policy: Record<string, unknown>;
  digest: string | null;
  version: number;
  liveSchema: string;
}
export interface NativeDeviceImagesOptions {
  app: App;
  store: BasesStore;
  device: string;
  pairs: PairStore;
  client: LinkClient;
  features: DeviceFeatureSession;
  source: UploadSource;
  rows: VaultRows;
  comments(): BubaStorage | undefined;
  open(base: string): boolean;
  /** Normal app owner: started, Sync settled, correct paired vault and link enabled. */
  current(): boolean;
}
const localIdentity = (app: App): string => {
  const key = 'buba-native-media-id';
  const previous: unknown = app.loadLocalStorage(key);
  if (typeof previous === 'string' && /^[a-f0-9]{32}$/.test(previous)) return previous;
  if (previous !== undefined && previous !== null) throw new Error('media-local-identity');
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  app.saveLocalStorage(key, id);
  if (app.loadLocalStorage(key) !== id) throw new Error('media-local-identity-not-durable');
  return id;
};
const journalOf = (options: NativeDeviceImagesOptions): Journal | null => {
  const journal = options.comments() as Partial<Journal> | undefined;
  return journal &&
    typeof journal.appendCommentFile === 'function' &&
    typeof journal.reload === 'function' &&
    typeof journal.addComment === 'function'
    ? (journal as Journal)
    : null;
};

/** The only normal app constructor: no injected materializer, positive grant or fabricated capability. */
export function createNativeDeviceImages(options: NativeDeviceImagesOptions): NativeDeviceImages | null {
  const native = nativeDeviceMediaFiles(options.app);
  if (!native || !options.store.history || !journalOf(options)) return null;
  try {
    return new NativeDeviceImages(options, native);
  } catch {
    return null;
  }
}

export class NativeDeviceImages {
  readonly #options: NativeDeviceImagesOptions;
  readonly #configurations = new Map<string, Configuration>();
  readonly #versions = new Map<string, number>();
  readonly #checkpoints: IndexedDbMediaCheckpoints;
  readonly #ledger: IndexedDbImageApplications;
  readonly #access: MediaAccess;
  readonly #transfers: MediaTransfers;
  readonly #writer: DeviceImageWriter;
  readonly #off: (() => void)[] = [];
  readonly #applications = new Map<string, { applied: AppliedDeviceImage; fence: (() => boolean) | null }>();
  #disposed = false;
  #generation = 0;
  #receiptCursor = 0;
  constructor(options: NativeDeviceImagesOptions, native: NativeDeviceMediaFiles) {
    this.#options = options;
    const identity = localIdentity(options.app);
    this.#checkpoints = new IndexedDbMediaCheckpoints(`buba-media-${identity}-${options.device}`);
    this.#ledger = new IndexedDbImageApplications(`buba-image-applications-${identity}-${options.device}`);
    this.#access = new MediaAccess({
      current: (scope) => this.#snapshot(scope),
      refresh: async (scope) => {
        await this.#refresh(scope.base);
        return this.#snapshot(scope);
      },
    });
    const sources = new VaultMediaSources(options.app, options.store, () => options.comments(), native.files);
    this.#transfers = new MediaTransfers({
      access: this.#access,
      checkpoints: this.#checkpoints,
      transport: deviceMediaTransport(options.client),
      sources,
      files: native.files,
      verificationReader: native.verificationReader,
      destination: {
        confirm: async (scope) => {
          await this.#refresh(scope.base);
          if (!this.#scopeCurrent(scope)) throw new Error('image-destination-held');
        },
        current: (scope) => this.#scopeCurrent(scope),
        directory: (scope) => {
          const file = options.rows.file(scope.base, scope.row);
          if (!file) throw new Error('image-row-gone');
          return options.store.filesDir(scope.base, file);
        },
      },
    });
    this.#writer = new DeviceImageWriter({
      app: options.app,
      store: options.store,
      device: options.device,
      journal: journalOf(options)!,
      ledger: this.#ledger,
      binding: () => this.binding(),
    });
    // Only authority-control files invalidate G4 grants. Its own binary creation must not revoke its grant.
    const touched = (path: string, structural = false) => {
      const known = new Set([
        ...options.store.bases().map((base) => base.id),
        ...this.#configurations.keys(),
      ]);
      for (const base of known) {
        const root = `${options.store.root}/${base}`;
        if (
          (structural && (path === root || path === `${root}/schema` || path === OPEN_DIR)) ||
          path === `${root}/base.json` ||
          path.startsWith(`${root}/schema/`) ||
          path === `${OPEN_DIR}/${base}.json`
        )
          this.stop(base);
      }
    };
    for (const ref of [
      options.app.vault.on('modify', (file) => touched(file.path)),
      options.app.vault.on('create', (file) => touched(file.path, true)),
      options.app.vault.on('delete', (file) => touched(file.path, true)),
    ])
      this.#off.push(() => options.app.vault.offref(ref));
    const renamed = options.app.vault.on('rename', (file, old) => {
      touched(old, true);
      touched(file.path, true);
    });
    this.#off.push(() => options.app.vault.offref(renamed));
  }
  binding(): ImageWriterBinding | null {
    const current = this.#options.features.current(),
      pair = this.#options.pairs.get();
    return !this.#disposed &&
      this.#options.current() &&
      current &&
      pair?.on &&
      pair.pair === current.binding.pair &&
      pair.device === this.#options.device
      ? {
          origin: current.binding.origin,
          pair: pair.pair,
          space: current.binding.space,
          epoch: current.epoch,
          recipient: pair.pair,
        }
      : null;
  }
  #scopeCurrent(scope: MediaScope): boolean {
    const configuration = this.#configurations.get(scope.base);
    return (
      !!this.binding() &&
      this.#options.open(scope.base) &&
      !this.#options.store.newer(scope.base) &&
      !!this.#options.rows.file(scope.base, scope.row) &&
      (!configuration || configuration.liveSchema === this.#liveSchema(scope.base)) &&
      RowFormatLatches.of(this.#options.app).beforeCommit()
    );
  }
  #liveSchema(base: string): string {
    return stableJson([this.#options.store.base(base), this.#options.store.fields(base)]);
  }
  async #refresh(base: string): Promise<void> {
    const options = this.#options,
      version = this.#versions.get(base) ?? 0,
      liveSchema = this.#liveSchema(base);
    if (!this.binding() || !options.open(base)) throw new Error('image-access-held');
    const raw = await options.source.schema(base),
      policy = await options.source.policy(base);
    if (!raw || !policy) throw new Error('image-configuration-unreadable');
    const config = await evaluateGithubConfig(raw.base, raw.fields);
    if (
      version !== (this.#versions.get(base) ?? 0) ||
      this.#liveSchema(base) !== liveSchema ||
      !this.binding() ||
      !options.open(base)
    )
      throw new Error('image-configuration-changed');
    this.#configurations.set(base, {
      raw,
      policy,
      digest: config.kind === 'known' ? config.digest : null,
      version,
      liveSchema,
    });
  }
  #snapshot(scope: MediaScope): MediaRuntimeSnapshot {
    const { features } = this.#options,
      feature = features.current(),
      binding = this.binding(),
      config = this.#configurations.get(scope.base);
    const expected =
      feature &&
      config &&
      features.inspect(
        { id: scope.base, ...(config.raw.base.agents === true ? { agents: true as const } : {}) },
        config.policy,
        config.digest,
        ['images-v1', 'op-v2'],
      ).kind === 'ready' &&
      expectedFeatureAck(
        { id: scope.base, ...(config.raw.base.agents === true ? { agents: true as const } : {}) },
        config.policy,
        config.digest,
        { space: feature.binding.space, epoch: feature.epoch },
      );
    // This optional field is populated solely by FeatureSession's verified normal Sync answer owner.
    const limits = feature?.mediaLimits;
    return {
      pair: binding ? { id: binding.pair, space: binding.space, on: this.#options.open(scope.base) } : null,
      generation: stableJson([
        feature?.generation,
        config?.version,
        this.#versions.get(scope.base) ?? 0,
        config?.raw,
        config?.policy,
      ]),
      localCapabilities: features.offer(),
      verifiedStatus:
        feature && binding
          ? {
              pair: binding.pair,
              space: binding.space,
              epoch: binding.epoch,
              capabilities: feature.capabilities,
              configAck: features.acknowledgement(scope.base),
              limits,
            }
          : null,
      base: { id: scope.base, agents: config?.raw.base.agents === true },
      policy: config?.policy,
      expectedConfigAck: expected || null,
      connection: features.online() ? 'on' : 'offline',
    };
  }
  async #prepare(op: ImageOpV2, active: () => boolean) {
    const target = op.do.at(-1)!;
    if (target.k !== 'image-link') return null;
    const binding = this.binding(),
      record = binding && (await this.#ledger.get(binding, op.oid));
    const expectedHash = await operationHash(op),
      application = record?.application;
    // Only this device's already durable receipt can bridge the server's canonical new-comment alias.
    const proof: MediaSlotProof = (candidate) =>
      active() &&
      !!record &&
      !!application &&
      stableJson(record.binding) === stableJson(this.binding()) &&
      record.operationHash === expectedHash &&
      stableJson(record.op) === stableJson(op) &&
      application.operationHash === expectedHash &&
      application.target.kind === 'new-comment' &&
      application.journal.kind === 'comment' &&
      !application.journal.replaces &&
      candidate.base === op.base &&
      candidate.row === op.row &&
      candidate.mediaId === op.source.mediaId &&
      candidate.sha256 === op.source.sha256 &&
      candidate.expectedSlot === `comment-op:${op.oid}` &&
      candidate.actualSlot === `comment:${application.journal.first}`;
    if (!active()) return null;
    return this.#transfers.prepareOperation(
      {
        base: op.base,
        row: op.row,
        oid: op.oid,
        mediaId: op.source.mediaId,
        sha256: op.source.sha256,
        slot: imageSlot(target.target, op.oid),
      },
      proof,
    );
  }
  async apply(
    op: ImageOpV2,
    ticket: DeviceDelivery | null,
    canCommit: () => boolean,
    beforeMutation?: () => boolean,
  ) {
    const options = this.#options,
      delivery = currentDeviceDelivery(ticket, op);
    if (
      !delivery ||
      delivery.issued.binding.kind !== 'agent-image' ||
      !canCommit() ||
      !this.#scopeCurrent(op)
    )
      return null;
    try {
      await this.#refresh(op.base);
      const configuration = this.#configurations.get(op.base)!,
        base = { id: op.base, ...(configuration.raw.base.agents === true ? { agents: true as const } : {}) };
      const inspection = options.features.inspect(base, configuration.policy, configuration.digest, [
        'op-v2',
        'images-v1',
      ]);
      if (inspection.kind !== 'ready') return null;
      const control = configuration.version;
      const active = () =>
        !this.#disposed &&
        canCommit() &&
        delivery.current() &&
        this.#scopeCurrent(op) &&
        options.features.stillCurrent(inspection.current) &&
        (this.#versions.get(op.base) ?? 0) === control &&
        this.#liveSchema(op.base) === configuration.liveSchema;
      if (!active()) return null;
      const target = op.do.at(-1)!;
      if (target.k !== 'image-link') return null;
      const staged = await this.#prepare(op, active);
      if (!staged?.ok || !staged.prepared) return null;
      const prepared = staged.prepared;
      const row = await options.rows.read(op.base, op.row),
        file = options.rows.file(op.base, op.row),
        journal = journalOf(options);
      if (!row || !file || !journal || row.formatHeld !== false) return null;
      const expectedAck = expectedFeatureAck(base, configuration.policy, configuration.digest, {
        space: inspection.current.binding.space,
        epoch: inspection.current.epoch,
      });
      if (!expectedAck || !active()) return null;
      const owner = options.store.people?.me();
      const current: V2Current = {
        generation: ++this.#generation,
        recipient: {
          id: inspection.current.binding.pair,
          space: inspection.current.binding.space,
          epoch: inspection.current.epoch,
        },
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
        capabilities: inspection.current.capabilities,
        base: configuration.raw.base,
        fields: configuration.raw.fields,
        row: {
          base: op.base,
          id: op.row,
          fm: row.fm,
          comments: row.comments,
          formatHeld: false,
          ownerAccepted: false,
          owner: owner ? { id: owner.id, name: owner.name } : null,
        },
        policy: configuration.policy,
        configAck: inspection.ack,
        expectedAck,
        media: {
          ref: prepared.ref,
          uploadId: op.source.uploadId,
          role: delivery.issued.producer.role,
          ...(delivery.issued.producer.by ? { by: delivery.issued.producer.by } : {}),
          space: inspection.current.binding.space,
          epoch: inspection.current.epoch,
          consentAt: readFeaturePolicy(configuration.policy)!.at,
        },
      };
      const readCurrent = (): V2Current => {
        if (!active()) throw new Error('image-native-context-changed');
        return {
          ...current,
          row: {
            ...current.row,
            fm: options.store.frontmatter(file),
            comments: journal.get(file.path).comments,
            deleted: options.rows.file(op.base, op.row) !== file,
          },
        };
      };
      let applied = await this.#writer.recover(op, readCurrent, prepared, active);
      if (!applied) {
        const authorization = await authorizeOpV2(op, { readCurrent }, readStep);
        if (authorization.kind !== 'allowed') return null;
        applied = await this.#writer.apply(
          op,
          authorization.permit,
          readCurrent,
          prepared,
          active,
          beforeMutation,
        );
      }
      if (!applied || !active()) return null;
      this.#applications.set(op.oid, { applied, fence: null });
      return { ...applied, status: false as const };
    } catch {
      return null;
    }
  }
  async prepareApplications(oids?: readonly string[]): Promise<void> {
    // A preparation replaces the whole export frame: an unsampled old SHA observation is never reused.
    for (const record of this.#applications.values()) record.fence = null;
    const binding = this.binding();
    if (!binding) return;
    const exactPacket = oids !== undefined,
      requested = new Set(oids);
    const candidates = (await this.#ledger.pending(binding)).filter(
      (record) => record.application && (!exactPacket || requested.has(record.op.oid)),
    );
    if (!candidates.length) return;
    const start = exactPacket ? 0 : this.#receiptCursor % candidates.length;
    const attempts = Math.min(32, candidates.length);
    for (let index = 0; index < attempts; index++) {
      const record = candidates[(start + index) % candidates.length]!;
      const oid = record.op.oid;
      try {
        let applied = this.#applications.get(oid)?.applied;
        let completed = applied && (await applied.complete());
        if (!completed?.current()) {
          this.#applications.delete(oid);
          applied = (await this.#reconcile(record)) ?? undefined;
          completed = applied && (await applied.complete());
        }
        if (applied && completed?.current())
          this.#applications.set(oid, { applied, fence: () => completed.current() });
      } catch {
        this.#applications.delete(oid);
      }
    }
    // Bounded work with a fair cursor also progresses when the first 32 physical receipts are held.
    if (!exactPacket) this.#receiptCursor = (start + attempts) % candidates.length;
  }
  async #reconcile(record: ImageApplicationRecord): Promise<AppliedDeviceImage | null> {
    const { op } = record,
      options = this.#options;
    try {
      if (!record.application || !this.#scopeCurrent(op)) return null;
      await this.#refresh(op.base);
      const config = this.#configurations.get(op.base)!,
        base = { id: op.base, ...(config.raw.base.agents === true ? { agents: true as const } : {}) };
      const inspection = options.features.inspect(base, config.policy, config.digest, ['op-v2', 'images-v1']);
      if (inspection.kind !== 'ready') return null;
      const active = () =>
        this.#scopeCurrent(op) &&
        options.features.stillCurrent(inspection.current) &&
        (this.#versions.get(op.base) ?? 0) === config.version &&
        this.#liveSchema(op.base) === config.liveSchema;
      const staged = await this.#prepare(op, active);
      if (!staged?.ok || !staged.prepared) return null;
      const prepared = staged.prepared,
        row = await options.rows.read(op.base, op.row),
        file = options.rows.file(op.base, op.row),
        journal = journalOf(options);
      if (!row || !file || !journal || row.formatHeld !== false || !active()) return null;
      const expectedAck = expectedFeatureAck(base, config.policy, config.digest, {
        space: inspection.current.binding.space,
        epoch: inspection.current.epoch,
      });
      const owner = options.store.people?.me();
      const readCurrent = (): ImageReceiptCurrent => {
        if (!active()) throw new Error('image-receipt-authority-changed');
        return {
          recipient: {
            id: inspection.current.binding.pair,
            space: inspection.current.binding.space,
            epoch: inspection.current.epoch,
          },
          capabilities: inspection.current.capabilities,
          base: config.raw.base,
          fields: config.raw.fields,
          row: {
            base: op.base,
            id: op.row,
            fm: options.store.frontmatter(file),
            comments: journal.get(file.path).comments,
            formatHeld: false,
            deleted: options.rows.file(op.base, op.row) !== file,
            ownerAccepted: false,
            owner: owner ? { id: owner.id, name: owner.name } : null,
          },
          policy: config.policy,
          configAck: inspection.ack,
          expectedAck,
          media: {
            ref: prepared.ref,
            uploadId: op.source.uploadId,
            role: op.role,
            ...(op.by ? { by: op.by } : {}),
            space: inspection.current.binding.space,
            epoch: inspection.current.epoch,
            consentAt: readFeaturePolicy(config.policy)!.at,
          },
        };
      };
      return this.#writer.reconcileExistingReceipt(op, readCurrent, prepared, active);
    } catch {
      return null;
    }
  }
  pendingApplications(): ImageApplication[] {
    return [...this.#applications.values()]
      .filter((record) => record.fence?.())
      .map((record) => structuredClone(record.applied.application))
      .slice(0, 32);
  }
  async acknowledge(binding: ImageWriterBinding, oids: readonly string[]): Promise<void> {
    await this.#writer.acknowledge(binding, oids);
    for (const oid of oids) this.#applications.delete(oid);
  }
  stop(base: string): void {
    this.#versions.set(base, (this.#versions.get(base) ?? 0) + 1);
    this.#access.stop(base);
    this.#configurations.delete(base);
  }
  dispose(): void {
    this.#disposed = true;
    for (const off of this.#off) off();
    this.#transfers.dispose();
    this.#applications.clear();
    void this.#checkpoints.close();
    void this.#ledger.close();
  }
}
