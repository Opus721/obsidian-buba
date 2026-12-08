//                                                                                                          
import type { BaseInfo } from '../bases/base.ts';
import { isLogTime } from '../bases/log/value.ts';
import { isDeviceId } from '../storage/types.ts';
import { isWireId } from './wire-id.ts';
import { stableJson } from './canonical.ts';

export const KNOWN_CAPABILITIES = [
  'github-v1',
  'github-history-witness-v1',
  'images-v1',
  'op-v2',
  'linear-source-v1',
  'milestones-v1',
] as const;
export type Capability = (typeof KNOWN_CAPABILITIES)[number];
export const FEATURE_POLICY_VERSION = 1;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Known strings in both offers, deduplicated in canonical order. No default for an older peer. */
export function intersectCapabilities(local: unknown, remote: unknown): Capability[] {
  if (!Array.isArray(local) || !Array.isArray(remote)) return [];
  return KNOWN_CAPABILITIES.filter((capability) => local.includes(capability) && remote.includes(capability));
}

export interface GithubPolicy {
  v: 1;
  at: string;
  digest: string;
}
export interface ImagesConsent {
  v: 1;
  on: boolean;
  at: string;
  space: string;
  epoch: string;
}
/** Unknown extensions remain raw; reading them never implies consent. */
export interface FeaturePolicy extends Record<string, unknown> {
  v: 1;
  base: string;
  on: boolean;
  at: string;
  dev: string;
  github?: unknown;
  images?: unknown;
}
export interface ConfigAck {
  base: string;
  at: string;
  digest: string;
  images: boolean;
  epoch: string;
}
/** Configuration readiness only. This receipt grants no media, revoke, read or unpin permission. */
export interface FeaturePolicyAck {
  base: string;
  at: string;
  digest: string;
  epoch: string;
}
export const FEATURE_POLICY_ACKS_MAX = 256;
export function readFeaturePolicyAck(raw: unknown): FeaturePolicyAck | null {
  return object(raw) &&
    Object.keys(raw).length === 4 &&
    isWireId(raw.base) &&
    isLogTime(raw.at) &&
    hash(raw.digest) &&
    isWireId(raw.epoch)
    ? { base: raw.base, at: raw.at, digest: raw.digest, epoch: raw.epoch }
    : null;
}
export function featurePolicyAckMatches(actual: unknown, expected: FeaturePolicyAck): boolean {
  const ack = readFeaturePolicyAck(actual),
    wanted = readFeaturePolicyAck(expected);
  return (
    !!ack &&
    !!wanted &&
    ack.base === wanted.base &&
    ack.at === wanted.at &&
    ack.digest === wanted.digest &&
    ack.epoch === wanted.epoch
  );
}
export interface FeatureContext {
  base: string;
  dev: string;
  at: string;
  space: string;
  epoch: string;
}
export type FeaturePolicyContext = Pick<FeatureContext, 'base' | 'dev' | 'at'> &
  Partial<Pick<FeatureContext, 'space' | 'epoch'>>;
export class GithubSettingsConflict extends Error {
  constructor() {
    super('GitHub settings changed during the operation');
  }
}

/** Only actual source evidence belongs in settings CAS identity. Read-view clocks/flags are not source data. */
export function settingsSourceKey(snapshot: {
  base: unknown;
  schemas: readonly unknown[];
  policy: unknown;
  generation: string;
  scope: unknown;
}): string {
  const { base, schemas, policy, generation, scope } = snapshot;
  return stableJson({ base, schemas, policy, generation, scope });
}

export function readGithubPolicy(raw: unknown): GithubPolicy | null {
  return object(raw) && raw.v === 1 && isLogTime(raw.at) && hash(raw.digest)
    ? { v: 1, at: raw.at, digest: raw.digest }
    : null;
}
export function readImagesConsent(raw: unknown): ImagesConsent | null {
  return object(raw) &&
    raw.v === 1 &&
    typeof raw.on === 'boolean' &&
    isLogTime(raw.at) &&
    isWireId(raw.space) &&
    isWireId(raw.epoch)
    ? { v: 1, on: raw.on, at: raw.at, space: raw.space, epoch: raw.epoch }
    : null;
}
export function readFeaturePolicy(raw: unknown): FeaturePolicy | null {
  if (
    !object(raw) ||
    raw.v !== FEATURE_POLICY_VERSION ||
    !isWireId(raw.base) ||
    typeof raw.on !== 'boolean' ||
    !isLogTime(raw.at) ||
    !isDeviceId(raw.dev)
  )
    return null;
  return { ...raw, v: 1, base: raw.base, on: raw.on, at: raw.at, dev: raw.dev };
}

/** Exact receipt envelope; a partial/unknown receipt cannot confirm any subset of a newer policy. */
export function readConfigAck(raw: unknown): ConfigAck | null {
  if (
    !object(raw) ||
    Object.keys(raw).length !== 5 ||
    !isWireId(raw.base) ||
    !isLogTime(raw.at) ||
    !hash(raw.digest) ||
    typeof raw.images !== 'boolean' ||
    !isWireId(raw.epoch)
  )
    return null;
  return { base: raw.base, at: raw.at, digest: raw.digest, images: raw.images, epoch: raw.epoch };
}
export function configAckMatches(actual: unknown, expected: ConfigAck): boolean {
  const ack = readConfigAck(actual),
    wanted = readConfigAck(expected);
  return (
    !!ack &&
    !!wanted &&
    ack.base === wanted.base &&
    ack.at === wanted.at &&
    ack.digest === wanted.digest &&
    ack.images === wanted.images &&
    ack.epoch === wanted.epoch
  );
}

