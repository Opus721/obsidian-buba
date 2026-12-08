import type { LogValue } from './log/value.ts';

export interface MilestoneState {
  readonly archived: boolean;
  readonly revision: string;
  readonly parents: readonly string[];
}

const MAX_PARENTS = 32;
const isRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** The complete, unclipped log token. Unknown tags and legacy booleans are not revision evidence. */
export function readMilestoneState(raw: unknown): MilestoneState | null {
  if (
    !Array.isArray(raw) ||
    raw.length !== 4 ||
    Object.keys(raw).length !== 4 ||
    raw[0] !== 'milestone-v1' ||
    typeof raw[1] !== 'boolean' ||
    !isRevision(raw[2]) ||
    !Array.isArray(raw[3]) ||
    raw[3].length > MAX_PARENTS ||
    Object.keys(raw[3]).length !== raw[3].length
  )
    return null;
  const parents: string[] = [];
  for (const parent of raw[3]) {
    if (!isRevision(parent) || parent === raw[2] || parents.includes(parent)) return null;
    parents.push(parent);
  }
  return Object.freeze({ archived: raw[1], revision: raw[2], parents: Object.freeze(parents) });
}

function copyState(state: MilestoneState): MilestoneState | null {
  if (!state || typeof state !== 'object') return null;
  return readMilestoneState(['milestone-v1', state.archived, state.revision, state.parents]);
}

/** Reject an invalid state rather than clipping, dropping parents, or minting a different revision. */
export function encodeMilestoneState(state: MilestoneState): LogValue {
  const checked = copyState(state);
  if (!checked) throw new TypeError('Invalid milestone state');
  return ['milestone-v1', checked.archived, checked.revision, [...checked.parents]];
}

/** An ordinary human transition names exactly the previous committed revision. */
export function nextMilestoneState(archived: boolean, revision: string, previous: string): MilestoneState {
  const state = readMilestoneState(['milestone-v1', archived, revision, [previous]]);
  if (!state) throw new TypeError('Invalid milestone transition');
  return state;
}

export type MilestoneStateResolution =
  | { readonly kind: 'known'; readonly state: MilestoneState }
  | {
      readonly kind: 'unknown';
      readonly reason:
        | 'malformed-state'
        | 'malformed-snapshot'
        | 'malformed-frontier'
        | 'conflicting-revision'
        | 'cycle'
        | 'unknown-parent'
        | 'unobserved-snapshot'
        | 'stale-snapshot'
        | 'ambiguous-heads'
        | 'uncovered-archive';
    };

/**
 * Resolve one milestone in one caller-verified scope, without clocks or delivery order.
 *
 * The caller proves committed bytes/revisions, the physical snapshot, scope, lifecycle and history coverage.
 * `anchors` are proven full tokens at a history cut; `frontier` contains proven archived revisions and can
 * anchor ancestry even when their older bodies are unavailable. A frontier hash alone never invents a token.
 * With no records, anchors or frontier, the snapshot must be the caller-proven initial imported state.
 * This helper establishes causal state only; it grants no owner acceptance or write permission.
 */
export function resolveMilestoneState(input: {
  readonly records: readonly MilestoneState[];
  readonly anchors?: readonly MilestoneState[];
  readonly frontier: readonly string[];
  readonly snapshot: { readonly archived: boolean; readonly revision: string };
}): MilestoneStateResolution {
  const unknown = (
    reason: Extract<MilestoneStateResolution, { kind: 'unknown' }>['reason'],
  ): MilestoneStateResolution => ({ kind: 'unknown', reason });
  if (!input.snapshot || typeof input.snapshot.archived !== 'boolean' || !isRevision(input.snapshot.revision))
    return unknown('malformed-snapshot');
  if (!isArray(input.frontier)) return unknown('malformed-frontier');
  for (const revision of input.frontier) if (!isRevision(revision)) return unknown('malformed-frontier');
  if (!isArray(input.records) || (input.anchors !== undefined && !isArray(input.anchors)))
    return unknown('malformed-state');

  const states = new Map<string, MilestoneState>();
  const anchors = new Set<string>(input.frontier);
  const archives = new Set<string>(input.frontier);
  for (const [tokens, trusted] of [
    [input.records, false],
    [input.anchors ?? [], true],
  ] as const) {
    for (const token of tokens) {
      const state = copyState(token);
      if (!state) return unknown('malformed-state');
      const previous = states.get(state.revision);
      if (
        previous &&
        (previous.archived !== state.archived ||
          previous.parents.length !== state.parents.length ||
          previous.parents.some((parent, index) => parent !== state.parents[index]))
      )
        return unknown('conflicting-revision');
      states.set(state.revision, state);
      if (trusted) anchors.add(state.revision);
      if (state.archived) archives.add(state.revision);
    }
  }
  for (const revision of input.frontier)
    if (states.get(revision)?.archived === false) return unknown('conflicting-revision');

  if (!states.size && !input.frontier.length) {
    const state = readMilestoneState(['milestone-v1', input.snapshot.archived, input.snapshot.revision, []])!;
    return { kind: 'known', state };
  }

  // Kahn's walk checks every known edge, including edges behind a trusted cut, without recursion or a
  // lifetime limit. Virtual frontier nodes assert an archived revision, not an invented parent list.
  const nodes = new Set<string>([...states.keys(), ...input.frontier]);
  const children = new Map<string, string[]>();
  const remaining = new Map<string, number>();
  for (const revision of nodes) {
    let count = 0;
    for (const parent of states.get(revision)?.parents ?? []) {
      if (!nodes.has(parent)) continue;
      count++;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(revision);
    }
    remaining.set(revision, count);
  }
  const ready = [...nodes].filter((revision) => remaining.get(revision) === 0);
  for (let index = 0; index < ready.length; index++) {
    for (const child of children.get(ready[index]!) ?? []) {
      const count = remaining.get(child)! - 1;
      remaining.set(child, count);
      if (!count) ready.push(child);
    }
  }
  if (ready.length !== nodes.size) return unknown('cycle');

  const current = states.get(input.snapshot.revision);
  if (!current) return unknown('unobserved-snapshot');
  if (current.archived !== input.snapshot.archived) return unknown('conflicting-revision');

  const covered = new Set<string>();
  const pending = [current.revision];
  for (let index = 0; index < pending.length; index++) {
    const revision = pending[index]!;
    if (covered.has(revision)) continue;
    covered.add(revision);
    for (const parent of states.get(revision)?.parents ?? []) if (nodes.has(parent)) pending.push(parent);
  }
  if ([...archives].some((revision) => !covered.has(revision))) return unknown('uncovered-archive');
  if (covered.size !== nodes.size)
    return unknown(children.has(current.revision) ? 'stale-snapshot' : 'ambiguous-heads');

  // A complete path is required up to a trusted anchor. Continue through its known older edges for
  // coverage/cycle checks, but missing history behind that cut does not manufacture uncertainty.
  const checked = new Set<string>();
  const paths: { revision: string; strict: boolean }[] = [{ revision: current.revision, strict: true }];
  for (let index = 0; index < paths.length; index++) {
    const step = paths[index]!;
    const { revision } = step;
    const strict = step.strict && !anchors.has(revision);
    const key = `${revision}:${strict}`;
    if (checked.has(key)) continue;
    checked.add(key);
    for (const parent of states.get(revision)?.parents ?? []) {
      if (nodes.has(parent)) paths.push({ revision: parent, strict });
      else if (strict) return unknown('unknown-parent');
    }
  }
  return { kind: 'known', state: current };
}
