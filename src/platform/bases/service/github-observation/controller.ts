import { isLogValue, LINE_MAX, type LogValue } from '../../../../core/bases/log/value.ts';
import { parsePartName, comparePartNames } from '../../../../core/bases/log/parts.ts';
import { exactCanonicalJson, stableJson } from '../../../../core/link/canonical.ts';
import {
  classifyGitHubStatusObservation,
  classifyHistoricalGitHubStatusLine,
  readGitHubRowReceipt,
  parseGitHubStatusPayload,
  parseGitHubStatusProof,
  verifyLiveGitHubStatusProof,
  type GitHubStatusPayload,
  type GitHubProofTrust,
  type GitHubStatusReceipt,
  type HistoricalGitHubClass,
} from '../../../../core/link/github-proof.ts';
import { keyFingerprint, sha256Hex } from '../../../../core/link/sign.ts';
import {
  computeStatusAnchor,
  sameStatusAnchor,
  parseStatusAnchor,
  statusId,
  statusEventHash,
  statusEventProjection,
  type KnownStatusAnchor,
} from '../../../../core/link/status-anchor.ts';
import {
  after,
  advanceFrontier,
  frontierId,
  readObservationHistory,
  verifyFrontier,
  type ObservationHistory,
  type HistoryEntry,
} from './history.ts';
import { DeviceObservationStore } from './store.ts';
import { snapshotScope, unboundScope } from './types.ts';
import type {
  ObservationBaseline,
  ObservationContext,
  ObservationPreparation,
  ObservationRecord,
  ObservationRow,
  ObservationScope,
  ObservationSource,
  ObservationToken,
  PendingObservation,
  AppliedObservationPermit,
  GitHubStatusIntent,
} from './types.ts';
import { readStatusIntent } from './intent.ts';

const equal = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const localReceipt = (value: unknown): GitHubStatusReceipt | null => {
  const parsed = readGitHubRowReceipt(value);
  return parsed.kind === 'legacy' || parsed.kind === 'writer' ? parsed.receipt : null;
};
const literal = (value: unknown): value is LogValue =>
  isLogValue(value) &&
  (value === null || typeof value !== 'object' || Array.isArray(value)) &&
  exactCanonicalJson(value, LINE_MAX) !== null;
const pending = (why: string): Extract<ObservationPreparation, { kind: 'pending' }> => ({
  kind: 'pending',
  why,
});
type Own = Extract<HistoricalGitHubClass, { kind: 'own' }>;
const stage = { opened: 0, approved: 1, merged: 2 } as const;
/** A status chain moves forward by its signed stage, never by a device clock. Duplicate deliveries are one step. */
function orderedOwn(values: readonly Own[]): Own[] | null {
  const unique = [...new Map(values.map((value) => [value.hash, value])).values()].sort(
    (a, b) => stage[a.proof.payload.source.signal] - stage[b.proof.payload.source.signal],
  );
  for (let index = 1; index < unique.length; index++) {
    const previous = unique[index - 1]!,
      current = unique[index]!;
    if (
      stage[current.proof.payload.source.signal] <= stage[previous.proof.payload.source.signal] ||
      !equal(previous.proof.payload.now, current.proof.payload.was)
    )
      return null;
  }
  return unique;
}
interface Frame {
  scope: ObservationScope;
  row: ObservationRow;
  context: ObservationContext;
  history: ObservationHistory;
  historyGeneration: number;
  revision: number;
  witness: object | null;
  unboundRevision: number;
  durableGeneration: number;
  pin: string;
  anchor: KnownStatusAnchor;
  classified: Map<string, HistoricalGitHubClass>;
  paused: boolean;
  invalidated?: boolean;
}
type GuardFrame = Omit<Frame, 'history' | 'classified' | 'pin'>;
type ExternalCursor = NonNullable<ObservationBaseline['externalCursor']>;
interface ExternalEvent {
  hash: string;
  entry: HistoryEntry;
  cursor: ExternalCursor;
}
interface ExternalEvidence {
  ids: Map<string, string>;
  matches: Map<string, ExternalEvent>;
  problem?: string;
}
const beforeExternal = (left: ExternalCursor, right: ExternalCursor): boolean => {
  const a = parsePartName(left.part),
    b = parsePartName(right.part);
  return (
    !!a &&
    !!b &&
    a.device === left.dev &&
    b.device === right.dev &&
    left.dev === right.dev &&
    (comparePartNames(a, b) < 0 || (left.part === right.part && left.to <= right.from))
  );
};

/** Device-local attribution only. It never sends a value, skips/ACKs an operation, or grants owner acceptance. */
export class GitHubObservationController {
  readonly store: DeviceObservationStore;
  readonly #source: ObservationSource;
  readonly #tokens = new WeakMap<object, GuardFrame>();
  readonly #proofs = new Map<string, HistoricalGitHubClass>();
  readonly #trusts = new Map<string, GitHubProofTrust>();
  readonly #runs = new Map<string, Promise<ObservationPreparation>>();
  constructor(store: DeviceObservationStore, source: ObservationSource) {
    this.store = store;
    this.#source = source;
  }

