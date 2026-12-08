//                                                                                                 
// No proof, label or successful earlier call grants access. Call afresh before snapshot/sign/enqueue/pack/send/
// apply/replay, using the current raw history and configuration. History/bootstrap and live authorization
// remain separate checks; this module neither classifies own writes nor acknowledges operations.
import { isLogValue, parseLogLine } from '../bases/log/line.ts';
import { evaluateGithubConfig, GITHUB_SIGNALS, type GithubSignal } from '../bases/github-config.ts';
import {
  isWireId,
  stableJson,
  wireForm,
  wireLogLine,
  wireSchema,
  wireValue,
  type LinkSight,
} from './wire.ts';

export interface StatusWireScope {
  space: string;
  base: string;
  row: string;
  field: string;
}

export interface StatusWireContext {
  scope: StatusWireScope;
  /** Digest of the current configuration and the independently confirmed configuration. */
  configDigest: string | null;
  confirmedConfigDigest: string | null;
  /** Monotonic local generation; increment on any change affecting LinkSight. */
  sightGeneration: number;
}

export interface StatusWireInput {
  scope: StatusWireScope;
  /** The actual transition being considered; a disabled/stale rule cannot borrow another rule's eligibility. */
  signal: GithubSignal;
  baseJson: Record<string, unknown>;
  fields: Record<string, unknown>[];
  current: unknown;
  /** All available original lines, including own proof-bearing writes, never a redacted replica. */
  history: { lines: readonly string[]; complete: boolean; settled: boolean };
  sight: LinkSight;
  /** Read before and after projection. An explicit null confirmation invalidates earlier eligibility. */
  readContext: () => StatusWireContext;
  /** Exact literals about to be signed/enqueued/applied; both must survive the current projection. */
  selected?: { was: unknown; now: unknown };
}

export type StatusWireResult =
  | {
      kind: 'known';
      scope: StatusWireScope;
      signal: GithubSignal;
      configDigest: string;
      sightGeneration: number;
    }
  | {
      kind: 'unknown';
      reason:
        | 'status-wire-transform'
        | 'status-wire-scope'
        | 'status-wire-schema'
        | 'status-wire-context'
        | 'status-wire-rule'
        | 'status-wire-history';
      rule?: GithubSignal;
    };

const HEX = /^[a-f0-9]{64}$/;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => stableJson(a) === stableJson(b);
const version = (v: unknown, max: number): boolean =>
  v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max);
const unknown = (reason: Extract<StatusWireResult, { kind: 'unknown' }>['reason']): StatusWireResult => ({
  kind: 'unknown',
  reason,
});

/** Plain original values only: an already clipped value is not proof of identity of its hidden suffix. */
function literal(v: unknown): boolean {
  if (!isLogValue(v)) return false;
  if (Array.isArray(v)) return v.every(literal);
  return v === null || typeof v !== 'object';
}

function valueIdentity(value: unknown, sight: LinkSight): boolean {
  return literal(value) && same(value, wireForm(value, sight)) && same(value, wireValue(value, sight));
}

/**
 * Returns only public scope/generation or a value-free diagnosis. It never returns raw/projected status values,
 * labels, paths, history, lookup tables or an executable permission. Exceptions fail closed without their text.
 */
export async function statusWireEligibility(input: StatusWireInput): Promise<StatusWireResult> {
  try {
    return await check(input);
  } catch {
    return unknown('status-wire-context');
  }
}

async function check(input: StatusWireInput): Promise<StatusWireResult> {
  const { scope, signal, baseJson, fields, sight } = input;
  const data = () =>
    stableJson({
      scope: input.scope,
      signal: input.signal,
      baseJson: input.baseJson,
      fields: input.fields,
      current: input.current,
      history: input.history,
      selected: input.selected,
    });
  const original = data();
  const start = input.readContext();
  // Copy the observation: a callback mutating its previous object must not turn an old generation into a new one.
  const before = stableJson(start);
  if (
    (['space', 'base', 'row', 'field'] as const).some((key) => !isWireId(scope[key])) ||
    !same(start.scope, scope) ||
    baseJson.id !== scope.base ||
    !wireSchema(baseJson, fields)
  )
    return unknown('status-wire-scope');
  if (
    typeof start.configDigest !== 'string' ||
    !HEX.test(start.configDigest) ||
    start.configDigest !== start.confirmedConfigDigest ||
    !Number.isSafeInteger(start.sightGeneration) ||
    start.sightGeneration < 0
  )
    return unknown('status-wire-context');
  if (!version(baseJson.version, 3) || fields.some((f) => !version(f.version, 2)))
    return unknown('status-wire-schema');
  const role = baseJson.role;
  if (!object(role) || !object(role.fields) || role.fields.status !== scope.field)
    return unknown('status-wire-scope');
  const matches = fields.filter((f) => f.id === scope.field);
  if (matches.length !== 1 || matches[0]!.type !== 'status') return unknown('status-wire-schema');
  if (!(GITHUB_SIGNALS as readonly unknown[]).includes(signal)) return unknown('status-wire-rule');
  // Compute the effective map from original records, not a caller-supplied list of labels. A stale rule is off;
  // it does not disable an unrelated valid rule. The confirmed digest still describes the full known config.
  const config = await evaluateGithubConfig(baseJson, fields);
  if (config.kind !== 'known') return unknown('status-wire-schema');
  if (config.digest !== start.configDigest) return unknown('status-wire-context');
  if (!config.rules[signal]) return { kind: 'unknown', reason: 'status-wire-rule', rule: signal };
  for (const rule of GITHUB_SIGNALS) {
    const target = config.rules[rule];
    if (target === null) continue;
    if (!valueIdentity(target.option, sight))
      return { kind: 'unknown', reason: 'status-wire-transform', rule };
  }
  if (!input.history.complete || !input.history.settled) return unknown('status-wire-history');
  if (!valueIdentity(input.current, sight)) return unknown('status-wire-transform');
  for (const text of input.history.lines) {
    const parsed = parseLogLine(text.replace(/\r?\n$/, ''));
    // A gap/newer line cannot be waved away as irrelevant by an untrusted row/field label.
    if (parsed.kind !== 'line') return unknown('status-wire-history');
    const line = parsed.line;
    if (!('row' in line) || line.row !== scope.row) continue;
    if ((line.op !== 'row.set' && line.op !== 'row.repair') || line.f !== scope.field) continue;
    const old = line.op === 'row.set' ? line.was : line.bad;
    if (!valueIdentity(old, sight) || !valueIdentity(line.now, sight))
      return unknown('status-wire-transform');
    const projected = wireLogLine(text, sight);
    if (projected === null) return unknown('status-wire-history');
    const read = parseLogLine(projected);
    if (read.kind !== 'line' || !same(line, read.line)) return unknown('status-wire-transform');
  }
  if (
    input.selected &&
    (!valueIdentity(input.selected.was, sight) || !valueIdentity(input.selected.now, sight))
  )
    return unknown('status-wire-transform');
  if (before !== stableJson(input.readContext()) || original !== data() || input.sight !== sight)
    return unknown('status-wire-context');
  return {
    kind: 'known',
    scope: { space: scope.space, base: scope.base, row: scope.row, field: scope.field },
    signal,
    configDigest: start.configDigest,
    sightGeneration: start.sightGeneration,
  };
}