/** Local permission only; false takes effect offline immediately and cannot be overruled by an old server ACK. */
export function imagesAllowed(
  raw: unknown,
  base: Pick<BaseInfo, 'id' | 'agents'>,
  context: Pick<FeatureContext, 'space' | 'epoch'>,
): boolean {
  const policy = readFeaturePolicy(raw);
  const images = policy && readImagesConsent(policy.images);
  return (
    !!policy &&
    policy.base === base.id &&
    base.agents === true &&
    policy.on &&
    !!images &&
    images.on &&
    images.at === policy.at &&
    images.space === context.space &&
    images.epoch === context.epoch
  );
}

/** A matching version is necessary for GitHub rules, but neither it nor capabilities grant base/role rights. */
export function githubPolicyMatches(raw: unknown, base: string, digest: string): boolean {
  const policy = readFeaturePolicy(raw);
  const github = policy && readGithubPolicy(policy.github);
  return (
    !!policy &&
    policy.base === base &&
    policy.on &&
    !!github &&
    github.at === policy.at &&
    github.digest === digest
  );
}

export type FeaturePolicyAction =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'images'; on: boolean }
  | { kind: 'github'; digest: string; preserveImages?: boolean };

/**
 * Plan an already-authorized human action. Caller persists the whole result durably through the existing writer;
 * no network answer calls this function. It never overwrites unknown versions or silently restores stale consent.
 */
export function changeFeaturePolicy(
  previous: unknown,
  action: FeaturePolicyAction,
  context: FeaturePolicyContext,
): FeaturePolicy {
  const old = previous === undefined ? null : readFeaturePolicy(previous);
  if (previous !== undefined && !old) throw new RangeError('unknown policy');
  if (
    !isWireId(context.base) ||
    !isDeviceId(context.dev) ||
    !isLogTime(context.at) ||
    ((context.space !== undefined || context.epoch !== undefined) &&
      (!isWireId(context.space) || !isWireId(context.epoch))) ||
    (old && old.base !== context.base)
  )
    throw new RangeError('policy context');
  const at = old && old.at >= context.at ? new Date(Date.parse(old.at) + 1).toISOString() : context.at;
  if (!isLogTime(at)) throw new RangeError('policy time');
  if (action.kind === 'github' && !hash(action.digest)) throw new RangeError('github digest');
  if (action.kind === 'images' && action.on && old?.on !== true) throw new RangeError('base is closed');
  if (action.kind === 'images' && action.on && (!context.space || !context.epoch))
    throw new RangeError('service scope is unknown');
  const next: FeaturePolicy = {
    ...old,
    v: 1,
    base: context.base,
    on: action.kind === 'open' || (action.kind !== 'close' && old?.on === true),
    at,
    dev: context.dev,
  };
  const wasImages = old && readImagesConsent(old.images);
  const unknownImages = old?.images !== undefined && !wasImages;
  const wasGithub = old && readGithubPolicy(old.github);
  if (
    (unknownImages &&
      ((action.kind === 'images' && action.on) || (action.kind === 'github' && action.preserveImages))) ||
    (old?.github !== undefined && !wasGithub && action.kind === 'github')
  )
    throw new RangeError('unknown feature policy');
  const consentStillValid =
    !!old &&
    !!wasImages &&
    wasImages.at === old.at &&
    context.space !== undefined &&
    context.epoch !== undefined &&
    wasImages.space === context.space &&
    wasImages.epoch === context.epoch;
  const allowImages =
    action.kind === 'images'
      ? action.on
      : action.kind === 'github' && action.preserveImages === true && consentStillValid && wasImages.on;
  if (!unknownImages && context.space && context.epoch)
    next.images = {
      ...(object(old?.images) ? old.images : {}),
      v: 1,
      on: !!allowImages && next.on,
      at,
      space: context.space,
      epoch: context.epoch,
    } satisfies ImagesConsent;
  else if (!unknownImages && wasImages)
    next.images = { ...(object(old?.images) ? old.images : {}), ...wasImages, at, on: false };
  if (action.kind === 'github')
    next.github = {
      ...(object(old?.github) ? old.github : {}),
      v: 1,
      at,
      digest: action.digest,
    } satisfies GithubPolicy;
  else if (wasGithub && wasGithub.at === old.at)
    next.github = { ...(object(old?.github) ? old.github : {}), ...wasGithub, at };
  return next;
}

/** Latest complete word; at equality, a closed base or denied images wins. Unresolved equal-time grants give null. */
export function latestFeaturePolicy(left: unknown, right: unknown): FeaturePolicy | null {
  const first = readFeaturePolicy(left),
    second = readFeaturePolicy(right);
  if (!first || !second || first.base !== second.base) return null;
  if (first.at !== second.at) return first.at > second.at ? first : second;
  if (first.on !== second.on) return first.on ? second : first;
  const a = readImagesConsent(first.images),
    b = readImagesConsent(second.images);
  const on = (consent: ImagesConsent | null) => consent?.on === true && consent.at === first.at;
  if (on(a) !== on(b)) return on(a) ? second : first;
  // A conflict cannot choose a space/epoch/config by arrival order and accidentally grant its privileges.
  return stableJson({ on: first.on, images: a, github: readGithubPolicy(first.github) }) ===
    stableJson({ on: second.on, images: b, github: readGithubPolicy(second.github) })
    ? first
    : null;
}
