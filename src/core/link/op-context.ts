// Bounded, public operation origin only. Authentication of the enclosing reply/transaction belongs to its owner.
import { isWireId } from './wire-id.ts';
import { OP_BYTES_MAX } from '../bases/ops/plan.ts';
import { exactCanonicalJson } from './canonical.ts';
import { sha256Hex } from './sign.ts';
import { mediaWireId as id, mediaWireObject as object } from './media-wire.ts';
import type { WireOpV2 } from './op-v2.ts';

interface ContextHead {
  v: 1;
  oid: string;
  operationHash: string;
  space: string;
  epoch: string;
  recipient: string;
}
export type OpContext = ContextHead &
  (
    | {
        producer: { kind: 'github'; role: 'github'; by?: string };
        binding: {
          kind: 'github';
          installationId: number;
          repositoryId: number;
          authorizationFence: number;
          branchOwned?: true;
        };
      }
    | {
        producer: { kind: 'agent'; role: string; by?: string };
        binding: { kind: 'agent-image'; uploadId: string; mediaId: string; sha256: string };
      }
    | {
        producer: { kind: 'agent'; role: string; by?: string };
        binding: {
          kind: 'milestone';
          projectsBase: string;
          catalogBase: string;
          projectField: string;
          milestoneField: string;
          stageRevision: string | null;
        };
      }
  );
const exact = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
) =>
  required.every((key) => Object.hasOwn(value, key)) &&
  Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isAuthorizationFence = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
export function readOpContext(raw: unknown): OpContext | null {
  if (
    !object(raw) ||
    !exact(raw, ['v', 'oid', 'operationHash', 'space', 'epoch', 'recipient', 'producer', 'binding']) ||
    raw.v !== 1 ||
    !id(raw.oid) ||
    !hash(raw.operationHash) ||
    !id(raw.space) ||
    !id(raw.epoch) ||
    !id(raw.recipient) ||
    !object(raw.producer) ||
    !object(raw.binding) ||
    !exact(raw.producer, ['kind', 'role'], ['by']) ||
    typeof raw.producer.role !== 'string' ||
    !raw.producer.role.trim() ||
    raw.producer.role.length > 64 ||
    [...raw.producer.role].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    (raw.producer.by !== undefined && !id(raw.producer.by))
  )
    return null;
  const producer = raw.producer,
    binding = raw.binding;
  if (
    producer.kind === 'github' &&
    producer.role === 'github' &&
    binding.kind === 'github' &&
    exact(binding, ['kind', 'installationId', 'repositoryId', 'authorizationFence'], ['branchOwned']) &&
    isAuthorizationFence(binding.authorizationFence) &&
    (binding.branchOwned === undefined || binding.branchOwned === true) &&
    positive(binding.installationId) &&
    positive(binding.repositoryId)
  )
    return structuredClone(raw) as unknown as OpContext;
  if (
    producer.kind === 'agent' &&
    (producer.role as string).trim().toLowerCase() !== 'github' &&
    binding.kind === 'agent-image' &&
    exact(binding, ['kind', 'uploadId', 'mediaId', 'sha256']) &&
    id(binding.uploadId) &&
    id(binding.mediaId) &&
    hash(binding.sha256)
  )
    return structuredClone(raw) as unknown as OpContext;
  if (
    producer.kind === 'agent' &&
    (producer.role as string).trim().toLowerCase() !== 'github' &&
    binding.kind === 'milestone' &&
    exact(binding, [
      'kind',
      'projectsBase',
      'catalogBase',
      'projectField',
      'milestoneField',
      'stageRevision',
    ]) &&
    [binding.projectsBase, binding.catalogBase, binding.projectField, binding.milestoneField].every(
      isWireId,
    ) &&
    (binding.stageRevision === null || hash(binding.stageRevision))
  )
    return structuredClone(raw) as unknown as OpContext;
  return null;
}
/** Full canonical issued operation, including immutable proof bytes. It is an identity hash, not a trust grant. */
export async function operationHash(value: unknown): Promise<string | null> {
  const text = exactCanonicalJson(value, OP_BYTES_MAX);
  return object(value) && value.v === 2 && text !== null ? sha256Hex(text) : null;
}
/** Synchronous shape/identity pairing. Current scope, exact hash and cryptographic transport trust are separate. */
export function opContextPairs(context: OpContext, op: WireOpV2): boolean {
  if (context.oid !== op.oid || context.producer.role !== op.role || context.producer.by !== op.by)
    return false;
  if (
    'githubProof' in op &&
    op.githubProof &&
    (context.space !== op.githubProof.payload.space || context.epoch !== op.githubProof.payload.epoch)
  )
    return false;
  if (op.source.kind === 'github')
    return (
      context.producer.kind === 'github' &&
      context.binding.kind === 'github' &&
      context.binding.repositoryId === op.source.repositoryId
    );
  if (op.source.kind === 'milestone')
    return (
      context.producer.kind === 'agent' &&
      context.binding.kind === 'milestone' &&
      context.binding.projectsBase === op.source.projectsBase &&
      context.binding.catalogBase === op.source.catalogBase &&
      context.binding.projectField === op.source.projectField &&
      context.binding.milestoneField === op.source.milestoneField &&
      context.binding.stageRevision === (op.source.stage?.revision ?? null)
    );
  return (
    context.producer.kind === 'agent' &&
    context.binding.kind === 'agent-image' &&
    context.binding.uploadId === op.source.uploadId &&
    context.binding.mediaId === op.source.mediaId &&
    context.binding.sha256 === op.source.sha256
  );
}
export async function verifyOpContext(
  raw: unknown,
  op: WireOpV2,
  expected: { space: string; epoch: string; recipient: string },
): Promise<OpContext | null> {
  try {
    const context = readOpContext(raw);
    if (
      !context ||
      !opContextPairs(context, op) ||
      context.space !== expected.space ||
      context.epoch !== expected.epoch ||
      context.recipient !== expected.recipient ||
      (await operationHash(op)) !== context.operationHash
    )
      return null;
    return context;
  } catch {
    return null;
  }
}
