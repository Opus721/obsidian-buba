//                                                                                               
import { hasMilestoneData } from '../bases/milestone-model.ts';
import { readMilestoneOpV2, MILESTONE_STEPS_MAX, type MilestoneOpV2 } from './milestone-wire.ts';
export type { MilestoneOpV2 } from './milestone-wire.ts';
import { isLogTime } from '../bases/log/value.ts';
import {
  OP_BYTES_MAX,
  type SetStep,
  type ListStep,
  type CommentStep,
  type PlanStep,
} from '../bases/ops/plan.ts';
import {
  GITHUB_SYSTEM_ROLE,
  newerBase,
  ownComment,
  mayGiveVerdict,
  READER,
  githubDevelopmentFields,
} from '../bases/ops/access.ts';
import { parseBase, BASES_FORMAT } from '../bases/base.ts';
import { parseField, noteKey, FIELDS_FORMAT, type FieldSchema } from '../bases/fields.ts';
import { baseRefusal } from '../bases/access.ts';
import { rowFormat, STATUS_RECEIPT_KEY } from '../bases/row-format.ts';
import { parseLogLine } from '../bases/log/line.ts';
import { groupOf, statusOption } from '../bases/status.ts';
import { sameName } from '../bases/people.ts';
import { evaluateGithubConfig } from '../bases/github-config.ts';
import { COMMENT_KINDS, type FileComment } from '../storage/types.ts';
import {
  parseGitHubSource,
  readGitHubStatusProof,
  type GitHubSource,
  type GitHubStatusProof,
  type GitHubProofTrust,
  verifyLiveGitHubStatusProof,
  buildGitHubStatusLine,
  readGitHubRowReceipt,
} from './github-proof.ts';
import { exactCanonicalJson, stableJson } from './canonical.ts';
import { verifyOpContext, isAuthorizationFence, operationHash, type OpContext } from './op-context.ts';
import { statusId, statusObject, parseStatusAnchor, type KnownStatusAnchor } from './status-anchor.ts';
import {
  parseAgentImageSource,
  parseImageLinkStep,
  type ImageLinkStep,
  type AgentImageSource,
  type CommittedMediaBinding,
  parseMediaRef,
  imageSlot,
} from './media-wire.ts';
import {
  readFeaturePolicy,
  readConfigAck,
  readFeaturePolicyAck,
  imagesAllowed,
  githubPolicyMatches,
  type ConfigAck,
  type FeaturePolicyAck,
} from './features.ts';
import { statusWireEligibility, type StatusWireInput } from './status-wire.ts';
import type { ImageApplication } from './image-application.ts';
import { checkMilestoneOperation, projectMilestoneEffect, type MilestoneEffect } from './milestone-auth.ts';
import type { MilestoneCurrentFacts } from '../bases/ops/milestone-plan.ts';

