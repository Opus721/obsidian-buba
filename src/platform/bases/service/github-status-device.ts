import type { App } from 'obsidian';
import { noteKey, parseField } from '../../../core/bases/fields.ts';
import { projectAuthorizedV2 } from '../../../core/link/op-v2.ts';
import {
  logValue,
  logLineText,
  parseLogLine,
  type LogAction,
  type GitHubStatusLogLine,
} from '../../../core/bases/log/line.ts';
import { evaluateGithubConfig } from '../../../core/bases/github-config.ts';
import { acceptance, historyEntries } from '../../../core/bases/log/history.ts';
import { ROWS_FORMAT, rowFormat, STATUS_RECEIPT_KEY } from '../../../core/bases/row-format.ts';
import { locateIn } from '../../../core/bases/paths.ts';
import {
  authorizeOpV2,
  verifyAppliedGitHubStatus,
  type GitHubOpV2,
  type V2Current,
} from '../../../core/link/op-v2.ts';
import {
  buildGitHubStatusLine,
  readGitHubRowReceipt,
  gitHubStatusProofHash,
  type GitHubStatusPayload,
} from '../../../core/link/github-proof.ts';
import { operationHash } from '../../../core/link/op-context.ts';
import { sha256Hex } from '../../../core/link/sign.ts';
import { statusIntentHash } from './github-observation/intent.ts';
import { readStep, stableJson } from '../../../core/link/wire.ts';
import type { StatusWireInput } from '../../../core/link/status-wire.ts';
import { RowFormatLatches } from '../row-format.ts';
import { WriteRefused, type BasesStore } from '../store.ts';
import type { PairStore } from './state.ts';
import type { LinkClient } from './client.ts';
import { expectedFeatureAck, type DeviceFeatureSession } from './feature-session.ts';
import { readFeaturePolicyAck } from '../../../core/link/features.ts';
import type { DeviceGitHubReads } from './github-reads.ts';
import { currentDeviceDelivery, type DeviceDelivery } from './operation-delivery.ts';
import type { UploadSource } from './uploader.ts';
import type { VaultRows } from './snapshot.ts';
import { DeviceGitHubProofKeys } from './github-observation/proof-keys.ts';
import { DeviceObservationStore } from './github-observation/store.ts';
import { GitHubObservationController } from './github-observation/controller.ts';
import { vaultObservationSource } from './github-observation/source.ts';
import { GitHubRowHistoryBridge } from './github-observation/row-history.ts';
import type {
  ObservationContext,
  ObservationScope,
  ObservationPreparation,
  GitHubStatusIntent,
} from './github-observation/types.ts';

export interface DeviceGitHubStatusOptions {
  app: App;
  store: BasesStore;
  device: string;
  pairs: PairStore;
  client: LinkClient;
  features: DeviceFeatureSession;
  reads: DeviceGitHubReads;
  source: UploadSource;
  rows: VaultRows;
  open(base: string): boolean;
}
const scopeKey = (scope: ObservationScope) =>
  JSON.stringify([scope.origin, scope.space, scope.base, scope.row, scope.field]);
const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const checkedIntentLine = (intent: GitHubStatusIntent): GitHubStatusLogLine | null => {
  const parsed = parseLogLine(intent.lineText);
  return parsed.kind === 'line' &&
    parsed.line.v === 2 &&
    'githubProof' in parsed.line &&
    same(parsed.line, intent.line) &&
    logLineText(parsed.line) === intent.lineText
    ? parsed.line
    : null;
};
type Ready = Extract<ObservationPreparation, { kind: 'ready' }>;
export interface AppliedDeviceStatus {
  readonly again: boolean;
  readonly status: boolean;
  /** Repeats current repository authority after the final snapshot awaits; does not create a new proof or write. */
  complete(): Promise<{ current(): boolean } | null>;
}

