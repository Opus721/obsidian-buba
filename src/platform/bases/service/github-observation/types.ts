import type { LogValue } from '../../../../core/bases/log/value.ts';
import type { GitHubProofTrust, GitHubStatusReceipt } from '../../../../core/link/github-proof.ts';
import type { KnownStatusAnchor, StatusScope } from '../../../../core/link/status-anchor.ts';
import type { GitHubOpV2 } from '../../../../core/link/op-v2.ts';
import type { OpContext } from '../../../../core/link/op-context.ts';
import type { GitHubStatusLogLine } from '../../../../core/bases/log/line.ts';

export interface ObservationScope extends StatusScope {
  origin: string;
  space: string;
}
/** Routing identity is deliberately absent until a paired scope has independently been established. */
export interface UnboundObservationScope extends StatusScope {
  kind: 'unbound';
}
export type ObservationStorageScope = ObservationScope | UnboundObservationScope;
export const unboundScope = (scope: StatusScope): UnboundObservationScope =>
  Object.freeze({ kind: 'unbound', base: scope.base, row: scope.row, field: scope.field });
export const snapshotStorageScope = (scope: ObservationStorageScope): ObservationStorageScope =>
  'kind' in scope ? unboundScope(scope) : snapshotScope(scope);
/** Only public routing identity crosses a source port; never forward arbitrary row/source extensions. */
export const snapshotScope = (scope: ObservationScope): ObservationScope =>
  Object.freeze({
    origin: scope.origin,
    space: scope.space,
    base: scope.base,
    row: scope.row,
    field: scope.field,
  });
export interface PartFrontier {
  part: string;
  bytes: number;
  sha256: string;
}
export interface ObservationBaseline {
  value: LogValue;
  lastReceipt: GitHubStatusReceipt | null;
  /** Last actual file metadata, independent of the last receipt that really proved an own transition. */
  observedReceipt: unknown;
  frontier: PartFrontier[];
  pin: string;
  integrated: boolean;
  /** Consumed proof hashes temporarily beyond a byte frontier blocked by a later queued external transition. */
  consumed: string[];
  /** Distinct normal events already attributed beyond a byte frontier blocked by another FIFO cause. */
  externalConsumed?: string[];
  /** Append position, not wall-clock sorting, proves the order of distinct attributed normal events. */
  externalCursor?: { hash: string; part: string; from: number; to: number; dev: string } | null;
}
export interface PendingObservation {
  id: string;
  sequence: number;
  /** Null is an actual unset value; wasKnown distinguishes the first sight of a previously unseen row. */
  was: unknown;
  wasKnown: boolean;
  now: unknown;
  receipt: unknown;
  /** Actual non-GitHub Buba write already has its normal history; it must not get a second via:file. */
  authored: boolean;
  /** Actual raw read/successful writer, rather than a metadata-cache notification alone. */
  confirmed: boolean;
}
export interface ObservationRecord {
  v: 1;
  scope: ObservationStorageScope;
  generation: number;
  nextSequence: number;
  baseline: ObservationBaseline | null;
  pending: PendingObservation[];
  paused: boolean;
  overflow: boolean;
  /** Private, immutable evidence reserved before a native CAS. Never a new operation grant. */
  intent?: GitHubStatusIntent;
  /** Atomic adoption tombstone; a later pairing cannot silently reassign this local causal stream. */
  adopted?: {
    v: 1;
    scope: ObservationScope;
    pin: string;
    epoch: string;
    generation: number;
    lastSequence: number;
  };
}
export interface GitHubStatusIntent {
  v: 1;
  scope: ObservationScope;
  device: string;
  epoch: string;
  recipient: string;
  pin: string;
  operationHash: string;
  proofSha256: string;
  nonce: string;
  op: GitHubOpV2;
  issued: OpContext;
  line: GitHubStatusLogLine;
  lineText: string;
  before: { value: unknown; receipt: unknown };
  baseline: ObservationBaseline;
  /** All original raw prefixes; fresh relevant suffixes are checked separately before append. */
  history: PartFrontier[];
  intentSha256: string;
}
export interface RawHistoryPart {
  part: string;
  text: string;
  bytes: number;
}
export interface ObservationRow {
  value: unknown;
  receipt: unknown;
  /** Actual raw row-format marker; a new GitHub proof append requires the atomic native format3 write. */
  format: number | 'unreadable' | null;
  /** Opaque stable identity/version owned by the row reader, never copied from the receipt. */
  token: unknown;
}
export interface ObservationContext {
  trust: GitHubProofTrust;
  /** Already verified pinned service response, for this row/field. No raw closed values are sent to obtain it. */
  service: { value: LogValue; anchor: KnownStatusAnchor | null; epoch: string } | null;
  token: unknown;
}
export interface ObservationSource {
  readRow(scope: ObservationScope): Promise<ObservationRow | null>;
  rowCurrent(scope: ObservationScope, row: ObservationRow): boolean;
  readHistory(scope: ObservationScope): Promise<readonly RawHistoryPart[]>;
  historyGeneration(scope: ObservationScope): number;
  context(scope: ObservationScope): Promise<ObservationContext | null>;
  contextCurrent(scope: ObservationScope, context: ObservationContext): boolean;
  /** Idempotent normal external history append, including its durable flush, never op.skip or acceptance. */
  external(scope: ObservationScope, observation: PendingObservation, current: () => boolean): Promise<void>;
}

/** Rechecked synchronously at the actual journal enqueue; no authority is retained across an await. */
export type AppliedObservationPermit =
  { kind: 'ready'; current(): boolean } | { kind: 'pending'; why: string };

export interface ObservationToken {
  readonly id: object;
  readonly observationGeneration: number;
  readonly historyGeneration: number;
  readonly anchor: KnownStatusAnchor;
}
export type ObservationPreparation =
  | { kind: 'ready'; token: ObservationToken; anchor: KnownStatusAnchor; paused: boolean }
  | { kind: 'pending'; why: string };