  capture(
    scope: ObservationScope,
    value: unknown,
    receipt: unknown,
    authored = false,
    was?: unknown,
    confirmed = true,
  ): Promise<void> {
    return this.store.capture(snapshotScope(scope), {
      now: value,
      receipt,
      authored,
      confirmed,
      ...(authored ? { was } : {}),
    });
  }
  /** Post-write durability guard, not operation authorization/ACK. Historical bootstrap alone is insufficient. */
  applied(
    scope: ObservationScope,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<ObservationPreparation> {
    const operation = parseGitHubStatusPayload(expected),
      signed = parseGitHubStatusProof(proof);
    if (!operation || !signed) return Promise.resolve(pending('github-applied-shape'));
    return this.#applied(snapshotScope(scope), operation, signed).catch(() =>
      pending('github-applied-unavailable'),
    );
  }
  /** Checks the live operation and the already applied exact file receipt BEFORE its first history append. */
  async beforeApplied(
    scope: ObservationScope,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<AppliedObservationPermit> {
    scope = snapshotScope(scope);
    const operation = parseGitHubStatusPayload(expected),
      signed = parseGitHubStatusProof(proof);
    if (!operation || !signed || equal(operation.was, operation.now)) return pending('github-applied-shape');
    if (
      operation.space !== scope.space ||
      operation.base !== scope.base ||
      operation.row !== scope.row ||
      operation.field !== scope.field
    )
      return pending('github-applied-scope');
    await this.store.ready();
    const witness = this.store.witness(),
      revision = this.store.revision(scope),
      unboundRevision = this.store.revision(unboundScope(scope));
    const unbound = await this.store.read(unboundScope(scope));
    const bindingProblem = this.#unboundBinding(scope, unbound);
    if (bindingProblem) return pending(bindingProblem);
    if (unbound.pending.length || unbound.overflow || !this.store.settled(unboundScope(scope)))
      return pending('github-observation-unbound-scope');
    const context = await this.#source.context(scope);
    if (
      !context?.service ||
      context.trust.origin !== scope.origin ||
      context.trust.space !== scope.space ||
      !this.#source.contextCurrent(scope, context)
    )
      return pending('github-applied-context');
    const verified = await verifyLiveGitHubStatusProof(signed, operation, context.trust, {
      epoch: context.service.epoch,
    });
    if (!verified.ok) return pending(verified.why);
    const historyGeneration = this.#source.historyGeneration(scope);
    let history: ObservationHistory;
    try {
      history = readObservationHistory(await this.#source.readHistory(scope), scope);
    } catch {
      return pending('github-applied-history-unavailable');
    }
    const classes = new Map<string, HistoricalGitHubClass>();
    for (const entry of history.sorted) {
      const classified = await classifyHistoricalGitHubStatusLine(entry.line, scope, context.trust);
      if (classified.kind === 'unknown') return pending(classified.why);
      classes.set(stableJson(entry.line), classified);
    }
    const anchor = await computeStatusAnchor({
      ...scope,
      complete: true,
      settled: true,
      lines: history.sorted.map((entry) => entry.line),
      classify: async (line) =>
        classes.get(stableJson(line)) ?? { kind: 'unknown', why: 'github-history-unclassified' },
    });
    if (
      !anchor.anchor ||
      !sameStatusAnchor(anchor.anchor, operation.source.statusAnchor, scope.field) ||
      !sameStatusAnchor(anchor.anchor, context.service.anchor, scope.field)
    )
      return pending('github-applied-anchor');
    const record = await this.store.read(scope),
      baseline = record.baseline;
    if (baseline && !(await verifyFrontier(history, baseline.frontier)))
      return pending('github-applied-frontier');
    const replay =
      baseline?.lastReceipt?.oid === operation.oid &&
      baseline.lastReceipt.proofSha256 === verified.hash &&
      equal(baseline.value, operation.now);
    if (
      !baseline ||
      record.paused ||
      record.overflow ||
      (!replay && !equal(baseline.value, operation.was)) ||
      record.pending.length > (replay ? 0 : 1)
    )
      return pending('github-applied-observation');
    const head = record.pending[0];
    if (
      head &&
      (head.authored ||
        !head.wasKnown ||
        !equal(head.was, operation.was) ||
        !equal(head.now, operation.now) ||
        !equal(localReceipt(head.receipt), {
          v: 1,
          field: scope.field,
          oid: operation.oid,
          proofSha256: verified.hash,
        }))
    )
      return pending('github-applied-observation');
    const row = await this.#source.readRow(scope),
      receipt = localReceipt(row?.receipt);
    if (
      !row ||
      (row.format !== 3 && row.format !== 4) ||
      !equal(row.value, operation.now) ||
      !receipt ||
      receipt.field !== scope.field ||
      receipt.oid !== operation.oid ||
      receipt.proofSha256 !== verified.hash
    )
      return pending('github-applied-not-applied');
    let invalid = false;
    const current = () => {
      if (invalid) return false;
      try {
        if (
          !this.store.current(witness) ||
          !this.store.settled(scope) ||
          !this.store.settled(unboundScope(scope)) ||
          this.store.revision(unboundScope(scope)) !== unboundRevision ||
          this.store.revision(scope) !== revision ||
          !this.#source.contextCurrent(scope, context) ||
          !this.#source.rowCurrent(scope, row) ||
          this.#source.historyGeneration(scope) !== historyGeneration
        )
          invalid = true;
      } catch {
        invalid = true;
      }
      return !invalid;
    };
    return current() ? { kind: 'ready', current } : pending('github-applied-changed');
  }
  /** Narrow journal-only guard. A witness never becomes a known row-status or a new row mutation permit. */
  async beforeJournalRecovery(
    scope: ObservationScope,
    rawIntent: GitHubStatusIntent,
    authority: { anchor: KnownStatusAnchor; current(): boolean },
  ): Promise<AppliedObservationPermit> {
    const intent = await readStatusIntent(rawIntent);
    if (
      !intent ||
      !equal(intent.scope, snapshotScope(scope)) ||
      intent.device !== this.store.device ||
      !authority.current()
    )
      return pending('github-recovery-intent');
    await this.store.ready();
    const revision = this.store.revision(scope),
      unboundRevision = this.store.revision(unboundScope(scope)),
      localWitness = this.store.witness();
    const context = await this.#source.context(scope);
    if (
      !context ||
      !this.#source.contextCurrent(scope, context) ||
      context.trust.origin !== scope.origin ||
      context.trust.space !== scope.space ||
      (await keyFingerprint(context.trust.serviceKey!)) !== intent.pin
    )
      return pending('github-recovery-context');
    const expected = intent.op.githubProof!.payload;
    const verified = await verifyLiveGitHubStatusProof(intent.op.githubProof, expected, context.trust, {
      epoch: intent.epoch,
    });
    if (
      !verified.ok ||
      verified.hash !== intent.proofSha256 ||
      !sameStatusAnchor(authority.anchor, expected.source.statusAnchor, scope.field)
    )
      return pending('github-recovery-proof');
    const historyGeneration = this.#source.historyGeneration(scope);
    const history = readObservationHistory(await this.#source.readHistory(scope), scope);
    if (!(await verifyFrontier(history, intent.history))) return pending('github-recovery-prefix');
    // A new relevant event, including a manual ABA, defeats the old causal intent even when its final value matches.
    if (history.entries.some((entry) => after(entry, intent.history) && !equal(entry.line, intent.line)))
      return pending('github-recovery-intervening-history');
    const record = await this.store.read(scope),
      baseline = record.baseline;
    const unbound = await this.store.read(unboundScope(scope));
    if (
      !baseline ||
      !equal(baseline, intent.baseline) ||
      !equal(record.intent, intent) ||
      record.paused ||
      record.overflow ||
      record.pending.length > 1 ||
      unbound.pending.length ||
      unbound.overflow ||
      this.#unboundBinding(scope, unbound)
    )
      return pending('github-recovery-observation');
    const row = await this.#source.readRow(scope),
      receipt = readGitHubRowReceipt(row?.receipt);
    if (
      !row ||
      (row.format !== 3 && row.format !== 4) ||
      !equal(row.value, expected.now) ||
      receipt.kind !== 'writer' ||
      receipt.writer.dev !== intent.device ||
      receipt.writer.intentSha256 !== intent.intentSha256 ||
      receipt.receipt.oid !== expected.oid ||
      receipt.receipt.field !== scope.field ||
      receipt.receipt.proofSha256 !== intent.proofSha256
    )
      return pending('github-recovery-not-own');
    const head = record.pending[0];
    if (
      head &&
      (head.authored ||
        !head.wasKnown ||
        !equal(head.was, expected.was) ||
        !equal(head.now, expected.now) ||
        !equal(head.receipt, row.receipt))
    )
      return pending('github-recovery-fifo');
    const current = () =>
      authority.current() &&
      this.store.current(localWitness) &&
      this.store.settled(scope) &&
      this.store.settled(unboundScope(scope)) &&
      this.store.revision(scope) === revision &&
      this.store.revision(unboundScope(scope)) === unboundRevision &&
      this.#source.contextCurrent(scope, context) &&
      this.#source.rowCurrent(scope, row) &&
      this.#source.historyGeneration(scope) === historyGeneration;
    return current() ? { kind: 'ready', current } : pending('github-recovery-changed');
  }
  async #applied(
    scope: ObservationScope,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<ObservationPreparation> {
    if (
      expected.space !== scope.space ||
      expected.base !== scope.base ||
      expected.row !== scope.row ||
      expected.field !== scope.field
    )
      return pending('github-applied-scope');
    const result = await this.prepare(scope);
    if (result.kind === 'pending') return result;
    // prepare owns one current service snapshot. A fresh nonce-bound read here would revoke its own token.
    const context = this.#tokens.get(result.token.id)?.context;
    if (!context?.service || context.trust.origin !== scope.origin || !this.current(result.token))
      return pending('github-applied-context');
    const verified = await verifyLiveGitHubStatusProof(proof, expected, context.trust, {
      epoch: context.service.epoch,
    });
    if (!verified.ok) return pending(verified.why);
    const record = await this.store.read(scope),
      receipt = record.baseline?.lastReceipt;
    if (
      !receipt ||
      receipt.oid !== expected.oid ||
      receipt.proofSha256 !== verified.hash ||
      !equal(record.baseline?.value, expected.now) ||
      !equal(localReceipt(record.baseline?.observedReceipt), receipt) ||
      !sameStatusAnchor(expected.source.statusAnchor, result.anchor, scope.field) ||
      !this.#source.contextCurrent(scope, context) ||
      !this.current(result.token)
    )
      return pending('github-applied-not-current');
    return result;
  }
  #current(frame: GuardFrame): boolean {
    if (frame.invalidated) return false;
    try {
      const current =
        this.store.settled(frame.scope) &&
        this.store.settled(unboundScope(frame.scope)) &&
        this.store.revision(unboundScope(frame.scope)) === frame.unboundRevision &&
        this.store.current(frame.witness) &&
        this.store.revision(frame.scope) === frame.revision &&
        this.#source.historyGeneration(frame.scope) === frame.historyGeneration &&
        this.#source.rowCurrent(frame.scope, frame.row) &&
        this.#source.contextCurrent(frame.scope, frame.context);
      if (!current) frame.invalidated = true;
      return current;
    } catch {
      frame.invalidated = true;
      return false;
    }
  }
  canCommit(token: ObservationToken): boolean {
    if (!this.current(token)) return false;
    const frame = this.#tokens.get(token.id)!;
    return !frame.paused && !!frame.context.service && statusId(frame.context.service.epoch);
  }
  /** Publishing a known manual anchor is allowed; applying a new status through a paused row is not. */
  current(token: ObservationToken): boolean {
    if (!token || typeof token !== 'object' || !token.id || typeof token.id !== 'object') return false;
    const frame = this.#tokens.get(token.id);
    return (
      !!frame &&
      token.observationGeneration === frame.durableGeneration &&
      token.historyGeneration === frame.historyGeneration &&
      sameStatusAnchor(token.anchor, frame.anchor, frame.scope.field) &&
      this.#current(frame)
    );
  }
  prepare(scope: ObservationScope): Promise<ObservationPreparation> {
    scope = snapshotScope(scope);
    const key = JSON.stringify(scope);
    const running = this.#runs.get(key);
    if (running) return running;
    const run = this.#prepare(scope)
      .catch(() => pending('github-observation-unavailable'))
      .finally(() => this.#runs.delete(key));
    this.#runs.set(key, run);
    return run;
  }
  async #prepare(scope: ObservationScope): Promise<ObservationPreparation> {
    await this.store.ready();
    if (!this.store.settled(scope)) return pending('github-observation-persistence');
    let unbound = await this.store.read(unboundScope(scope));
    const bindingProblem = this.#unboundBinding(scope, unbound);
    if (bindingProblem) return pending(bindingProblem);
    if (unbound.overflow || !this.store.settled(unboundScope(scope)))
      return pending('github-observation-unbound-persistence');
    const bound = await this.store.read(scope),
      adopting = unbound.pending.length > 0;
    const boundFirstSight =
      adopting &&
      !bound.baseline &&
      bound.pending.length === 1 &&
      !bound.pending[0]!.wasKnown &&
      !bound.pending[0]!.authored &&
      equal(bound.pending[0]!.now, unbound.pending.at(-1)!.now) &&
      equal(bound.pending[0]!.receipt, unbound.pending.at(-1)!.receipt)
        ? bound.pending[0]!.id
        : undefined;
    if (adopting && bound.pending.length && !boundFirstSight)
      return pending('github-observation-unbound-order');
    let record = adopting ? { ...bound, pending: structuredClone(unbound.pending) } : bound;
    if (record.overflow) return pending('github-observation-overflow');
    const read = await this.#source.readRow(scope);
    if (!read || !literal(read.value)) return pending('github-observation-row');
    const row: ObservationRow = {
      ...read,
      value: structuredClone(read.value),
      receipt: structuredClone(read.receipt ?? null),
    };
    // A fresh read can expose a transition before metadata delivered its notification. Freeze it too, once.
    const tail = record.pending.at(-1);
    if (
      (!tail && !record.baseline) ||
      !equal(row.value, tail ? tail.now : record.baseline?.value) ||
      !equal(row.receipt ?? null, tail ? tail.receipt : record.baseline?.observedReceipt) ||
      (tail && !tail.confirmed)
    ) {
      if (adopting) {
        await this.store.capture(unboundScope(scope), {
          now: row.value,
          receipt: row.receipt,
          confirmed: true,
        });
        unbound = await this.store.read(unboundScope(scope));
        record = { ...bound, pending: structuredClone(unbound.pending) };
      } else {
        await this.capture(scope, row.value, row.receipt);
        record = await this.store.read(scope);
      }
    }
    // A known same-scope durable baseline supplies the predecessor of an unbound first sight, exactly as
    // ordinary capture does. Complete post-frontier evidence must still classify that transition below.
    if (adopting && record.baseline && record.pending[0] && !record.pending[0].wasKnown) {
      record.pending[0] = { ...record.pending[0], was: record.baseline.value, wasKnown: true };
    }
    const revision = this.store.revision(scope),
      historyGeneration = this.#source.historyGeneration(scope);
    if (!this.store.settled(scope) || !Number.isSafeInteger(historyGeneration) || historyGeneration < 0)
      return pending('github-observation-generation');
    const context = await this.#source.context(scope);
    if (
      !context ||
      context.trust.origin !== scope.origin ||
      context.trust.space !== scope.space ||
      !context.trust.serviceKey
    )
      return pending('github-observation-unpaired');
    // Snapshot trust and service facts before crypto awaits; opaque token remains the owning source's identity.
    const captured: ObservationContext = {
      ...context,
      trust: structuredClone(context.trust),
      service: structuredClone(context.service),
    };
    if (
      (!record.baseline || adopting) &&
      (!captured.service ||
        !statusId(captured.service.epoch) ||
        !parseStatusAnchor(captured.service.anchor, scope.field))
    )
      return pending('github-observation-bootstrap-service');
    const pin = await keyFingerprint(captured.trust.serviceKey!);
    if (!pin) return pending('github-observation-unpaired');
    let history: ObservationHistory;
    try {
      history = readObservationHistory(await this.#source.readHistory(scope), scope);
    } catch {
      return pending(
        adopting ? 'github-observation-unbound-history' : 'github-observation-history-unavailable',
      );
    }
    const classified = new Map<string, HistoricalGitHubClass>();
    const trustHash = await sha256Hex(stableJson(captured.trust));
    const interned = this.#trusts.get(trustHash);
    if (interned) captured.trust = interned;
    else {
      if (captured.trust.historical) {
        Object.freeze(captured.trust.historical.keys);
        Object.freeze(captured.trust.historical);
      }
      Object.freeze(captured.trust);
      if (this.#trusts.size >= 8) this.#trusts.delete(this.#trusts.keys().next().value!);
      this.#trusts.set(trustHash, captured.trust);
    }
    for (const entry of history.sorted) {
      const key = `${JSON.stringify(scope)}/${trustHash}/${await sha256Hex(entry.text)}`;
      let result = this.#proofs.get(key);
      if (!result) {
        result = await classifyHistoricalGitHubStatusLine(entry.line, scope, captured.trust);
        if (this.#proofs.size >= 256) this.#proofs.delete(this.#proofs.keys().next().value!);
        this.#proofs.set(key, result);
      }
      if (result.kind === 'unknown') return pending(result.why);
      classified.set(entry.text, result);
    }
    const anchor = await computeStatusAnchor({
      ...scope,
      lines: history.sorted.map((entry) => entry.line),
      complete: true,
      settled: true,
      classify: async (line) =>
        classified.get(stableJson(line)) ?? { kind: 'unknown', why: 'github-history-unclassified' },
    });
    if (!anchor.anchor) return pending(anchor.why);
    if (
      adopting &&
      (!captured.service ||
        !equal(captured.service.value, row.value) ||
        !sameStatusAnchor(captured.service.anchor, anchor.anchor, scope.field))
    )
      return pending('github-observation-unbound-service-snapshot');
    for (const result of classified.values())
      if (result.kind === 'own') {
        const planned = result.proof.payload.source.statusAnchor;
        if (
          !planned ||
          planned.count > anchor.anchor.count ||
          (planned.count === anchor.anchor.count && !sameStatusAnchor(planned, anchor.anchor, scope.field))
        )
          return pending('github-observation-source-history');
      }
    const frame: Frame = {
      scope,
      row,
      context: captured,
      history,
      historyGeneration,
      revision,
      witness: this.store.witness(),
      unboundRevision: this.store.revision(unboundScope(scope)),
      durableGeneration: record.generation,
      pin,
      anchor: Object.freeze({ ...anchor.anchor }),
      classified,
      paused: record.paused,
    };
    if (!this.#current(frame)) return pending('github-observation-changed');
    const refreshed = await this.store.read(scope);
    if (adopting) {
      const freshUnbound = await this.store.read(unboundScope(scope));
      if (freshUnbound.generation !== unbound.generation || this.#unboundBinding(scope, freshUnbound))
        return pending('github-observation-unbound-changed');
    } else if (!(await this.#unboundClear(scope))) return pending('github-observation-unbound-scope');
    if (
      refreshed.generation !== record.generation ||
      refreshed.paused !== record.paused ||
      refreshed.overflow !== record.overflow ||
      !this.#current(frame)
    )
      return pending('github-observation-generation');
    if (record.baseline && !(await verifyFrontier(history, record.baseline.frontier)))
      return pending('github-observation-frontier');
    if (!this.#current(frame)) return pending('github-observation-changed');
    const external = await this.#externalEvidence(record, frame);
    if (external.problem) return pending(external.problem);
    if (!this.#current(frame)) return pending('github-observation-changed');

    // Reuse the ordinary classifier/frontier machinery as a dry-run for the ENTIRE unbound FIFO. No
    // event is moved, removed or newly journalled until the final single atomic adoption transaction.
    const save = async (change: {
      baseline: ObservationBaseline;
      remove: number;
      paused: boolean;
    }): Promise<boolean> => {
      if (!this.#current(frame)) return false;
      if (adopting) {
        record = {
          ...record,
          baseline: structuredClone(change.baseline),
          pending: record.pending.slice(change.remove),
          paused: record.paused || change.paused,
        };
        return true;
      }
      const revision = frame.revision,
        next = await this.store.commit(scope, record.generation, change);
      if (!next || !(await this.#unboundClear(scope)) || this.store.revision(scope) !== revision + 1)
        return false;
      frame.revision = revision + 1;
      frame.witness = this.store.witness();
      record = next;
      return true;
    };

    if (!record.baseline) {
      if (adopting && record.pending[0]?.authored && !external.matches.has(record.pending[0].id))
        return pending('github-observation-unbound-history');
      const boot = await this.#bootstrap(record, frame, external);
      if (!boot)
        return pending(adopting ? 'github-observation-unbound-chain' : 'github-observation-bootstrap');
      if (!this.#current(frame)) return pending('github-observation-changed');
      if (!(await save(boot))) return pending('github-observation-generation');
    }
    // Each original frozen transition is consumed separately. Never combine the FIFO by its final value.
    for (let count = 0; record.pending.length && count < 256; count++) {
      const head = record.pending[0]!,
        baseline = record.baseline!;
      if (!literal(head.was) || !literal(head.now) || !head.wasKnown || !equal(head.was, baseline.value))
        return pending('github-observation-baseline-gap');
      const prior = new Set(
        history.entries.filter((entry) => !after(entry, baseline.frontier)).map((entry) => entry.text),
      );
      const priorExternal = this.#externalPrior(history, baseline, external.ids);
      const newEntries = history.sorted.filter(
        (entry) => !prior.has(entry.text) && !priorExternal.has(external.ids.get(entry.text) ?? ''),
      );
      const knownOwn = new Set(baseline.consumed ?? []);
      for (const entry of history.entries)
        if (!after(entry, baseline.frontier)) {
          const known = classified.get(entry.text);
          if (known?.kind === 'own') knownOwn.add(known.hash);
        }
      const own = orderedOwn(
        newEntries
          .map((entry) => classified.get(entry.text))
          .filter((value): value is Own => value?.kind === 'own' && !knownOwn.has(value.hash)),
      );
      if (!own) return pending('github-observation-ambiguous-chain');
      const consumed = new Set(knownOwn);
      const receipt = localReceipt(head.receipt);
      const terminal = receipt
        ? own.findIndex(
            (value) => value.hash === receipt.proofSha256 && value.proof.payload.oid === receipt.oid,
          )
        : -1;
      const chain = terminal < 0 ? [] : own.slice(0, terminal + 1);
      const externalMatch = external.matches.get(head.id);
      const existingExternal =
        !!externalMatch && newEntries.some((entry) => external.ids.get(entry.text) === externalMatch.hash);
      const older =
        receipt &&
        receipt.field === scope.field &&
        history.entries.some(
          (entry) =>
            knownOwn.has(receipt.proofSha256) &&
            classified.get(entry.text)?.kind === 'own' &&
            (classified.get(entry.text) as Own).hash === receipt.proofSha256 &&
            (classified.get(entry.text) as Own).proof.payload.oid === receipt.oid,
        );
      let kind: 'own' | 'external' | 'unchanged';
      let lastReceipt: GitHubStatusReceipt | null = baseline.lastReceipt;
      if (head.authored || existingExternal || older)
        kind = equal(head.was, head.now) ? 'unchanged' : 'external';
      else {
        const frontier = await frontierId(baseline.frontier);
        const result = await classifyGitHubStatusObservation({
          scope,
          trust: captured.trust,
          baseline: {
            frontier,
            generation: record.generation,
            value: baseline.value,
            lastReceipt: baseline.lastReceipt,
          },
          observation: {
            was: head.was,
            now: head.now,
            receipt: localReceipt(head.receipt) ?? head.receipt,
            generation: record.generation,
          },
          chain: chain.length
            ? {
                afterFrontier: frontier,
                generation: record.generation,
                replayed: false,
                lines: chain.map(
                  (value) =>
                    newEntries.find((entry) => (classified.get(entry.text) as Own)?.hash === value.hash)!
                      .line,
                ),
              }
            : null,
        });
        if (result.kind === 'unknown') return pending(result.why);
        kind = result.kind;
        if (result.kind === 'own') {
          lastReceipt = result.receipt;
          result.hashes.forEach((hash) => consumed.add(hash));
        }
      }
      if (!this.#current(frame)) return pending('github-observation-changed');
      if (kind === 'external' && !existingExternal) {
        if (adopting) return pending('github-observation-unbound-history');
        if (!head.confirmed && !head.authored) return pending('github-observation-unconfirmed-cache');
        if (head.authored) return pending('github-observation-authored-history');
        await this.#source.external(scope, head, () => this.#current(frame));
        // Its durable new log has a new generation. The next pass finds its stable observation oid, not a duplicate.
        if (!this.#current(frame)) return pending('github-observation-history-written');
      }
      const externalAllowed = new Set(
        history.sorted
          .filter(
            (entry) =>
              classified.get(entry.text)?.kind === 'external' &&
              (priorExternal.has(external.ids.get(entry.text) ?? '') ||
                external.ids.get(entry.text) === externalMatch?.hash ||
                !record.pending
                  .slice(1)
                  .some(
                    (future) =>
                      future.wasKnown &&
                      !equal(future.was, future.now) &&
                      this.#externalMatches(entry.line, future, classified.get(entry.text)),
                  )),
          )
          .map((entry) => entry.text),
      );
      const frontier = await advanceFrontier(
        history,
        scope,
        baseline.frontier,
        classified,
        consumed,
        externalAllowed,
      );
      const externalConsumed = this.#carriedExternal(
        history,
        frontier,
        external.ids,
        new Set([...priorExternal, ...(kind === 'external' && externalMatch ? [externalMatch.hash] : [])]),
      );
      const externalCursor =
        kind === 'own'
          ? null
          : kind === 'external' && externalMatch
            ? externalMatch.cursor
            : (baseline.externalCursor ?? null);
      const nextBaseline: ObservationBaseline = {
        ...baseline,
        value: head.now,
        observedReceipt: head.receipt,
        lastReceipt,
        integrated: baseline.integrated || kind === 'own',
        frontier,
        consumed: this.#carried(history, frontier, classified, consumed),
        externalConsumed,
        externalCursor:
          externalCursor && externalConsumed.includes(externalCursor.hash) ? externalCursor : null,
      };
      if (!this.#current(frame)) return pending('github-observation-changed');
      const saved = await save({
        baseline: nextBaseline,
        remove: 1,
        paused:
          (baseline.integrated && kind === 'external') ||
          ((baseline.integrated || kind === 'own') &&
            newEntries.some(
              (entry) =>
                classified.get(entry.text)?.kind === 'external' &&
                externalAllowed.has(entry.text) &&
                external.ids.get(entry.text) !== externalMatch?.hash,
            )),
      });
      if (!saved) return pending('github-observation-generation');
    }
    if (
      record.pending.length ||
      !record.baseline ||
      !equal(record.baseline.value, row.value) ||
      !equal(record.baseline.observedReceipt, row.receipt ?? null)
    )
      return pending('github-observation-pending');
    const baseline = record.baseline;
    const priorExternal = this.#externalPrior(history, baseline, external.ids);
    const knownAtFrontier = new Set(baseline.consumed);
    for (const entry of history.entries)
      if (!after(entry, baseline.frontier)) {
        const known = classified.get(entry.text);
        if (known?.kind === 'own') knownAtFrontier.add(known.hash);
      }
    const unseen = history.sorted.filter(
      (entry) =>
        !history.entries.some((other) => other.text === entry.text && !after(other, baseline.frontier)) &&
        !priorExternal.has(external.ids.get(entry.text) ?? '') &&
        !(
          classified.get(entry.text)?.kind === 'own' &&
          knownAtFrontier.has((classified.get(entry.text) as Own).hash)
        ),
    );
    if (unseen.some((entry) => classified.get(entry.text)?.kind === 'own'))
      return pending('github-observation-history-ahead');
    if (
      baseline.pin !== pin &&
      (!captured.service ||
        !equal(captured.service.value, row.value) ||
        !sameStatusAnchor(captured.service.anchor, frame.anchor, scope.field))
    )
      return pending('github-observation-pin');
    if (unseen.length || baseline.pin !== pin) {
      const knownOwn = new Set(baseline.consumed);
      for (const entry of history.entries)
        if (!after(entry, baseline.frontier)) {
          const known = classified.get(entry.text);
          if (known?.kind === 'own') knownOwn.add(known.hash);
        }
      const frontier = await advanceFrontier(history, scope, baseline.frontier, classified, knownOwn);
      const externalConsumed = this.#carriedExternal(history, frontier, external.ids, priorExternal);
      const nextBaseline = {
        ...baseline,
        pin,
        frontier,
        consumed: this.#carried(history, frontier, classified, knownOwn),
        externalConsumed,
        externalCursor:
          baseline.externalCursor && externalConsumed.includes(baseline.externalCursor.hash)
            ? baseline.externalCursor
            : null,
      };
      if (!this.#current(frame)) return pending('github-observation-changed');
      const saved = await save({
        baseline: nextBaseline,
        remove: 0,
        paused:
          baseline.integrated && unseen.some((entry) => classified.get(entry.text)?.kind === 'external'),
      });
      if (!saved) return pending('github-observation-generation');
    }
    if (adopting) {
      if (!this.#current(frame) || !captured.service) return pending('github-observation-unbound-changed');
      const revision = frame.revision,
        unboundRevision = frame.unboundRevision;
      const next = await this.store.commit(scope, bound.generation, {
        baseline: record.baseline,
        remove: unbound.pending.length,
        paused: record.paused,
        adopt: {
          generation: unbound.generation,
          pin,
          epoch: captured.service.epoch,
          ...(boundFirstSight ? { boundFirstSight } : {}),
          current: () => this.#sourceCurrent(frame),
        },
      });
      if (
        !next ||
        this.store.revision(scope) !== revision + 1 ||
        this.store.revision(unboundScope(scope)) !== unboundRevision + 1
      )
        return pending('github-observation-unbound-changed');
      frame.revision = revision + 1;
      frame.unboundRevision = unboundRevision + 1;
      frame.witness = this.store.witness();
      record = next;
    }
    const finalRecord = await this.store.read(scope);
    if (!(await this.#unboundClear(scope))) return pending('github-observation-unbound-scope');
    if (
      finalRecord.generation !== record.generation ||
      finalRecord.paused !== record.paused ||
      finalRecord.overflow !== record.overflow ||
      !this.#current(frame)
    )
      return pending('github-observation-generation');
    frame.paused = record.paused;
    frame.durableGeneration = record.generation;
    const publishedAnchor = Object.freeze({ ...frame.anchor });
    const token: ObservationToken = Object.freeze({
      id: {},
      observationGeneration: record.generation,
      historyGeneration,
      anchor: publishedAnchor,
    });
    // A retained token must not retain/repeat every raw log part of the base for each row.
    this.#tokens.set(token.id, {
      scope: frame.scope,
      row: frame.row,
      context: frame.context,
      historyGeneration,
      revision: frame.revision,
      witness: frame.witness,
      unboundRevision: frame.unboundRevision,
      durableGeneration: record.generation,
      anchor: frame.anchor,
      paused: record.paused,
    });
    return { kind: 'ready', token, anchor: publishedAnchor, paused: record.paused };
  }

  #externalMatches(
    line: unknown,
    observation: PendingObservation,
    classified: HistoricalGitHubClass | undefined,
  ): boolean {
    if (classified?.kind !== 'external' || !line || typeof line !== 'object') return false;
    const value = line as Record<string, unknown>;
    return value.op === 'row.set' && equal(value.was, observation.was) && equal(value.now, observation.now);
  }

  async #externalEvidence(record: ObservationRecord, frame: Frame): Promise<ExternalEvidence> {
    const result: ExternalEvidence = { ids: new Map(), matches: new Map() },
      events = new Map<string, ExternalEvent>(),
      hashes = new Map<string, string>();
    for (const entry of frame.history.entries) {
      if (frame.classified.get(entry.text)?.kind !== 'external') continue;
      const projected = stableJson(statusEventProjection(entry.line as unknown as Record<string, unknown>));
      let hash = hashes.get(projected);
      if (!hash) {
        hash = (await statusEventHash(entry.line as unknown as Record<string, unknown>)) ?? undefined;
        if (!hash) return { ...result, problem: 'github-observation-external-event' };
        hashes.set(projected, hash);
      }
      result.ids.set(entry.text, hash);
      const part = parsePartName(entry.part);
      if (!part || part.device !== entry.line.dev) continue; // A relocated copy is the same event, never a second ordered cause.
      const event: ExternalEvent = {
        hash,
        entry,
        cursor: { hash, part: entry.part, from: entry.from, to: entry.to, dev: entry.line.dev },
      };
      const previous = events.get(hash);
      if (!previous || beforeExternal(event.cursor, previous.cursor)) events.set(hash, event);
    }
    const carried = record.baseline?.externalConsumed ?? [],
      savedCursor = record.baseline?.externalCursor ?? null;
    if (
      !Array.isArray(carried) ||
      carried.length > 256 ||
      carried.some(
        (hash) =>
          typeof hash !== 'string' ||
          !/^[a-f0-9]{64}$/.test(hash) ||
          ![...result.ids.values()].includes(hash),
      )
    )
      return { ...result, problem: 'github-observation-external-frontier' };
    if (
      savedCursor &&
      (!/^[a-f0-9]{64}$/.test(savedCursor.hash) ||
        !Number.isSafeInteger(savedCursor.from) ||
        !Number.isSafeInteger(savedCursor.to) ||
        savedCursor.from < 0 ||
        savedCursor.to <= savedCursor.from ||
        !frame.history.entries.some(
          (entry) =>
            entry.part === savedCursor.part &&
            entry.from === savedCursor.from &&
            entry.to === savedCursor.to &&
            entry.line.dev === savedCursor.dev &&
            result.ids.get(entry.text) === savedCursor.hash,
        ))
    )
      return { ...result, problem: 'github-observation-external-frontier' };
    // Completed durable checkpoints are causal boundaries across devices. Only an event still carried
    // beyond the byte frontier constrains the append order of the SAME unresolved FIFO on the next pass.
    const cursor =
      savedCursor &&
      record.baseline &&
      !frame.history.entries.some(
        (entry) =>
          !after(entry, record.baseline!.frontier) && result.ids.get(entry.text) === savedCursor.hash,
      )
        ? savedCursor
        : null;
    const prior = this.#externalPrior(frame.history, record.baseline, result.ids);
    const variables: { observation: PendingObservation; events: Set<string> }[] = [];
    for (const observation of record.pending) {
      if (!observation.wasKnown || equal(observation.was, observation.now)) {
        if (observation.authored && !observation.wasKnown)
          return { ...result, problem: 'github-observation-authored-history' };
        continue;
      }
      const candidates = new Set<string>();
      for (const event of events.values()) {
        if (
          prior.has(event.hash) ||
          !this.#externalMatches(event.entry.line, observation, frame.classified.get(event.entry.text))
        )
          continue;
        if (observation.authored && event.entry.line.dev !== this.store.device) continue;
        if (
          'oid' in event.entry.line &&
          'via' in event.entry.line &&
          event.entry.line.via === 'file' &&
          typeof event.entry.line.oid === 'string' &&
          event.entry.line.oid.startsWith('obs') &&
          event.entry.line.oid !== observation.id
        )
          continue;
        candidates.add(event.hash);
      }
      if (observation.authored && !candidates.size)
        return { ...result, problem: 'github-observation-authored-history' };
      if (candidates.size) variables.push({ observation, events: candidates });
    }
    if (!variables.length) return result;
    type Path = { event: ExternalEvent; previous: Path | null };
    let ways = 0,
      solution: Path | null = null;
    for (const dev of new Set([...events.values()].map((event) => event.cursor.dev))) {
      const ordered = [...events.values()]
        .filter(
          (event) =>
            event.cursor.dev === dev &&
            !prior.has(event.hash) &&
            (!cursor || beforeExternal(cursor, event.cursor)),
        )
        .sort(
          (a, b) =>
            comparePartNames(parsePartName(a.cursor.part)!, parsePartName(b.cursor.part)!) ||
            a.cursor.from - b.cursor.from,
        );
      const counts = Array<number>(variables.length + 1).fill(0),
        paths = Array<Path | null>(variables.length + 1).fill(null);
      counts[0] = 1;
      for (const event of ordered) {
        for (let index = variables.length - 1; index >= 0; index--) {
          if (!counts[index] || !variables[index]!.events.has(event.hash)) continue;
          const old = counts[index + 1]!;
          counts[index + 1] = Math.min(2, old + counts[index]!);
          paths[index + 1] = old === 0 && counts[index] === 1 ? { event, previous: paths[index]! } : null;
        }
        if (counts[variables.length] === 2)
          return { ...result, problem: 'github-observation-external-ambiguous' };
      }
      if (counts[variables.length]) {
        ways += counts[variables.length]!;
        if (ways > 1) return { ...result, problem: 'github-observation-external-ambiguous' };
        solution = paths[variables.length]!;
      }
    }
    if (ways !== 1) return { ...result, problem: 'github-observation-external-coverage' };
    for (let index = variables.length - 1; index >= 0; index--) {
      result.matches.set(variables[index]!.observation.id, solution!.event);
      solution = solution!.previous;
    }
    return result;
  }

  #externalPrior(
    history: ObservationHistory,
    baseline: ObservationBaseline | null,
    ids: ReadonlyMap<string, string>,
  ): Set<string> {
    const prior = new Set(baseline?.externalConsumed ?? []);
    if (baseline)
      for (const entry of history.entries)
        if (!after(entry, baseline.frontier)) {
          const hash = ids.get(entry.text);
          if (hash) prior.add(hash);
        }
    return prior;
  }
  #carriedExternal(
    history: ObservationHistory,
    frontier: ObservationBaseline['frontier'],
    ids: ReadonlyMap<string, string>,
    consumed: ReadonlySet<string>,
  ): string[] {
    const included = new Set(
      history.entries
        .filter((entry) => !after(entry, frontier))
        .map((entry) => ids.get(entry.text))
        .filter((hash): hash is string => !!hash),
    );
    return [...consumed].filter((hash) => !included.has(hash));
  }

  async #unboundClear(scope: ObservationScope): Promise<boolean> {
    const key = unboundScope(scope),
      record = await this.store.read(key);
    return (
      !record.pending.length &&
      !record.overflow &&
      !this.#unboundBinding(scope, record) &&
      this.store.settled(key)
    );
  }

  #sourceCurrent(frame: GuardFrame): boolean {
    try {
      return (
        this.#source.historyGeneration(frame.scope) === frame.historyGeneration &&
        this.#source.rowCurrent(frame.scope, frame.row) &&
        this.#source.contextCurrent(frame.scope, frame.context)
      );
    } catch {
      return false;
    }
  }
  #unboundBinding(scope: ObservationScope, record: ObservationRecord): string | null {
    const adopted = record.adopted;
    if (adopted === undefined) return null;
    if (
      !adopted ||
      typeof adopted !== 'object' ||
      Object.keys(adopted).sort().join(',') !== 'epoch,generation,lastSequence,pin,scope,v' ||
      adopted.v !== 1 ||
      !statusId(adopted.epoch) ||
      !/^[A-Za-z0-9_-]{43}$/.test(adopted.pin) ||
      !Number.isSafeInteger(adopted.generation) ||
      adopted.generation < 1 ||
      !Number.isSafeInteger(adopted.lastSequence) ||
      adopted.lastSequence < 1
    )
      return 'github-observation-unbound-binding';
    return equal(adopted.scope, scope) ? null : 'github-observation-unbound-other-scope';
  }

  #carried(
    history: ObservationHistory,
    frontier: ObservationBaseline['frontier'],
    classified: ReadonlyMap<string, HistoricalGitHubClass>,
    consumed: ReadonlySet<string>,
  ): string[] {
    const included = new Set(
      history.entries
        .filter((entry) => !after(entry, frontier))
        .map((entry) => classified.get(entry.text))
        .filter((value): value is Own => value?.kind === 'own')
        .map((value) => value.hash),
    );
    return [...consumed].filter((hash) => !included.has(hash));
  }

  async #bootstrap(
    record: ObservationRecord,
    frame: Frame,
    external: ExternalEvidence,
  ): Promise<{ baseline: ObservationBaseline; remove: number; paused: boolean } | null> {
    const service = frame.context.service;
    if (
      !service ||
      !statusId(service.epoch) ||
      !sameStatusAnchor(service.anchor, frame.anchor, frame.scope.field) ||
      !record.pending.length
    )
      return null;
    const owns = frame.history.sorted
      .map((entry) => frame.classified.get(entry.text))
      .filter((value): value is Own => value?.kind === 'own');
    const active = orderedOwn(
      owns.filter((own) =>
        sameStatusAnchor(own.proof.payload.source.statusAnchor, frame.anchor, frame.scope.field),
      ),
    );
    if (!active) return null;
    let candidate = -1,
      proofIndex = -1,
      finalSeen = -1;
    for (let index = 0; index < record.pending.length; index++) {
      const observation = record.pending[index]!;
      if (!literal(observation.now)) return null;
      if (index && (!observation.wasKnown || !equal(observation.was, record.pending[index - 1]!.now)))
        return null;
      if (observation.receipt === null) {
        const corroborated =
          (index === 0 && !observation.authored) ||
          (observation.confirmed && observation.wasKnown && external.matches.has(observation.id));
        if (!corroborated) break;
        if (
          (!active.length || equal(active.at(-1)!.proof.payload.now, observation.now)) &&
          equal(service.value, observation.now)
        )
          candidate = index;
        continue;
      }
      const receipt = localReceipt(observation.receipt);
      const found = receipt
        ? active.findIndex(
            (own) =>
              own.hash === receipt.proofSha256 &&
              own.proof.payload.oid === receipt.oid &&
              receipt.field === frame.scope.field,
          )
        : -1;
      if (
        observation.authored ||
        found < 0 ||
        found <= proofIndex ||
        !equal(active[found]!.proof.payload.now, observation.now)
      )
        break;
      proofIndex = found;
      finalSeen = found;
      if (equal(service.value, observation.now)) candidate = index;
    }
    if (
      candidate < 0 ||
      (active.length && finalSeen !== active.length - 1 && record.pending[0]!.receipt !== null)
    )
      return null;
    const chosen = record.pending[candidate]!;
    const receipt = localReceipt(chosen.receipt);
    const terminal = receipt ? active.findIndex((own) => own.hash === receipt.proofSha256) : -1;
    const consumed = new Set(
      [
        ...owns.filter(
          (own) => !sameStatusAnchor(own.proof.payload.source.statusAnchor, frame.anchor, frame.scope.field),
        ),
        ...active.slice(0, terminal + 1),
      ].map((own) => own.hash),
    );
    const externalAllowed = new Set(
      frame.history.sorted
        .filter(
          (entry) =>
            frame.classified.get(entry.text)?.kind === 'external' &&
            (record.pending
              .slice(0, candidate + 1)
              .some(
                (observation) => external.matches.get(observation.id)?.hash === external.ids.get(entry.text),
              ) ||
              !record.pending
                .slice(candidate + 1)
                .some(
                  (future) =>
                    future.wasKnown &&
                    !equal(future.was, future.now) &&
                    this.#externalMatches(entry.line, future, frame.classified.get(entry.text)),
                )),
        )
        .map((entry) => entry.text),
    );
    const frontier = await advanceFrontier(
      frame.history,
      frame.scope,
      [],
      frame.classified,
      consumed,
      externalAllowed,
    );
    const matched = record.pending
      .slice(0, candidate + 1)
      .map((observation) => external.matches.get(observation.id))
      .filter((event): event is ExternalEvent => !!event);
    let externalCursor: ExternalCursor | null = null;
    for (const observation of record.pending.slice(0, candidate + 1)) {
      const event = external.matches.get(observation.id);
      if (event) externalCursor = event.cursor;
      else if (localReceipt(observation.receipt)) externalCursor = null;
    }
    return {
      baseline: {
        value: chosen.now as LogValue,
        lastReceipt: receipt,
        observedReceipt: chosen.receipt,
        frontier,
        consumed: this.#carried(frame.history, frontier, frame.classified, consumed),
        externalConsumed: this.#carriedExternal(
          frame.history,
          frontier,
          external.ids,
          new Set(matched.map((event) => event.hash)),
        ),
        externalCursor:
          externalCursor &&
          !frame.history.entries.some(
            (entry) => !after(entry, frontier) && external.ids.get(entry.text) === externalCursor.hash,
          )
            ? externalCursor
            : null,
        pin: frame.pin,
        integrated: owns.length > 0,
      },
      remove: candidate + 1,
      paused: owns.some(
        (own) => !sameStatusAnchor(own.proof.payload.source.statusAnchor, frame.anchor, frame.scope.field),
      ),
    };
  }
}