export interface OpV2Head {
  v: 2;
  oid: string;
  at: string;
  role: string;
  by?: string;
  base: string;
  row: string;
  repeat?: never;
}
export interface GitHubOpV2 extends OpV2Head {
  role: typeof GITHUB_SYSTEM_ROLE;
  source: GitHubSource;
  do: (SetStep | ListStep)[];
  githubProof?: GitHubStatusProof;
}
export interface ImageOpV2 extends OpV2Head {
  source: AgentImageSource;
  do: [ImageLinkStep] | [CommentStep, ImageLinkStep];
}
export type WireOpV2 = GitHubOpV2 | ImageOpV2 | MilestoneOpV2;
export type LegacyStepReader = (value: unknown) => PlanStep | 'unknown' | null;
const keys = (raw: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(raw).every((key) => allowed.includes(key));

/** Shared structural v2 reader, called by transport and persisted replay; never checks trust or grants writes. */
export function readOpV2(raw: unknown, readLegacyStep: LegacyStepReader): WireOpV2 | 'unknown' | null {
  if (
    !statusObject(raw) ||
    raw.v !== 2 ||
    !statusId(raw.oid) ||
    !isLogTime(raw.at) ||
    !statusId(raw.base) ||
    !statusId(raw.row) ||
    typeof raw.role !== 'string' ||
    !raw.role ||
    raw.role.length > 64 ||
    [...raw.role].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    (raw.by !== undefined && !statusId(raw.by)) ||
    !Array.isArray(raw.do) ||
    raw.do.length < 1 ||
    raw.do.length > (statusObject(raw.source) && raw.source.kind === 'milestone' ? MILESTONE_STEPS_MAX : 2) ||
    exactCanonicalJson(raw, OP_BYTES_MAX) === null
  )
    return null;
  if (!keys(raw, ['v', 'oid', 'at', 'role', 'by', 'base', 'row', 'do', 'source', 'githubProof']))
    return 'unknown';
  const head: OpV2Head = {
    v: 2,
    oid: raw.oid,
    at: raw.at,
    role: raw.role,
    ...(raw.by === undefined ? {} : { by: raw.by }),
    base: raw.base,
    row: raw.row,
  };
  if (!statusObject(raw.source) || typeof raw.source.kind !== 'string') return null;
  if (raw.source.kind === 'milestone') return readMilestoneOpV2(raw, readLegacyStep);
  if (raw.source.kind === 'github') {
    const source = parseGitHubSource(raw.source);
    if (!source) return 'unknown';
    if (head.role !== GITHUB_SYSTEM_ROLE) return null;
    const steps: (SetStep | ListStep)[] = [];
    for (const item of raw.do) {
      if (statusObject(item) && typeof item.k === 'string' && !['set', 'add'].includes(item.k))
        return 'unknown';
      const step = readLegacyStep(item);
      if (step === 'unknown') return 'unknown';
      if (!step || (step.k !== 'set' && step.k !== 'add') || step.f === '@title') return null;
      if (
        !statusObject(item) ||
        !keys(item, step.k === 'set' ? ['k', 'f', 'was', 'now'] : ['k', 'f', 'items'])
      )
        return 'unknown';
      steps.push(step);
    }
    if (raw.githubProof !== undefined) {
      const result = readGitHubStatusProof(raw.githubProof);
      if (result.kind === 'unknown') return 'unknown';
      if (result.kind !== 'proof' || steps.length !== 1 || steps[0]!.k !== 'set') return null;
      const proof = result.proof,
        step = steps[0] as SetStep,
        p = proof.payload;
      if (
        !source.statusAnchor ||
        p.oid !== head.oid ||
        p.base !== head.base ||
        p.row !== head.row ||
        p.field !== step.f ||
        stableJson(p.was) !== stableJson(step.was) ||
        stableJson(p.now) !== stableJson(step.now) ||
        stableJson(p.source) !== stableJson(source)
      )
        return null;
      return { ...head, role: GITHUB_SYSTEM_ROLE, source, do: steps, githubProof: proof };
    }
    if (source.statusAnchor !== null) return null;
    if (
      steps.filter((step) => step.k === 'set').length > 1 ||
      steps.filter((step) => step.k === 'add').length > 1
    )
      return null;
    return { ...head, role: GITHUB_SYSTEM_ROLE, source, do: steps };
  }
  if (raw.source.kind === 'agent-image') {
    const source = parseAgentImageSource(raw.source);
    if (!source || raw.githubProof !== undefined || head.role.trim().toLowerCase() === GITHUB_SYSTEM_ROLE)
      return null;
    const last: unknown = raw.do.at(-1);
    if (statusObject(last) && last.k !== 'image-link') return 'unknown';
    const image = parseImageLinkStep(last);
    if (!image || image.mediaId !== source.mediaId) return null;
    if (raw.do.length === 1)
      return image.target.kind !== 'new-comment' ? { ...head, source, do: [image] } : null;
    const comment = readLegacyStep(raw.do[0]);
    if (comment === 'unknown') return 'unknown';
    if (!comment || comment.k !== 'comment' || image.target.kind !== 'new-comment') return null;
    if (!statusObject(raw.do[0]) || !keys(raw.do[0], ['k', 'text', 'kind', 'thread'])) return 'unknown';
    return { ...head, source, do: [comment, image] };
  }
  return 'unknown';
}

/** Trusted delivery/enqueue context. None of these values may be copied from an actor-supplied source/header. */
export interface V2Current {
  generation: number;
  recipient: { id: string; space: string; epoch: string };
  delivery: {
    recipient: string;
    space: string;
    epoch: string;
    oid: string;
    base: string;
    row: string;
    principal: { kind: 'github' | 'agent'; role: string; by?: string };
    /** Internal prepared producer context before the first atomic enqueue, or verified durable/signed delivery context. */
    issued?: OpContext;
  };
  capabilities: readonly string[];
  base: Record<string, unknown>;
  fields: Record<string, unknown>[];
  row: {
    base: string;
    id: string;
    fm: Record<string, unknown>;
    comments: readonly FileComment[];
    ownerAccepted: boolean;
    deleted?: boolean;
    /** Fresh base/row format latch result. Missing/null is unknown, never an implicit grant. */
    formatHeld?: boolean | null;
    owner?: { id: string; name: string } | null;
  };
  policy: unknown;
  configAck: unknown;
  /** Independently derived expected receipt for the current complete schema/policy. */
  expectedAck: ConfigAck | null;
  policyAck?: unknown;
  expectedPolicyAck?: FeaturePolicyAck | null;
  github?: {
    /** Current explicitly selected repository grant, separate from historical per-operation facts below. */
    repositoryIds: readonly number[];
    /** Current independent installation grant; never reconstructed from an old op/context. */
    installationBinding?: {
      installationId: number;
      /** Independent fresh counter from the current verified repo grant, never a generation/zero fallback. */
      authorizationFence: number | null;
      space: string;
      active: boolean;
      suspended: boolean;
      repositoryIds: readonly number[];
    };
    repository: {
      id: number;
      pullNumber: number;
      url: string;
      branch: string;
      /** Legacy server-only fact; device ownership comes solely from verified issued.branchOwned. */
      previousBranch?: string | null;
      headSha: string;
      stateDigest: string;
      signal: GitHubSource['signal'];
    };
    statusAnchor: KnownStatusAnchor | null;
    trust: GitHubProofTrust;
  };
  media?: CommittedMediaBinding;
  /** Independently captured original schemas and authenticated scoped rows, never operation-source substitutes. */
  milestone?: MilestoneCurrentFacts;
}
export interface V2AuthPorts {
  readCurrent(): V2Current;
  /** Uses the real status-wire input/history/LinkSight and current context, never a boolean permission. */
  statusWire?(op: GitHubOpV2, current: V2Current): StatusWireInput;
}
export type V2Effect =
  | { kind: 'github-links'; steps: (SetStep | ListStep)[] }
  | {
      kind: 'github-status';
      step: SetStep;
      proof: GitHubStatusProof;
      receipt: { v: 1; field: string; oid: string; proofSha256: string };
    }
  | { kind: 'image'; step: ImageLinkStep; comment?: CommentStep; ref: CommittedMediaBinding['ref'] }
  | MilestoneEffect;
/** Opaque, immutable preparation; a consumer still CAS-checks current state at its actual atomic write. */
export interface AuthorizedV2 {
  readonly oid: string;
  readonly generation: number;
  readonly effect: V2Effect;
}
export type V2Authorization =
  { kind: 'allowed'; permit: AuthorizedV2 } | { kind: 'hold'; why: string } | { kind: 'skip'; why: string };
export type V2StatusCompletion =
  | { kind: 'complete'; oid: string; field: string; proofSha256: string; anchor: KnownStatusAnchor }
  | { kind: 'hold'; why: string };
const permits = new WeakMap<object, { op: string; current: string; effect: V2Effect }>();
const hold = (why: string): V2Authorization => ({ kind: 'hold', why });
const skip = (why: string): V2Authorization => ({ kind: 'skip', why });
const same = (a: unknown, b: unknown): boolean => stableJson(a) === stableJson(b);
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
const recordVersion = (record: Record<string, unknown>, maximum: number): boolean =>
  record.version === undefined ||
  (typeof record.version === 'number' &&
    Number.isSafeInteger(record.version) &&
    record.version >= 1 &&
    record.version <= maximum);

/** Semantic preparation knows format3; actual consumers still enforce their independent ROWS_FORMAT fence. */
export const V2_ROW_FORMAT_CEILING = 4;
function supportedV2Row(current: Pick<V2Current, 'row' | 'base' | 'fields'>): boolean {
  if (current.row?.formatHeld !== false) return false;
  const format = rowFormat(current.row.fm);
  if (format === 4) {
    const base = parseBase(current.base);
    const fields = current.fields.map(parseField).filter((field): field is FieldSchema => !!field);
    if (!hasMilestoneData(base ?? undefined, fields)) return false;
  }
  return format !== 'unreadable' && (format === null || format <= V2_ROW_FORMAT_CEILING);
}

/** Re-run immediately before projection/queue/CAS. A restart needs fresh authorization; permits are never persisted. */
export function authorizedV2Effect(
  permit: AuthorizedV2 | null | undefined,
  op: WireOpV2,
  current: V2Current,
): V2Effect | null {
  const found = permit && permits.get(permit);
  if (
    !found ||
    !supportedV2Row(current) ||
    found.op !== exactCanonicalJson(op, OP_BYTES_MAX) ||
    found.current !== exactCanonicalJson(current, 1024 * 1024)
  )
    return null;
  return structuredClone(found.effect);
}

/** Current rights, exact schema/targets/anchor and live proof. No files, enqueue, time or ACK side effects. */
async function checkOpV2(
  op: WireOpV2,
  ports: V2AuthPorts,
  readLegacyStep: LegacyStepReader,
  completion = false,
  imageCompletion?: string,
  milestoneCompletion = false,
): Promise<
  V2Authorization | V2StatusCompletion | { kind: 'image-complete' } | { kind: 'milestone-complete' }
> {
  try {
    const parsed = readOpV2(op, readLegacyStep);
    if (!parsed || parsed === 'unknown') return hold('operation-shape');
    op = parsed;
    if (milestoneCompletion && op.source.kind !== 'milestone') return hold('milestone-completion-shape');
    if (imageCompletion && op.source.kind === 'milestone') return hold('image-completion-shape');
    if (completion && (op.source.kind !== 'github' || !('githubProof' in op) || !op.githubProof))
      return hold('status-completion-shape');
    const current = structuredClone(ports.readCurrent());
    const token = exactCanonicalJson(current, 1024 * 1024);
    if (!token || !Number.isSafeInteger(current.generation) || current.generation < 0)
      return hold('current-context');
    if (!supportedV2Row(current)) return hold('row-format');
    const rawComments: unknown = current.row.comments;
    if (typeof current.row.ownerAccepted !== 'boolean' || !Array.isArray(rawComments))
      return hold('row-context');
    if (current.row.deleted) return hold('row-gone');
    const { recipient, delivery } = current;
    if (
      !recipient ||
      !statusId(recipient.id) ||
      !statusId(recipient.space) ||
      !statusId(recipient.epoch) ||
      !delivery ||
      recipient.id !== delivery.recipient ||
      recipient.space !== delivery.space ||
      recipient.epoch !== delivery.epoch ||
      delivery.oid !== op.oid ||
      delivery.base !== op.base ||
      delivery.row !== op.row ||
      current.row.base !== op.base ||
      current.row.id !== op.row ||
      current.base.id !== op.base ||
      delivery.principal.role !== op.role ||
      delivery.principal.by !== op.by
    )
      return hold('recipient-context');
    const issued = await verifyOpContext(delivery.issued, op, {
      space: recipient.space,
      epoch: recipient.epoch,
      recipient: recipient.id,
    });
    if (!issued || issued.producer.kind !== delivery.principal.kind) return hold('issued-operation');
    if (
      op.source.kind === 'github' &&
      (issued.binding.kind !== 'github' ||
        !isAuthorizationFence(current.github?.installationBinding?.authorizationFence) ||
        current.github.installationBinding.authorizationFence !== issued.binding.authorizationFence)
    )
      return hold('github-authorization-fence');
    const info = parseBase(current.base);
    const fields = current.fields.map(parseField);
    if (
      !info ||
      !recordVersion(current.base, BASES_FORMAT) ||
      fields.some((f) => !f) ||
      current.fields.some((raw) => !recordVersion(raw, FIELDS_FORMAT)) ||
      new Set(fields.map((f) => f!.id)).size !== fields.length ||
      newerBase(info, fields as FieldSchema[]) ||
      info.migrating
    )
      return hold('schema');
    const schemas = fields as FieldSchema[];
    const policy = readFeaturePolicy(current.policy);
    if (!policy || policy.base !== op.base) return hold('policy');
    if (!policy.on || info.agents !== true)
      return op.source.kind === 'milestone' ? hold('milestone-closed') : skip('closed');
    if (baseRefusal(info, 'row-write')) return skip('locked');
    if (!current.capabilities.includes('op-v2')) return hold('capability');
    const ack = readConfigAck(current.configAck),
      expected = readConfigAck(current.expectedAck);
    const ackMatches =
      !!ack &&
      !!expected &&
      same(ack, expected) &&
      ack.base === op.base &&
      ack.at === policy.at &&
      ack.epoch === recipient.epoch;
    const policyAck = readFeaturePolicyAck(current.policyAck),
      policyExpected = readFeaturePolicyAck(current.expectedPolicyAck);
    const policyAckMatches =
      !!policyAck &&
      !!policyExpected &&
      same(policyAck, policyExpected) &&
      policyAck.base === op.base &&
      policyAck.at === policy.at &&
      policyAck.epoch === recipient.epoch;
    const owner = current.row.owner;
    if (owner && (op.by === owner.id || sameName(op.role, owner.name) || sameName(op.role, owner.id)))
      return skip('forbidden');
    let effect: V2Effect;
    if (op.source.kind === 'milestone') {
      const result = await checkMilestoneOperation(op as MilestoneOpV2, current, milestoneCompletion);
      if (result.kind === 'hold' || result.kind === 'skip') return result;
      if (result.kind === 'verified-after')
        return exactCanonicalJson(ports.readCurrent(), 1024 * 1024) === token
          ? { kind: 'milestone-complete' }
          : hold('current-changed');
      effect = result.effect;
    } else if (op.source.kind === 'github') {
      const githubOp = op as GitHubOpV2;
      const github = current.github;
      const installation = github?.installationBinding;
      if (
        !installation ||
        issued.binding.kind !== 'github' ||
        installation.active !== true ||
        installation.suspended !== false ||
        installation.space !== recipient.space ||
        installation.installationId !== issued.binding.installationId ||
        !Array.isArray(installation.repositoryIds) ||
        !installation.repositoryIds.includes(op.source.repositoryId)
      )
        return hold('github-installation');
      if (!current.capabilities.includes('github-v1')) return hold('capability');
      if (delivery.principal.kind !== 'github' || op.role !== GITHUB_SYSTEM_ROLE) return skip('forbidden');
      if (info.template !== 'tasks' || info.role?.dev !== true) return skip('role');
      if (
        !github ||
        !Array.isArray(github.repositoryIds) ||
        !github.repositoryIds.includes(op.source.repositoryId) ||
        github.repository.id !== op.source.repositoryId ||
        github.repository.pullNumber !== op.source.pullNumber ||
        github.repository.headSha !== op.source.headSha ||
        github.repository.stateDigest !== op.source.stateDigest ||
        github.repository.signal !== op.source.signal
      )
        return hold('repository');
      const fieldOf = (id: string) => schemas.find((f) => f.id === id && !f.archived && !f.rawType);
      if (githubOp.githubProof) {
        const config = await evaluateGithubConfig(current.base, current.fields);
        if (
          (!policyAckMatches && !ackMatches) ||
          config.kind !== 'known' ||
          config.digest !== op.source.configDigest ||
          (policyAckMatches ? policyAck.digest : ack!.digest) !== config.digest ||
          !githubPolicyMatches(current.policy, op.base, config.digest)
        )
          return hold('github-config');
        if (current.base.version !== 3 && current.base.version !== 4) return hold('status-format');
        const step = githubOp.do[0] as SetStep;
        const field = fieldOf(step.f),
          key = field && noteKey(field.prop);
        const rule = config.rules[op.source.signal];
        if (
          !field ||
          !key ||
          field.type !== 'status' ||
          info.role.fields.status !== field.id ||
          !rule ||
          rule.field !== field.id ||
          !same(step.now, rule.option)
        )
          return hold('status-rule');
        if (!parseStatusAnchor(github.statusAnchor, field.id)) return hold('status-anchor');
        if (!ports.statusWire) return hold('status-wire');
        const input = ports.statusWire(githubOp, current);
        const wire = await statusWireEligibility(input);
        if (
          wire.kind !== 'known' ||
          wire.scope.space !== recipient.space ||
          wire.scope.base !== op.base ||
          wire.scope.row !== op.row ||
          wire.scope.field !== field.id ||
          wire.signal !== op.source.signal ||
          wire.configDigest !== config.digest ||
          !input.selected ||
          !same(input.selected.was, step.was) ||
          !same(input.selected.now, step.now)
        )
          return hold('status-wire');
        const checked = await verifyLiveGitHubStatusProof(
          githubOp.githubProof,
          {
            space: recipient.space,
            epoch: recipient.epoch,
            oid: op.oid,
            base: op.base,
            row: op.row,
            field: field.id,
            was: step.was,
            now: step.now as SetStep['was'],
            source: githubOp.source,
          },
          github.trust,
          { epoch: recipient.epoch },
        );
        if (!checked.ok) return hold(checked.why);
        // Every valid log device id has eight ASCII bytes; this is a size preflight, not a fabricated log write.
        const sized = buildGitHubStatusLine(checked.proof, {
          at: op.at,
          dev: '00000000',
          ...(op.by ? { by: op.by } : {}),
        });
        if (!sized.ok) return hold(sized.why);
        if (completion) {
          // This checks the actual committed postimage; it cannot mint a write permit or substitute `was`.
          const storedReceipt = readGitHubRowReceipt(current.row.fm[STATUS_RECEIPT_KEY]);
          const receipt =
            storedReceipt.kind === 'legacy' || storedReceipt.kind === 'writer' ? storedReceipt.receipt : null;
          if (
            typeof rowFormat(current.row.fm) !== 'number' ||
            (rowFormat(current.row.fm) as number) < 3 ||
            (rowFormat(current.row.fm) as number) > 4 ||
            current.row.ownerAccepted ||
            !same(github.statusAnchor, op.source.statusAnchor) ||
            !same(current.row.fm[key] ?? null, step.now) ||
            !receipt ||
            receipt.oid !== op.oid ||
            receipt.field !== field.id ||
            receipt.proofSha256 !== checked.hash
          )
            return hold('status-completion-postimage');
          let committed = false;
          for (const text of input.history.lines) {
            const parsed = parseLogLine(text);
            if (parsed.kind !== 'line') return hold('status-completion-history');
            const line = parsed.line;
            if (!('oid' in line) || line.oid !== op.oid) continue;
            if (
              line.v !== 2 ||
              line.op !== 'row.set' ||
              line.row !== op.row ||
              line.f !== field.id ||
              line.via !== 'svc' ||
              line.by !== op.by ||
              !same(line.was, step.was) ||
              !same(line.now, step.now) ||
              !('githubProof' in line) ||
              !same(line.githubProof, checked.proof)
            )
              return hold('status-completion-history');
            committed = true;
          }
          if (!committed) return hold('status-completion-history');
          return {
            kind: 'complete',
            oid: op.oid,
            field: field.id,
            proofSha256: checked.hash,
            anchor: structuredClone(github.statusAnchor!),
          };
        }
        // Only verified provenance may classify a known mismatch as an external/manual change.
        if (!same(github.statusAnchor, op.source.statusAnchor)) return skip('changed');
        const value = current.row.fm[key] ?? null;
        const option = typeof value === 'string' ? statusOption(field.options, value) : undefined;
        const rawOptions = current.fields.find((raw) => raw.id === field.id)?.options;
        const matches =
          typeof value === 'string' && Array.isArray(rawOptions)
            ? rawOptions.filter(
                (raw) =>
                  statusObject(raw) &&
                  typeof raw.name === 'string' &&
                  statusOption([raw as unknown as import('../bases/fields.ts').SelectOption], value),
              )
            : [];
        if (!option || matches.length !== 1) return hold('status-value');
        if (current.row.ownerAccepted || groupOf(option) === 'done' || option.kind === 'cancelled')
          return skip('protected-status');
        if (!same(value, step.was)) return skip('changed');
        effect = {
          kind: 'github-status',
          step,
          proof: checked.proof,
          receipt: { v: 1, field: field.id, oid: op.oid, proofSha256: checked.hash },
        };
      } else {
        const development = githubDevelopmentFields(schemas);
        for (const step of githubOp.do) {
          const field = fieldOf(step.f),
            key = field && noteKey(field.prop);
          if (!field || !key) return skip('field');
          if (step.k === 'add') {
            // The exact repository URL is supplied by the trusted selected-repository binding.
            if (
              field.id !== development.pr?.id ||
              field.type !== 'url' ||
              field.many !== true ||
              step.items.length !== 1 ||
              step.items[0] !== github.repository.url
            )
              return skip('field');
          } else if (step.k === 'set') {
            if (
              field.id !== development.branch?.id ||
              field.type !== 'text' ||
              step.now !== github.repository.branch
            )
              return skip('field');
            const value = current.row.fm[key] ?? null;
            const empty = (part: unknown) => part === null || part === '';
            if (!(empty(value) && empty(step.was)) && !same(value, step.was)) return skip('changed');
            if (
              value !== null &&
              value !== '' &&
              (issued.binding.kind !== 'github' || issued.binding.branchOwned !== true)
            )
              return hold('branch-ownership');
          } else return hold('action');
        }
        effect = { kind: 'github-links', steps: githubOp.do };
      }
    } else {
      const imageOp = op as ImageOpV2;
      if (!current.capabilities.includes('images-v1')) return hold('capability');
      if (
        delivery.principal.kind !== 'agent' ||
        op.role.trim().toLowerCase() === READER ||
        op.role.trim().toLowerCase() === GITHUB_SYSTEM_ROLE
      )
        return skip('forbidden');
      if (!ackMatches || !ack) return hold('config-ack');
      if (!imagesAllowed(current.policy, info, recipient) || !ack.images) return skip('images-disabled');
      const binding = current.media,
        ref = binding && parseMediaRef(binding.ref);
      const step = imageOp.do.at(-1) as ImageLinkStep;
      if (
        !binding ||
        !ref ||
        binding.uploadId !== imageOp.source.uploadId ||
        binding.role !== op.role ||
        binding.by !== op.by ||
        binding.space !== recipient.space ||
        binding.epoch !== recipient.epoch ||
        binding.consentAt !== policy.at ||
        ref.id !== step.mediaId ||
        ref.id !== imageOp.source.mediaId ||
        ref.sha256 !== imageOp.source.sha256 ||
        ref.base !== op.base ||
        ref.row !== op.row ||
        ref.slot !== imageSlot(step.target, op.oid)
      )
        return hold('media-binding');
      if (step.target.kind === 'field') {
        const fieldId = step.target.field;
        const field = schemas.find((f) => f.id === fieldId && !f.archived && !f.rawType);
        if (!field || field.type !== 'files' || !noteKey(field.prop)) return skip('field');
      } else if (step.target.kind === 'comment') {
        const target = step.target;
        const comment = current.row.comments.find((c) => (c.first ?? c.id) === target.first);
        if (!comment) return skip('gone');
        if (Object.hasOwn(comment, 'source')) return skip('not-author');
        if (
          imageCompletion
            ? comment.id !== `image-edit-${imageCompletion}` || comment.replaces !== target.version
            : comment.id !== target.version
        )
          return skip('changed');
        try {
          ownComment({ role: op.role, via: 'svc' }, comment);
        } catch {
          return skip('not-author');
        }
      } else {
        const comment = imageOp.do[0] as CommentStep;
        if (
          !comment.text.trim() ||
          comment.text.length > 64 * 1024 ||
          (comment.kind !== undefined && !(COMMENT_KINDS as readonly string[]).includes(comment.kind))
        )
          return skip('value');
        if (comment.kind === 'verdict') {
          try {
            mayGiveVerdict({ role: op.role, via: 'svc' });
          } catch {
            return skip('forbidden');
          }
        }
        if (comment.thread && !current.row.comments.some((c) => (c.first ?? c.id) === comment.thread))
          return skip('thread');
        if (
          imageCompletion &&
          !current.row.comments.some((c) => c.idem === op.oid && c.text === comment.text && !c.replaces)
        )
          return hold('image-comment-completion');
      }
      effect = {
        kind: 'image',
        step,
        ref,
        ...(imageOp.do.length === 2 ? { comment: imageOp.do[0] } : {}),
      };
    }
    if (exactCanonicalJson(ports.readCurrent(), 1024 * 1024) !== token) return hold('current-changed');
    if (imageCompletion) return { kind: 'image-complete' };
    effect = freeze(structuredClone(effect));
    const permit = freeze({ oid: op.oid, generation: current.generation, effect });
    permits.set(permit, { op: exactCanonicalJson(op, OP_BYTES_MAX)!, current: token, effect });
    return { kind: 'allowed', permit };
  } catch {
    return hold('current-context');
  }
}

/** No async result, including a skip, may be based on a superseded recipient/schema/observation. */
export async function authorizeOpV2(
  op: WireOpV2,
  ports: V2AuthPorts,
  readLegacyStep: LegacyStepReader,
): Promise<V2Authorization> {
  try {
    const current = structuredClone(ports.readCurrent());
    const token = exactCanonicalJson(current, 1024 * 1024);
    if (!token) return hold('current-context');
    const result = await checkOpV2(
      op,
      { ...ports, readCurrent: () => structuredClone(current) },
      readLegacyStep,
    );
    return exactCanonicalJson(ports.readCurrent(), 1024 * 1024) === token &&
      result.kind !== 'complete' &&
      result.kind !== 'image-complete' &&
      result.kind !== 'milestone-complete'
      ? result
      : hold('current-changed');
  } catch {
    return hold('current-context');
  }
}

/** AFTER-only authority. The native consumer separately proves its exact durable ledger and every by/via/oid
 * journal step before ACK; this function never reconstructs an actual preimage or issues a mutation permit. */
export async function verifyAppliedMilestoneOp(
  op: MilestoneOpV2,
  ports: V2AuthPorts,
  readLegacyStep: LegacyStepReader,
): Promise<boolean> {
  try {
    const token = exactCanonicalJson(ports.readCurrent(), 1024 * 1024);
    if (!token) return false;
    const result = await checkOpV2(op, ports, readLegacyStep, false, undefined, true);
    return (
      result.kind === 'milestone-complete' && exactCanonicalJson(ports.readCurrent(), 1024 * 1024) === token
    );
  } catch {
    return false;
  }
}

/** Completion only over the actual current row. Does not reconstruct a preimage or mint a mutation permit.
 * The device separately checks its durable scoped ledger, exact native attachment and bytes. */
export async function verifyAppliedImageOp(
  op: ImageOpV2,
  ports: V2AuthPorts,
  readLegacyStep: LegacyStepReader,
): Promise<boolean> {
  const token = exactCanonicalJson(ports.readCurrent(), 1024 * 1024);
  if (!token) return false;
  const result = await checkOpV2(op, ports, readLegacyStep, false, (await operationHash(op)) ?? undefined);
  return result.kind === 'image-complete' && exactCanonicalJson(ports.readCurrent(), 1024 * 1024) === token;
}

/** Fresh authority for replaying an already durable receipt. No delivery, issued context or mutation permit exists
 * on this path. The device separately proves the immutable private ledger, physical bytes and ordinary journal. */
export type ImageReceiptCurrent = Pick<
  V2Current,
  'recipient' | 'capabilities' | 'base' | 'fields' | 'row' | 'policy' | 'configAck' | 'expectedAck' | 'media'
>;
export async function verifyImageReceiptAuthority(
  op: ImageOpV2,
  current: ImageReceiptCurrent,
  application: ImageApplication,
  readLegacyStep: LegacyStepReader,
): Promise<boolean> {
  try {
    const parsed = readOpV2(op, readLegacyStep);
    if (
      !parsed ||
      parsed === 'unknown' ||
      parsed.source.kind !== 'agent-image' ||
      application.operationHash !== (await operationHash(op)) ||
      !supportedV2Row(current)
    )
      return false;
    const info = parseBase(current.base),
      fields = current.fields.map(parseField),
      policy = readFeaturePolicy(current.policy);
    if (
      !info ||
      !recordVersion(current.base, BASES_FORMAT) ||
      fields.some((f) => !f) ||
      current.fields.some((f) => !recordVersion(f, FIELDS_FORMAT)) ||
      new Set(fields.map((f) => f!.id)).size !== fields.length ||
      newerBase(info, fields as FieldSchema[]) ||
      info.migrating ||
      baseRefusal(info, 'row-write') ||
      info.agents !== true ||
      !policy?.on ||
      policy.base !== op.base ||
      current.base.id !== op.base ||
      current.row.base !== op.base ||
      current.row.id !== op.row ||
      current.row.deleted ||
      !current.capabilities.includes('op-v2') ||
      !current.capabilities.includes('images-v1') ||
      [READER, GITHUB_SYSTEM_ROLE].includes(op.role.trim().toLowerCase()) ||
      !imagesAllowed(policy, info, current.recipient)
    )
      return false;
    const owner = current.row.owner;
    if (owner && (op.by === owner.id || sameName(op.role, owner.name) || sameName(op.role, owner.id)))
      return false;
    const ack = readConfigAck(current.configAck),
      expected = readConfigAck(current.expectedAck);
    if (
      !ack ||
      !expected ||
      !same(ack, expected) ||
      !ack.images ||
      ack.base !== op.base ||
      ack.at !== policy.at ||
      ack.epoch !== current.recipient.epoch
    )
      return false;
    const binding = current.media,
      ref = binding && parseMediaRef(binding.ref),
      target = (op.do.at(-1) as ImageLinkStep).target;
    if (
      !binding ||
      !ref ||
      binding.uploadId !== op.source.uploadId ||
      binding.role !== op.role ||
      binding.by !== op.by ||
      binding.space !== current.recipient.space ||
      binding.epoch !== current.recipient.epoch ||
      binding.consentAt !== policy.at ||
      ref.base !== op.base ||
      ref.row !== op.row ||
      ref.id !== op.source.mediaId ||
      ref.sha256 !== op.source.sha256 ||
      ref.slot !== imageSlot(target, op.oid) ||
      application.oid !== op.oid ||
      application.base !== op.base ||
      application.row !== op.row ||
      application.space !== current.recipient.space ||
      application.epoch !== current.recipient.epoch ||
      application.recipient !== current.recipient.id ||
      application.mediaId !== ref.id ||
      application.sha256 !== ref.sha256 ||
      !same(application.target, target)
    )
      return false;
    if (target.kind === 'field') {
      const field = fields.find((f) => f?.id === target.field);
      return (
        !!field &&
        field.type === 'files' &&
        !field.archived &&
        !field.rawType &&
        !!noteKey(field.prop) &&
        application.journal.kind === 'field' &&
        application.journal.field === target.field
      );
    }
    if (application.journal.kind !== 'comment') return false;
    const journal = application.journal;
    const comment = current.row.comments.find(
      (c) => c.id === journal.id && (c.first ?? c.id) === journal.first && c.replaces === journal.replaces,
    );
    if (!comment || Object.hasOwn(comment, 'source')) return false;
    ownComment({ role: op.role, via: 'svc' }, comment);
    if (target.kind === 'comment')
      return (
        comment.id === `image-edit-${application.operationHash}` &&
        (comment.first ?? comment.id) === target.first &&
        comment.replaces === target.version
      );
    const create = op.do[0];
    if (
      create.k !== 'comment' ||
      comment.idem !== op.oid ||
      comment.replaces ||
      comment.person !== op.by ||
      comment.text !== create.text ||
      comment.kind !== create.kind ||
      comment.thread !== create.thread
    )
      return false;
    if (create.kind === 'verdict') mayGiveVerdict({ role: op.role, via: 'svc' });
    return true;
  } catch {
    return false;
  }
}

/** Completion-only preflight over actual row3/receipt + complete durable proof history. The caller separately
 * requires its durable observer's current, unpaused token and repeats this check at the actual ACK boundary. */
export async function verifyAppliedGitHubStatus(
  op: GitHubOpV2,
  ports: V2AuthPorts,
  readLegacyStep: LegacyStepReader,
): Promise<V2StatusCompletion> {
  try {
    const current = structuredClone(ports.readCurrent()),
      token = exactCanonicalJson(current, 1024 * 1024);
    if (!token) return { kind: 'hold', why: 'current-context' };
    const result = await checkOpV2(
      op,
      { ...ports, readCurrent: () => structuredClone(current) },
      readLegacyStep,
      true,
    );
    if (exactCanonicalJson(ports.readCurrent(), 1024 * 1024) !== token)
      return { kind: 'hold', why: 'current-changed' };
    return result.kind === 'complete' ? result : { kind: 'hold', why: 'status-completion' };
  } catch {
    return { kind: 'hold', why: 'current-context' };
  }
}

export interface V2Projection {
  fm: Record<string, unknown>;
  comments: FileComment[];
}
export interface V2ObservedRow {
  fm: Readonly<Record<string, unknown>>;
  comments: readonly FileComment[];
  deleted: boolean;
}
/** A pure atomic projection. Nothing from a two-step media operation escapes if either target fails. */
export function projectAuthorizedV2(
  permit: AuthorizedV2 | null | undefined,
  op: WireOpV2,
  current: V2Current,
  observed?: V2ObservedRow,
): V2Projection | null {
  const effect = authorizedV2Effect(permit, op, current);
  if (!effect || current.row.deleted) return null;
  // A permit owns its complete preimage, not just the frontmatter. No stale discussion is copied over new state.
  if (
    observed &&
    (observed.deleted || !same(observed.fm, current.row.fm) || !same(observed.comments, current.row.comments))
  )
    return null;
  const fm = structuredClone(current.row.fm),
    comments = structuredClone(current.row.comments) as FileComment[];
  const key = (id: string) => {
    const field = current.fields.map(parseField).find((field) => field?.id === id);
    return field ? noteKey(field.prop) : null;
  };
  const append = (value: unknown, item: string): string[] | null => {
    if (value !== undefined && value !== null && !Array.isArray(value)) return null;
    const values = value == null ? [] : (value as unknown[]);
    if (values.some((part) => typeof part !== 'string')) return null;
    return values.includes(item) ? (values as string[]) : [...(values as string[]), item];
  };
  if (effect.kind === 'github-links') {
    for (const step of effect.steps) {
      const prop = key(step.f);
      if (!prop) return null;
      if (step.k === 'set') {
        const value = fm[prop] ?? null;
        const empty = (part: unknown) => part === null || part === '';
        if (!(empty(value) && empty(step.was)) && !same(value, step.was)) return null;
        fm[prop] = step.now;
      } else if (step.k === 'add') {
        const value = append(fm[prop], step.items[0]!);
        if (!value) return null;
        fm[prop] = value;
      } else return null;
    }
  } else if (effect.kind === 'github-status') {
    const prop = key(effect.step.f);
    if (!prop || !same(fm[prop] ?? null, effect.step.was)) return null;
    fm[prop] = effect.step.now;
  } else if (effect.kind === 'milestone') {
    const projected = projectMilestoneEffect(effect, current);
    if (!projected) return null;
    return { fm: projected, comments };
  } else {
    const { step, comment } = effect;
    const image = `buba-image:${step.mediaId}`;
    if (step.target.kind === 'field') {
      const prop = key(step.target.field);
      if (!prop) return null;
      const value = append(fm[prop], image);
      if (!value) return null;
      fm[prop] = value;
    } else if (step.target.kind === 'comment') {
      const target = step.target;
      const index = comments.findIndex((c) => (c.first ?? c.id) === target.first && c.id === target.version);
      if (index < 0) return null;
      const files = append(comments[index]!.files, image);
      if (!files) return null;
      comments[index] = { ...comments[index]!, files };
    } else {
      if (!comment) return null;
      const previous = comments.find((c) => c.idem === op.oid);
      if (previous) {
        if (!previous.files?.includes(image)) return null;
      } else
        comments.push({
          id: op.oid,
          text: comment.text,
          at: op.at,
          device: 'service',
          by: 'agent',
          role: op.role,
          ...(op.by ? { person: op.by } : {}),
          ...(comment.kind ? { kind: comment.kind } : {}),
          ...(comment.thread ? { thread: comment.thread } : {}),
          idem: op.oid,
          files: [image],
        });
    }
  }
  return { fm, comments };
}

export interface AtomicV2Preparation {
  op: WireOpV2;
  effect: V2Effect;
  expected: {
    generation: number;
    recipient: V2Current['recipient'];
    fm: Record<string, unknown>;
    comments: readonly FileComment[];
  };
}
/** Device/server port. A caller consumes this only in a guarded atomic writer; it never implies durability/ACK. */
export function prepareAuthorizedV2(
  permit: AuthorizedV2,
  op: WireOpV2,
  current: V2Current,
): AtomicV2Preparation | null {
  const effect = authorizedV2Effect(permit, op, current);
  if (!effect || !projectAuthorizedV2(permit, op, current)) return null;
  return freeze(
    structuredClone({
      op,
      effect,
      expected: {
        generation: current.generation,
        recipient: current.recipient,
        fm: current.row.fm,
        comments: current.row.comments,
      },
    }),
  );
}