/** Native device assembly. Construct only with its real compatible writer, never as a readiness fallback. */
export class DeviceGitHubStatus {
  readonly #options: DeviceGitHubStatusOptions;
  readonly #contexts = new Map<string, ObservationContext>();
  readonly #observed = new Map<string, Ready>();
  readonly #keys: DeviceGitHubProofKeys;
  readonly #durable: DeviceObservationStore;
  readonly controller: GitHubObservationController;
  readonly #bridge: GitHubRowHistoryBridge;
  #generation = 0;
  #cursor = 0;
  readonly #branches = new Map<string, { value: unknown; version: number }>();
  #disposed = false;
  #recovery: Promise<number> | null = null;
  constructor(options: DeviceGitHubStatusOptions) {
    this.#options = options;
    const { app, store, pairs, client, source } = options;
    if (ROWS_FORMAT < 3 || !store.history) throw new Error('github-compatible-writer-unavailable');
    this.#keys = new DeviceGitHubProofKeys(app, pairs, client);
    this.#durable = new DeviceObservationStore(app, options.device);
    this.controller = new GitHubObservationController(
      this.#durable,
      vaultObservationSource({
        store: () => (this.#disposed ? null : store),
        history: store.history,
        rawHistory: (base) => store.history!.logs.rawHistory(base),
        historyGeneration: () => source.historyGeneration(),
        formatCurrent: () => !this.#disposed && RowFormatLatches.of(app).beforeCommit(),
        context: async (scope) => this.#contexts.get(scopeKey(scope)) ?? null,
        contextCurrent: (_scope, context) => {
          const token = context.token as { current?: () => boolean } | undefined;
          return !this.#disposed && token?.current?.() === true;
        },
      }),
    );
    this.#bridge = new GitHubRowHistoryBridge(this.controller, (_store, file) => {
      const pair = pairs.get(),
        located = locateIn(store.root, file.path);
      const base = located?.kind === 'row' ? store.base(located.baseId) : null,
        field = base?.role?.fields.status;
      if (!pair && base?.template === 'tasks' && base.role?.dev === true && field) {
        const fm = store.frontmatter(file);
        if (
          (typeof rowFormat(fm) === 'number' && (rowFormat(fm) as number) >= 3) ||
          Object.hasOwn(fm, STATUS_RECEIPT_KEY)
        )
          return { kind: 'pending', field };
      }
      return pair && base?.template === 'tasks' && base.role?.dev === true && field
        ? { origin: pair.origin, space: pair.space, base: base.id, row: file.basename, field }
        : null;
    });
    store.history.github = this.#bridge;
    source.statusAnchor = (base, row) => {
      const anchor = this.currentAnchor(base, row);
      return { anchor, current: () => anchor === null || same(anchor, this.currentAnchor(base, row)) };
    };
    source.prepareObservations = (open) => this.prepareOpen(open);
  }
  dispose(): void {
    this.#disposed = true;
    const history = this.#options.store.history;
    if (history?.github === this.#bridge) history.github = null;
    this.#keys.dispose();
    delete this.#options.source.statusAnchor;
    delete this.#options.source.prepareObservations;
    void this.#durable.close();
    this.#contexts.clear();
    this.#observed.clear();
  }
  scope(base: string, row: string, field: string): ObservationScope | null {
    const context = this.#options.features.current();
    return context && this.#options.open(base)
      ? { origin: context.binding.origin, space: context.binding.space, base, row, field }
      : null;
  }
  async #refresh(scope: ObservationScope): Promise<boolean> {
    const { reads, features } = this.#options,
      current = features.current();
    if (!current || current.binding.origin !== scope.origin || current.binding.space !== scope.space)
      return false;
    const service = await reads.row(scope);
    if (!service) return false;
    const keys = await this.#keys.read(scope),
      generation = this.#keys.generation;
    if (keys.why || !service.current() || !features.stillCurrent(current)) return false;
    const token = {
      current: () =>
        !this.#disposed &&
        service.current() &&
        features.stillCurrent(current) &&
        this.#keys.generation === generation,
    };
    const key = scopeKey(scope);
    if (!this.#contexts.has(key) && this.#contexts.size >= 256)
      this.#contexts.delete(this.#contexts.keys().next().value!);
    this.#contexts.set(key, {
      trust: keys.trust,
      service: { value: service.value, anchor: service.anchor, epoch: service.epoch },
      token,
    });
    return true;
  }
  async observe(base: string, row: string): Promise<Ready | null> {
    const field = this.#options.store.base(base)?.role?.fields.status;
    const scope = field && this.scope(base, row, field);
    if (!scope || !(await this.#refresh(scope))) return null;
    const observed = await this.controller.prepare(scope);
    if (observed.kind !== 'ready' || !this.controller.current(observed.token)) return null;
    this.#observed.set(scopeKey(scope), observed);
    return observed;
  }
  currentAnchor(base: string, row: string) {
    const field = this.#options.store.base(base)?.role?.fields.status,
      scope = field && this.scope(base, row, field);
    const observed = scope && this.#observed.get(scopeKey(scope));
    return observed && this.controller.current(observed.token) ? observed.anchor : null;
  }
  async prepareOpen(open: ReadonlySet<string>): Promise<void> {
    if (!this.#options.features.current()) return;
    await this.recoverPending();
    const pending = this.#options.store
      .bases()
      .filter((base) => open.has(base.id) && base.template === 'tasks' && base.role?.dev === true)
      .flatMap((base) => this.#options.source.rows(base.id).map((row) => ({ base: base.id, row })));
    // Bound fresh network probes per round. Unknown rows remain null; rotation lets independent rows progress.
    for (let count = 0; count < Math.min(16, pending.length); count++) {
      const target = pending[this.#cursor++ % pending.length]!;
      if (!this.currentAnchor(target.base, target.row)) await this.observe(target.base, target.row);
    }
  }
  /** Called by the normal upload lifecycle, including startup without a newly delivered write ticket. */
  recoverPending(): Promise<number> {
    if (this.#recovery) return this.#recovery;
    this.#recovery = this.#recoverPending()
      .catch(() => 0)
      .finally(() => {
        this.#recovery = null;
      });
    return this.#recovery;
  }
  async acknowledge(oids: readonly string[]): Promise<void> {
    const connection = this.#options.features.current();
    if (!connection || !oids.length) return;
    const pending = await this.#durable.intents().catch(() => []);
    for (const intent of pending)
      if (
        oids.includes(intent.op.oid) &&
        intent.recipient === connection.binding.pair &&
        intent.scope.origin === connection.binding.origin &&
        intent.scope.space === connection.binding.space &&
        intent.epoch === connection.epoch
      )
        await this.#durable.finishIntent(intent.scope, intent.intentSha256).catch(() => {});
  }
  /** Completion evidence only, retained across restart until the service accepts its ordinary terminal ACK. */
  async recoveredCompletions(
    canCommit: () => boolean,
    existing: ReadonlySet<string> = new Set(),
  ): Promise<{ op: GitHubOpV2; applied: AppliedDeviceStatus }[]> {
    const connection = this.#options.features.current();
    if (!connection || !connection.capabilities.includes('github-history-witness-v1') || !canCommit())
      return [];
    const result: { op: GitHubOpV2; applied: AppliedDeviceStatus }[] = [];
    for (const intent of await this.#durable.intents().catch(() => [])) {
      if (existing.has(intent.op.oid)) continue; // The normal live writer already owns and refreshes this report.
      if (
        intent.recipient !== connection.binding.pair ||
        intent.epoch !== connection.epoch ||
        intent.scope.origin !== connection.binding.origin ||
        intent.scope.space !== connection.binding.space
      )
        continue;
      const current = () => canCommit() && this.#options.features.stillCurrent(connection);
      const applied = await this.#apply(intent.op, null, current, () => false, undefined, intent).catch(
        () => null,
      );
      if (applied && current()) result.push({ op: intent.op, applied });
    }
    return result;
  }
  async #recoverPending(): Promise<number> {
    const { features } = this.#options,
      connection = features.current();
    if (!connection || !features.online() || !connection.capabilities.includes('github-history-witness-v1'))
      return 0;
    let count = 0;
    for (const intent of await this.#durable.intents()) {
      if (
        intent.scope.origin !== connection.binding.origin ||
        intent.scope.space !== connection.binding.space ||
        intent.recipient !== connection.binding.pair ||
        intent.epoch !== connection.epoch ||
        !this.#options.open(intent.scope.base)
      )
        continue;
      if (await this.#durable.serializeIntent(() => this.#recoverIntent(intent)).catch(() => false)) count++;
    }
    return count;
  }
  async #recoverIntent(intent: GitHubStatusIntent): Promise<boolean> {
    const { store, source, features, reads, rows, app } = this.#options,
      scope = intent.scope,
      op = intent.op;
    const connection = features.current();
    if (
      !connection ||
      !features.online() ||
      this.#disposed ||
      !store.history ||
      connection.binding.origin !== scope.origin ||
      connection.binding.space !== scope.space ||
      connection.binding.pair !== intent.recipient ||
      connection.epoch !== intent.epoch ||
      !this.#options.open(scope.base)
    )
      return false;
    const file = rows.file(scope.base, scope.row),
      row = await rows.read(scope.base, scope.row);
    const receipt = readGitHubRowReceipt(row?.fm[STATUS_RECEIPT_KEY]);
    // This is a post-CAS path only. Preimage/legacy/unknown/other-writer evidence waits for normal authorization.
    if (
      !file ||
      !row ||
      row.formatHeld !== false ||
      receipt.kind !== 'writer' ||
      receipt.writer.dev !== this.#options.device ||
      receipt.writer.intentSha256 !== intent.intentSha256 ||
      receipt.receipt.proofSha256 !== intent.proofSha256 ||
      receipt.receipt.oid !== op.oid
    )
      return false;
    const raw = await source.schema(scope.base),
      policy = await source.policy(scope.base);
    if (!raw || !policy || raw.base.agents !== true) return false;
    const config = await evaluateGithubConfig(raw.base, raw.fields);
    if (config.kind !== 'known' || config.digest !== op.source.configDigest) return false;
    const consent = features.inspectConfiguration({ id: scope.base, agents: true }, policy, config.digest, [
      'github-v1',
      'op-v2',
      'github-history-witness-v1',
    ]);
    if (consent.kind !== 'ready' || !features.stillCurrent(connection)) return false;
    const repository = await reads.repository(intent.issued),
      witness = await reads.historyWitness(op, intent.issued);
    if (!repository || !witness || witness.policyAt !== policy.at) return false;
    const keys = await this.#keys.read(scope),
      generation = this.#keys.generation;
    if (keys.why || !repository.current() || !witness.current()) return false;
    const version = store.rowVersion(file.path),
      sight = source.sightGeneration(),
      historyGeneration = source.historyGeneration();
    const current = () =>
      !this.#disposed &&
      features.online() &&
      features.stillCurrent(connection) &&
      this.#options.open(scope.base) &&
      repository.current() &&
      witness.current() &&
      this.#keys.generation === generation &&
      store.rowVersion(file.path) === version &&
      source.sightGeneration() === sight &&
      source.historyGeneration() === historyGeneration &&
      RowFormatLatches.of(app).beforeCommit();
    this.#contexts.set(scopeKey(scope), { trust: keys.trust, service: null, token: { current } });
    await this.#bridge.flush();
    const permit = await this.controller.beforeJournalRecovery(scope, intent, {
      anchor: witness.anchor,
      current,
    });
    if (permit.kind !== 'ready' || !current()) return false;
    const line = checkedIntentLine(intent);
    if (!line) return false;
    return store.history.appendGitHubJournal(store, scope.base, scope.row, line, file, permit);
  }
  async apply(
    op: GitHubOpV2,
    ticket: DeviceDelivery | null,
    canCommit: () => boolean,
    beforeMutation: () => boolean = () => true,
  ): Promise<AppliedDeviceStatus | null> {
    return this.#apply(op, ticket, canCommit, beforeMutation);
  }
  async #apply(
    op: GitHubOpV2,
    ticket: DeviceDelivery | null,
    canCommit: () => boolean,
    beforeMutation: () => boolean,
    prepared?: GitHubStatusIntent,
    completionOnly?: GitHubStatusIntent,
  ): Promise<AppliedDeviceStatus | null> {
    if (!op.githubProof) return this.#applyLinks(op, ticket, canCommit, beforeMutation);
    const { store, source, features, reads, rows, app } = this.#options;
    if (!op.githubProof || op.do.length !== 1 || op.do[0]?.k !== 'set' || !store.history || !canCommit())
      return null;
    const step = op.do[0],
      delivery = completionOnly
        ? { issued: completionOnly.issued, current: canCommit }
        : currentDeviceDelivery(ticket, op);
    if (!delivery || delivery.issued.binding.kind !== 'github') return null;
    const raw = await source.schema(op.base),
      policy = await source.policy(op.base);
    if (!raw || !policy) return null;
    const config = await evaluateGithubConfig(raw.base, raw.fields);
    if (config.kind !== 'known') return null;
    if (raw.base.agents !== true) return null;
    const consent = features.inspectConfiguration({ id: op.base, agents: true }, policy, config.digest, [
      'github-v1',
      'op-v2',
    ]);
    if (consent.kind !== 'ready') return null;
    const expectedAck = expectedFeatureAck({ id: op.base, agents: true }, policy, config.digest, {
      space: consent.current.binding.space,
      epoch: consent.current.epoch,
    });
    const expectedPolicyAck = readFeaturePolicyAck({
      base: op.base,
      at: policy.at,
      digest: config.digest,
      epoch: consent.current.epoch,
    });
    if (!expectedPolicyAck) return null;
    const scope = this.scope(op.base, op.row, step.f);
    if (!scope) return null;
    const recoveryEnabled = consent.current.capabilities.includes('github-history-witness-v1');
    const reserved = recoveryEnabled ? (await this.#durable.read(scope)).intent : undefined;
    if (reserved && (!same(reserved.op, op) || !same(reserved.issued, delivery.issued))) return null;
    if (completionOnly && (!reserved || !same(reserved, completionOnly))) return null;
    if (reserved && !prepared && !completionOnly) {
      await this.recoverPending();
      // A pre-CAS intent still goes through all ordinary first-application gates below.
    }
    const observed = await this.observe(op.base, op.row);
    if (!observed || !this.controller.canCommit(observed.token)) return null;
    const repository = await reads.repository(delivery.issued);
    if (!repository) return null;
    const file = rows.file(op.base, op.row),
      read = await rows.read(op.base, op.row);
    if (!file || !read || read.formatHeld !== false) return null;
    if (completionOnly) {
      const actual = readGitHubRowReceipt(read.fm[STATUS_RECEIPT_KEY]);
      if (
        actual.kind !== 'writer' ||
        actual.writer.dev !== this.#options.device ||
        actual.writer.intentSha256 !== completionOnly.intentSha256 ||
        (await this.#durable.read(scope)).baseline?.pin !== completionOnly.pin
      )
        return null;
    }
    const field = raw.fields.map(parseField).find((f) => f?.id === step.f),
      key = field && noteKey(field.prop);
    if (!field || !key) return null;
    const rawParts = await store.history.logs.rawHistory(op.base);
    const lines = await store.history.logs.rowLines(op.base, op.row);
    const owner = store.people?.me();
    const rowVersion = store.rowVersion(file.path),
      sightGeneration = source.sightGeneration(),
      historyGeneration = source.historyGeneration();
    const active = () =>
      !this.#disposed &&
      canCommit() &&
      this.#options.open(op.base) &&
      delivery.current() &&
      features.stillCurrent(consent.current) &&
      repository.current() &&
      source.sightGeneration() === sightGeneration &&
      source.historyGeneration() === historyGeneration &&
      store.rowVersion(file.path) === rowVersion &&
      RowFormatLatches.of(app).beforeCommit() &&
      this.controller.canCommit(observed.token);
    const current: V2Current = {
      generation: ++this.#generation,
      recipient: { id: consent.current.binding.pair, space: scope.space, epoch: consent.current.epoch },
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
      capabilities: consent.current.capabilities,
      base: raw.base,
      fields: raw.fields,
      row: {
        base: op.base,
        id: op.row,
        fm: read.fm,
        comments: read.comments,
        formatHeld: false,
        ownerAccepted: !!owner && !!acceptance(historyEntries(lines), field, owner.id, read.fm[key]),
        owner: owner ? { id: owner.id, name: owner.name } : null,
      },
      policy,
      configAck: features.acknowledgement(op.base),
      expectedAck,
      policyAck: consent.ack,
      expectedPolicyAck,
      github: {
        repositoryIds: [repository.status.repositoryId],
        installationBinding: {
          installationId: repository.status.installationId,
          authorizationFence: repository.status.authorizationFence,
          space: scope.space,
          active: true,
          suspended: false,
          repositoryIds: [repository.status.repositoryId],
        },
        repository: {
          id: op.source.repositoryId,
          pullNumber: op.source.pullNumber,
          headSha: op.source.headSha,
          stateDigest: op.source.stateDigest,
          signal: op.source.signal,
          url: '',
          branch: '',
        },
        statusAnchor: observed.anchor,
        trust: this.#contexts.get(scopeKey(scope))!.trust,
      },
    };
    const wire: StatusWireInput = {
      scope: { space: scope.space, base: op.base, row: op.row, field: step.f },
      signal: op.source.signal,
      baseJson: raw.base,
      fields: raw.fields,
      current: read.fm[key] ?? null,
      history: {
        lines: rawParts.flatMap((part) => part.text.split('\n').filter(Boolean)),
        complete: true,
        settled: true,
      },
      sight: source.sight(
        new Set(
          source
            .bases()
            .filter((b) => this.#options.open(b.id))
            .map((b) => b.id),
        ),
      ),
      selected: { was: step.was, now: step.now },
      readContext: () => ({
        scope: { space: scope.space, base: op.base, row: op.row, field: step.f },
        configDigest: active() ? config.digest : null,
        confirmedConfigDigest: features.configurationAcknowledgement(op.base)?.digest ?? null,
        sightGeneration: source.sightGeneration(),
      }),
    };
    const readCurrent = () => {
      if (!active()) throw new WriteRefused();
      return current;
    };
    const ports = { readCurrent, statusWire: () => wire };
    const completed = await verifyAppliedGitHubStatus(op, ports, readStep);
    const again = completed.kind === 'complete';
    // A persisted delivery is continuity evidence only. This branch cannot authorize, mutate or append anything.
    if (completionOnly && !again) return null;
    const authorization = again ? null : await authorizeOpV2(op, ports, readStep);
    if ((!again && authorization?.kind !== 'allowed') || !active()) return null;
    const savedLine = reserved ? checkedIntentLine(reserved) : null;
    if (reserved && !savedLine) return null;
    const line = savedLine
      ? { ok: true as const, line: savedLine }
      : buildGitHubStatusLine(op.githubProof, {
          ...store.history.logs.head(),
          ...(op.by ? { by: op.by } : {}),
        });
    if (!line.ok) return null;
    if (!again && recoveryEnabled && !prepared) {
      const baseline = (await this.#durable.read(scope)).baseline;
      const hash = await operationHash(op),
        proofSha256 = await gitHubStatusProofHash(op.githubProof);
      if (!baseline || !hash || !proofSha256 || hash !== delivery.issued.operationHash || !active())
        return null;
      const payload = {
        v: 1 as const,
        scope,
        device: this.#options.device,
        epoch: consent.current.epoch,
        recipient: consent.current.binding.pair,
        pin: baseline.pin,
        operationHash: hash,
        proofSha256,
        nonce: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
        op,
        issued: delivery.issued,
        line: line.line,
        lineText: logLineText(line.line),
        before: { value: read.fm[key] ?? null, receipt: read.fm[STATUS_RECEIPT_KEY] ?? null },
        baseline,
        history: await Promise.all(
          rawParts.map(async (part) => ({
            part: part.part,
            bytes: part.bytes,
            sha256: await sha256Hex(part.text),
          })),
        ),
      };
      const intentSha256 = await statusIntentHash(payload);
      if (!intentSha256 || !active()) return null;
      const kept = await this.#durable.reserveIntent(scope, { ...payload, intentSha256 });
      if (!kept || !same(kept.op, op) || !same(kept.issued, delivery.issued)) return null;
      // Persistence invalidates prepared tokens. Repeat ordinary authority, actual row and all fences afresh.
      return this.#apply(op, ticket, canCommit, beforeMutation, kept);
    }
    const expected: GitHubStatusPayload = {
      space: scope.space,
      epoch: consent.current.epoch,
      oid: op.oid,
      base: op.base,
      row: op.row,
      field: step.f,
      was: step.was,
      now: step.now as GitHubStatusPayload['now'],
      source: op.source,
    };
    if (
      prepared &&
      !again &&
      (!same(prepared.before, {
        value: read.fm[key] ?? null,
        receipt: read.fm[STATUS_RECEIPT_KEY] ?? null,
      }) ||
        !same(prepared.baseline, (await this.#durable.read(scope)).baseline) ||
        !same(
          prepared.history,
          await Promise.all(
            rawParts.map(async (part) => ({
              part: part.part,
              bytes: part.bytes,
              sha256: await sha256Hex(part.text),
            })),
          ),
        ) ||
        !active())
    )
      return null;
    if (
      !again &&
      authorization?.kind === 'allowed' &&
      (await store.writeAuthorizedGitHubStatus(
        file,
        op,
        authorization.permit,
        readCurrent,
        () => active() && beforeMutation(),
        prepared ? { dev: this.#options.device, intentSha256: prepared.intentSha256 } : undefined,
      )) !== 'written'
    )
      return null;
    const applied = completionOnly
      ? await store.history.github!.applied(store, file, expected, op.githubProof)
      : reserved
        ? await this.#durable.serializeIntent(() =>
            store.history!.appliedGitHub(store, op.base, op.row, line.line, file, expected),
          )
        : await store.history.appliedGitHub(store, op.base, op.row, line.line, file, expected);
    if (applied.kind !== 'ready') return null;
    this.#observed.set(scopeKey(scope), applied);
    return {
      again,
      status: true,
      complete: async () => {
        const fresh = await reads.repository(delivery.issued);
        const latest = await source.schema(op.base),
          freshPolicy = await source.policy(op.base);
        const current = () =>
          !!fresh &&
          fresh.current() &&
          canCommit() &&
          delivery.current() &&
          this.#options.open(op.base) &&
          features.stillCurrent(consent.current) &&
          same(raw, latest) &&
          same(policy, freshPolicy) &&
          this.controller.current(applied.token) &&
          RowFormatLatches.of(app).beforeCommit();
        return current() ? { current } : null;
      },
    };
  }

  async #applyLinks(
    op: GitHubOpV2,
    ticket: DeviceDelivery | null,
    canCommit: () => boolean,
    beforeMutation: () => boolean,
  ): Promise<AppliedDeviceStatus | null> {
    const { app, store, source, features, reads, rows } = this.#options,
      history = store.history;
    const delivery = currentDeviceDelivery(ticket, op),
      connection = features.current();
    if (
      !history ||
      !delivery ||
      !connection ||
      !features.online() ||
      !canCommit() ||
      !connection.capabilities.includes('github-v1') ||
      !connection.capabilities.includes('op-v2') ||
      !this.#options.open(op.base)
    )
      return null;
    const raw = await source.schema(op.base),
      policy = await source.policy(op.base);
    if (!raw || !policy) return null;
    const repository = await reads.repository(delivery.issued);
    const file = rows.file(op.base, op.row),
      read = await rows.read(op.base, op.row);
    if (!repository || !file || !read || read.formatHeld !== false) return null;
    const add = op.do.find((step) => step.k === 'add'),
      branch = op.do.find((step) => step.k === 'set');
    const url =
      add?.k === 'add' && add.items.length === 1 && typeof add.items[0] === 'string' ? add.items[0] : '';
    if (
      add &&
      !new RegExp(`^https://github\\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/${op.source.pullNumber}$`).test(
        url,
      )
    )
      return null;
    if (branch && typeof branch.now !== 'string') return null;
    const branchKey = JSON.stringify([op.base, op.row, branch?.f]);
    // The signed ownership bit is independent server evidence; local continuity is required as well.
    if (branch && branch.was !== null && branch.was !== '') {
      const owned = this.#branches.get(branchKey);
      if (!owned || owned.version !== store.rowVersion(file.path) || !same(owned.value, branch.was))
        return null;
    }
    const version = store.rowVersion(file.path),
      sightGeneration = source.sightGeneration();
    await history.logs.rawHistory(op.base);
    const historyGeneration = source.historyGeneration();
    const active = () =>
      !this.#disposed &&
      canCommit() &&
      delivery.current() &&
      features.stillCurrent(connection) &&
      repository.current() &&
      this.#options.open(op.base) &&
      source.sightGeneration() === sightGeneration &&
      source.historyGeneration() === historyGeneration &&
      store.rowVersion(file.path) === version &&
      RowFormatLatches.of(app).beforeCommit();
    const ack = features.acknowledgement(op.base);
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
      base: raw.base,
      fields: raw.fields,
      row: {
        base: op.base,
        id: op.row,
        fm: read.fm,
        comments: read.comments,
        ownerAccepted: false,
        formatHeld: false,
        owner: store.people ? { id: store.people.me().id, name: store.people.me().name } : null,
      },
      policy,
      configAck: ack,
      expectedAck: ack,
      github: {
        repositoryIds: [repository.status.repositoryId],
        installationBinding: {
          installationId: repository.status.installationId,
          authorizationFence: repository.status.authorizationFence,
          space: connection.binding.space,
          active: true,
          suspended: false,
          repositoryIds: [repository.status.repositoryId],
        },
        // These are the immutable native delivery's effect facts, bound by its separately verified full op hash.
        repository: {
          id: op.source.repositoryId,
          pullNumber: op.source.pullNumber,
          url,
          branch: branch && typeof branch.now === 'string' ? branch.now : '',
          headSha: op.source.headSha,
          stateDigest: op.source.stateDigest,
          signal: op.source.signal,
        },
        statusAnchor: null,
        trust: {
          origin: connection.binding.origin,
          space: connection.binding.space,
          serviceKey: connection.binding.serviceKey,
        },
      },
    };
    const readCurrent = () => {
      if (!active()) throw new WriteRefused();
      return current;
    };
    const authorization = await authorizeOpV2(op, { readCurrent }, readStep);
    if (authorization.kind === 'hold' || !active()) return null;
    const skipped: string | null = authorization.kind === 'skip' ? authorization.why : null;
    const projected =
      authorization.kind === 'allowed' ? projectAuthorizedV2(authorization.permit, op, current) : null;
    if (!skipped && (!projected || authorization.kind !== 'allowed')) return null;
    if (
      authorization.kind === 'allowed' &&
      (await store.writeAuthorizedGitHubLinks(
        file,
        op,
        authorization.permit,
        readCurrent,
        () => active() && beforeMutation(),
      )) !== 'written'
    )
      return null;
    const actions: LogAction[] = skipped
      ? [{ op: 'op.skip', row: op.row, oid: op.oid, why: skipped }]
      : op.do.map((step) => {
          const field = store.fields(op.base).find((field) => field.id === step.f),
            key = field && noteKey(field.prop);
          if (!key || !projected) throw new WriteRefused();
          return {
            op: 'row.set',
            row: op.row,
            f: step.f,
            was: logValue(read.fm[key]),
            now: logValue(projected.fm[key]),
            via: 'svc',
            oid: op.oid,
            ...(op.by ? { by: op.by } : {}),
          };
        });
    if (skipped && (!active() || !beforeMutation())) return null;
    history.applied(store, op.base, op.row, actions, file);
    await history.logs.flush(op.base);
    if (branch && !skipped)
      this.#branches.set(branchKey, { value: branch.now, version: store.rowVersion(file.path) });
    const durable = await history.operation(op.base, op.oid);
    if (
      durable.length !== actions.length ||
      durable.some(
        (entry, index) =>
          !Object.entries(actions[index]!).every(([key, value]) =>
            same(value, (entry.line as unknown as Record<string, unknown>)[key]),
          ),
      )
    )
      return null;
    return {
      again: false,
      status: false,
      complete: async () => {
        const latest = await source.schema(op.base),
          freshPolicy = await source.policy(op.base);
        await history.logs.rawHistory(op.base);
        const proof = await history.operation(op.base, op.oid);
        if (
          proof.length !== actions.length ||
          proof.some(
            (entry, index) =>
              !Object.entries(actions[index]!).every(([key, value]) =>
                same(value, (entry.line as unknown as Record<string, unknown>)[key]),
              ),
          )
        )
          return null;
        const durableHistory = source.historyGeneration();
        const row = await rows.read(op.base, op.row);
        if (
          !row ||
          (!skipped &&
            !op.do.every((step) => {
              const field = store.fields(op.base).find((field) => field.id === step.f),
                key = field && noteKey(field.prop);
              if (!key) return false;
              const actual = row.fm[key];
              return step.k === 'set'
                ? same(actual, step.now)
                : Array.isArray(actual) && step.items.every((item) => actual.includes(item));
            }))
        )
          return null;
        const durableVersion = store.rowVersion(file.path);
        // Later legitimate heads may change other fields of this row. Re-capture their current postimage and the
        // exact persisted consequence rather than retaining the earlier mutation's now-obsolete whole-row token.
        const fresh = await reads.repository(delivery.issued);
        const current = () =>
          !!fresh &&
          fresh.current() &&
          canCommit() &&
          delivery.current() &&
          features.stillCurrent(connection) &&
          this.#options.open(op.base) &&
          source.sightGeneration() === sightGeneration &&
          source.historyGeneration() === durableHistory &&
          store.rowVersion(file.path) === durableVersion &&
          same(raw, latest) &&
          same(policy, freshPolicy) &&
          !!row &&
          same(row.fm, store.frontmatter(file)) &&
          RowFormatLatches.of(app).beforeCommit();
        return current() ? { current } : null;
      },
    };
  }
}
