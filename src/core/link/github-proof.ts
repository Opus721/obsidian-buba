//                                                                                                    
import { isLogTime, isLogValue, LINE_MAX } from '../bases/log/value.ts';
import type { LogValue } from '../bases/log/value.ts';
import { isDeviceId } from '../storage/types.ts';
import { exactCanonicalJson, stableJson } from './canonical.ts';
import { SPACE } from './pair-link.ts';
import {
  exportPublicKey,
  fromB64u,
  importPublicKey,
  keyFingerprint,
  sha256Hex,
  signText,
  verifyText,
} from './sign.ts';
import { parseStatusAnchor, SHA256_HEX, statusId, statusObject } from './status-anchor.ts';
import type { KnownStatusAnchor, StatusEventClass, StatusScope } from './status-anchor.ts';

export const GITHUB_STATUS_PROOF_MAX = 4096;
export const GITHUB_STATUS_PROOF_DOMAIN = 'buba-github-status-proof-v1';
export const GITHUB_PROOF_KEYS_MAX = 256;
export const GITHUB_OBSERVATION_CHAIN_MAX = 256;
export const GITHUB_OBSERVATION_BYTES_MAX = 1024 * 1024;
export interface GitHubSource {
  kind: 'github';
  repositoryId: number;
  pullNumber: number;
  headSha: string;
  signal: 'opened' | 'approved' | 'merged';
  stateDigest: string;
  configDigest: string;
  statusAnchor: KnownStatusAnchor | null;
}
export interface GitHubStatusPayload extends StatusScope {
  space: string;
  epoch: string;
  oid: string;
  was: LogValue;
  now: LogValue;
  source: GitHubSource;
}
export interface GitHubStatusProof {
  v: 1;
  key: string;
  payload: GitHubStatusPayload;
  sig: string;
}
export interface GitHubStatusReceipt {
  v: 1;
  field: string;
  oid: string;
  proofSha256: string;
}
/** Local row persistence only. This is neither signed provenance nor authority to replay a write. */
export interface GitHubRowReceiptWriter {
  dev: string;
  intentSha256: string;
}
export interface GitHubRowReceiptEnvelope {
  v: 2;
  receipt: GitHubStatusReceipt;
  writer: GitHubRowReceiptWriter;
}
export type GitHubRowReceipt =
  | { kind: 'absent' }
  | { kind: 'legacy'; receipt: GitHubStatusReceipt }
  | { kind: 'writer'; receipt: GitHubStatusReceipt; writer: GitHubRowReceiptWriter }
  | { kind: 'unknown' };
/** Two bounded wire ids, two SHA-256 digests and the fixed envelope keys fit without clipping. */
export const GITHUB_ROW_RECEIPT_MAX = 4096;
export interface GitHubStatusLogLine {
  v: 2;
  at: string;
  dev: string;
  op: 'row.set';
  row: string;
  f: string;
  was: LogValue;
  now: LogValue;
  by?: string;
  via: 'svc';
  oid: string;
  githubProof: GitHubStatusProof;
}
export type GitHubProofCheck =
  { ok: true; proof: GitHubStatusProof; hash: string } | { ok: false; why: string };

const keys = (v: Record<string, unknown>, expected: readonly string[]): boolean =>
  Object.keys(v).length === expected.length && expected.every((key) => Object.hasOwn(v, key));
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const hash = (v: unknown): v is string => typeof v === 'string' && SHA256_HEX.test(v);
/** No clipped value is ever signed as a substitute for the literal original status. */
function literal(value: unknown): value is LogValue {
  return isLogValue(value) && (value === null || typeof value !== 'object' || Array.isArray(value));
}
function publicText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 344) return false;
  const bytes = fromB64u(value);
  return !!bytes && bytes.length > 0 && bytes.length <= 256;
}

/** Full source; unknown extensions remain unknown, never silently disappear from a signed payload. */
export function parseGitHubSource(value: unknown): GitHubSource | null {
  if (
    !statusObject(value) ||
    !keys(value, [
      'kind',
      'repositoryId',
      'pullNumber',
      'headSha',
      'signal',
      'stateDigest',
      'configDigest',
      'statusAnchor',
    ]) ||
    value.kind !== 'github' ||
    !positive(value.repositoryId) ||
    !positive(value.pullNumber) ||
    typeof value.headSha !== 'string' ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.headSha) ||
    !['opened', 'approved', 'merged'].includes(value.signal as string) ||
    !hash(value.stateDigest) ||
    !hash(value.configDigest)
  )
    return null;
  const statusAnchor = value.statusAnchor === null ? null : parseStatusAnchor(value.statusAnchor);
  if (value.statusAnchor !== null && statusAnchor === null) return null;
  return {
    kind: 'github',
    repositoryId: value.repositoryId,
    pullNumber: value.pullNumber,
    headSha: value.headSha,
    signal: value.signal as GitHubSource['signal'],
    stateDigest: value.stateDigest,
    configDigest: value.configDigest,
    statusAnchor,
  };
}

export function parseGitHubStatusPayload(value: unknown): GitHubStatusPayload | null {
  if (
    !statusObject(value) ||
    !keys(value, ['space', 'epoch', 'oid', 'base', 'row', 'field', 'was', 'now', 'source']) ||
    typeof value.space !== 'string' ||
    !SPACE.test(value.space) ||
    !statusId(value.epoch) ||
    !statusId(value.oid) ||
    !statusId(value.base) ||
    !statusId(value.row) ||
    !statusId(value.field) ||
    !literal(value.was) ||
    !literal(value.now)
  )
    return null;
  const source = parseGitHubSource(value.source);
  if (
    !source ||
    !source.statusAnchor ||
    source.statusAnchor.field !== value.field ||
    exactCanonicalJson(value, GITHUB_STATUS_PROOF_MAX) === null
  )
    return null;
  // Snapshot the exact JSON values before any crypto await; callers cannot change what is being checked.
  return JSON.parse(
    stableJson({
      space: value.space,
      epoch: value.epoch,
      oid: value.oid,
      base: value.base,
      row: value.row,
      field: value.field,
      was: value.was,
      now: value.now,
      source,
    }),
  ) as GitHubStatusPayload;
}

export function parseGitHubStatusProof(value: unknown): GitHubStatusProof | null {
  if (
    exactCanonicalJson(value, GITHUB_STATUS_PROOF_MAX) === null ||
    !statusObject(value) ||
    !keys(value, ['v', 'key', 'payload', 'sig']) ||
    value.v !== 1 ||
    !publicText(value.key) ||
    typeof value.sig !== 'string' ||
    value.sig.length !== 86 ||
    fromB64u(value.sig)?.length !== 64
  )
    return null;
  const payload = parseGitHubStatusPayload(value.payload);
  return payload ? { v: 1, key: value.key, payload, sig: value.sig } : null;
}

/** Parser-facing distinction: future discriminants must remain deferred, rather than damaged/dropped. */
export function readGitHubStatusProof(
  value: unknown,
): { kind: 'proof'; proof: GitHubStatusProof } | { kind: 'unknown' } | { kind: 'broken' } {
  if (statusObject(value)) {
    if (typeof value.v === 'number' && Number.isInteger(value.v) && value.v > 1) return { kind: 'unknown' };
    if (statusObject(value.payload) && statusObject(value.payload.source)) {
      const source = value.payload.source;
      if (
        (typeof source.kind === 'string' && source.kind !== 'github') ||
        (typeof source.signal === 'string' && !['opened', 'approved', 'merged'].includes(source.signal)) ||
        (statusObject(source.statusAnchor) &&
          typeof source.statusAnchor.v === 'number' &&
          source.statusAnchor.v > 1)
      )
        return { kind: 'unknown' };
    }
  }
  const proof = parseGitHubStatusProof(value);
  return proof ? { kind: 'proof', proof } : { kind: 'broken' };
}

export function parseGitHubStatusReceipt(value: unknown): GitHubStatusReceipt | null {
  if (
    !statusObject(value) ||
    !keys(value, ['v', 'field', 'oid', 'proofSha256']) ||
    value.v !== 1 ||
    !statusId(value.field) ||
    !statusId(value.oid) ||
    !hash(value.proofSha256)
  )
    return null;
  return { v: 1, field: value.field, oid: value.oid, proofSha256: value.proofSha256 };
}

/** Read the complete local container before unwrapping. Legacy proof/observation parsers remain strict v1. */
export function readGitHubRowReceipt(value: unknown): GitHubRowReceipt {
  if (value === undefined || value === null) return { kind: 'absent' };
  if (exactCanonicalJson(value, GITHUB_ROW_RECEIPT_MAX) === null || !statusObject(value))
    return { kind: 'unknown' };
  const ownJsonKeys = (v: Record<string, unknown>): boolean =>
    Reflect.ownKeys(v).length === Object.keys(v).length;
  if (!ownJsonKeys(value)) return { kind: 'unknown' };
  const legacy = parseGitHubStatusReceipt(value);
  if (legacy) return { kind: 'legacy', receipt: legacy };
  if (!keys(value, ['v', 'receipt', 'writer']) || value.v !== 2 || !statusObject(value.writer))
    return { kind: 'unknown' };
  const receipt = parseGitHubStatusReceipt(value.receipt);
  const writer = value.writer;
  if (
    !receipt ||
    !ownJsonKeys(value.receipt as Record<string, unknown>) ||
    !ownJsonKeys(writer) ||
    !keys(writer, ['dev', 'intentSha256']) ||
    !isDeviceId(writer.dev) ||
    !hash(writer.intentSha256)
  )
    return { kind: 'unknown' };
  return {
    kind: 'writer',
    receipt,
    writer: { dev: writer.dev, intentSha256: writer.intentSha256 },
  };
}

/** Compose only a checked local claim. The caller separately proves current authorization and exact intent. */
export function composeGitHubRowReceipt(receipt: unknown, writer: unknown): GitHubRowReceiptEnvelope | null {
  const read = readGitHubRowReceipt({ v: 2, receipt, writer });
  return read.kind === 'writer' ? { v: 2, receipt: read.receipt, writer: read.writer } : null;
}

/** Canonical JSON of the complete proof, including key and signature. Hash alone establishes no trust. */
export async function gitHubStatusProofHash(value: unknown): Promise<string | null> {
  const proof = parseGitHubStatusProof(value);
  return proof ? sha256Hex(stableJson(proof)) : null;
}

/** Pure serialization/preflight for the future v2 log writer. No clipping or crypto/authorization claim. */
export function buildGitHubStatusLine(
  value: unknown,
  head: { at: string; dev: string; by?: string },
): { ok: true; line: GitHubStatusLogLine; text: string } | { ok: false; why: string } {
  const proof = parseGitHubStatusProof(value);
  if (!proof || !isLogTime(head.at) || !isDeviceId(head.dev) || (head.by !== undefined && !statusId(head.by)))
    return { ok: false, why: 'github-line-shape' };
  const p = proof.payload;
  const line: GitHubStatusLogLine = {
    v: 2,
    at: head.at,
    dev: head.dev,
    op: 'row.set',
    row: p.row,
    f: p.field,
    was: p.was,
    now: p.now,
    ...(head.by === undefined ? {} : { by: head.by }),
    via: 'svc',
    oid: p.oid,
    githubProof: proof,
  };
  if (exactCanonicalJson(line, LINE_MAX) === null) return { ok: false, why: 'github-line-size' };
  return { ok: true, line, text: JSON.stringify(line) };
}
export function gitHubStatusProofString(proof: Pick<GitHubStatusProof, 'v' | 'key' | 'payload'>): string {
  return `${GITHUB_STATUS_PROOF_DOMAIN}\n${stableJson({ v: proof.v, key: proof.key, payload: proof.payload })}`;
}

/**
 * Pure signing port. The caller must freshly check wire identity, current config/role/map/access and ordinary
 * permissions before signing/enqueueing. It must persist and reuse the returned proof for repeated oid; ECDSA
 * signatures are randomized and a second signing call is not an idempotence store.
 */
export async function signGitHubStatusProof(
  privateKey: CryptoKey,
  publicKey: string,
  value: unknown,
): Promise<GitHubProofCheck> {
  const payload = parseGitHubStatusPayload(value);
  if (!payload || !publicText(publicKey)) return { ok: false, why: 'github-proof-shape' };
  const template = { v: 1 as const, key: publicKey, payload, sig: 'A'.repeat(86) };
  if (!parseGitHubStatusProof(template)) return { ok: false, why: 'github-proof-size' };
  const key = await importPublicKey(publicKey);
  if (!key || (await exportPublicKey(key)) !== publicKey) return { ok: false, why: 'github-proof-key' };
  let sig: string;
  try {
    sig = await signText(privateKey, gitHubStatusProofString(template));
  } catch {
    return { ok: false, why: 'github-proof-signature' };
  }
  const proof = { ...template, sig };
  if (!(await verifyText(key, sig, gitHubStatusProofString(proof))))
    return { ok: false, why: 'github-proof-key-mismatch' };
  return { ok: true, proof, hash: (await gitHubStatusProofHash(proof))! };
}

/** Explicit device-local/service-owned trust; never populated from the proof or vault/Sync files. */
export interface GitHubProofTrust {
  origin: string;
  space: string;
  /** Current PairState.serviceKey, canonical SPKI base64url. Null means unpaired: even archive keys are unusable. */
  serviceKey: string | null;
  historical?: {
    origin: string;
    space: string;
    /** keyFingerprint of the current serviceKey that authenticated this archive. */
    pin: string;
    keys: readonly string[];
  };
}

/** Pin explicit trust across awaits; an archive object cannot acquire an extra key during verification. */
function trustSnapshot(trust: GitHubProofTrust): GitHubProofTrust {
  return {
    origin: trust.origin,
    space: trust.space,
    serviceKey: trust.serviceKey,
    ...(trust.historical
      ? {
          historical: {
            origin: trust.historical.origin,
            space: trust.historical.space,
            pin: trust.historical.pin,
            keys: trust.historical.keys.slice(0, GITHUB_PROOF_KEYS_MAX + 1),
          },
        }
      : {}),
  };
}

async function trustedProof(
  value: unknown,
  scope: StatusScope & { space: string },
  trust: GitHubProofTrust,
  historical: boolean,
): Promise<GitHubProofCheck> {
  trust = trustSnapshot(trust);
  const proof = parseGitHubStatusProof(value);
  if (!proof) return { ok: false, why: 'github-proof-shape-or-version' };
  const payload = proof.payload;
  if (
    trust.space !== scope.space ||
    payload.space !== scope.space ||
    payload.base !== scope.base ||
    payload.row !== scope.row ||
    payload.field !== scope.field
  )
    return { ok: false, why: 'github-proof-scope' };
  if (!trust.serviceKey || !publicText(trust.serviceKey)) return { ok: false, why: 'github-proof-unpaired' };
  let trusted = proof.key === trust.serviceKey;
  if (!trusted && historical && trust.historical) {
    const archive = trust.historical;
    trusted =
      archive.origin === trust.origin &&
      archive.space === trust.space &&
      archive.keys.length <= GITHUB_PROOF_KEYS_MAX &&
      archive.pin === (await keyFingerprint(trust.serviceKey)) &&
      archive.keys.includes(proof.key);
  }
  if (!trusted) return { ok: false, why: 'github-proof-key-unavailable' };
  const key = await importPublicKey(proof.key);
  if (!key || (await exportPublicKey(key)) !== proof.key) return { ok: false, why: 'github-proof-key' };
  if (!(await verifyText(key, proof.sig, gitHubStatusProofString(proof))))
    return { ok: false, why: 'github-proof-signature' };
  return { ok: true, proof, hash: (await gitHubStatusProofHash(proof))! };
}

export interface GitHubLiveContext {
  /** Current epoch read independently from trusted paired/service state, never copied from the operation. */
  epoch: string;
}
/** Current epoch/key and the exact single status-set payload. Historical trust never authorizes live use. */
export async function verifyLiveGitHubStatusProof(
  value: unknown,
  expected: GitHubStatusPayload,
  trust: GitHubProofTrust,
  current: GitHubLiveContext,
): Promise<GitHubProofCheck> {
  const epoch = current?.epoch;
  if (!statusId(epoch)) return { ok: false, why: 'github-proof-current-epoch' };
  const wanted = parseGitHubStatusPayload(expected);
  if (!wanted) return { ok: false, why: 'github-proof-expected' };
  if (wanted.epoch !== epoch) return { ok: false, why: 'github-proof-epoch' };
  const result = await trustedProof(value, wanted, trust, false);
  if (!result.ok) return result;
  if (result.proof.payload.epoch !== epoch) return { ok: false, why: 'github-proof-epoch' };
  return stableJson(result.proof.payload) === stableJson(wanted)
    ? result
    : { ok: false, why: 'github-proof-operation-mismatch' };
}

export type HistoricalGitHubClass =
  | { kind: 'own'; proof: GitHubStatusProof; hash: string }
  | { kind: 'external' }
  | { kind: 'unknown'; why: string };

/**
 * Only an already-recorded v2 svc row.set can be own. Manual/repair/lifecycle/import/legacy svc writes are
 * external even with a convincing source label or nested proof. Unknown proof/key/signature stays pending.
 */
export async function classifyHistoricalGitHubStatusLine(
  value: unknown,
  scope: StatusScope & { space: string },
  trust: GitHubProofTrust,
): Promise<HistoricalGitHubClass> {
  if (!statusObject(value)) return { kind: 'unknown', why: 'github-line-shape' };
  if (value.v !== 1 && value.v !== 2) return { kind: 'unknown', why: 'github-line-version' };
  if (value.op !== 'row.set' || value.via !== 'svc' || value.v === 1) return { kind: 'external' };
  const text = exactCanonicalJson(value, LINE_MAX);
  // Snapshot before WebCrypto awaits; caller mutation cannot change the attribution being checked.
  const line = text === null ? null : (JSON.parse(text) as Record<string, unknown>);
  if (
    line === null ||
    line.row !== scope.row ||
    line.f !== scope.field ||
    !statusId(line.oid) ||
    !isLogTime(line.at) ||
    !isDeviceId(line.dev) ||
    !literal(line.was) ||
    !literal(line.now)
  )
    return { kind: 'unknown', why: 'github-line-shape' };
  const result = await trustedProof(line.githubProof, scope, trust, true);
  if (!result.ok) return { kind: 'unknown', why: result.why };
  const p = result.proof.payload;
  if (
    p.oid !== line.oid ||
    stableJson(p.was) !== stableJson(line.was) ||
    stableJson(p.now) !== stableJson(line.now) ||
    (Object.hasOwn(line, 'source') && stableJson(line.source) !== stableJson(p.source))
  )
    return { kind: 'unknown', why: 'github-proof-line-mismatch' };
  return { kind: 'own', proof: result.proof, hash: result.hash };
}

/** Adapter for the common status-anchor classifier port. It performs crypto, never trusts a source label. */
export const gitHubStatusEventClassifier =
  (scope: StatusScope & { space: string }, trust: GitHubProofTrust) =>
  (line: Readonly<Record<string, unknown>>): Promise<StatusEventClass> =>
    classifyHistoricalGitHubStatusLine(line, scope, trust);

export interface GitHubObservationBaseline {
  /** Opaque durable history/observation frontier, supplied by the owning adapter. */
  frontier: string;
  generation: number;
  value: LogValue;
  lastReceipt: GitHubStatusReceipt | null;
}
export interface GitHubObservationChain {
  /** Adapter attests that every supplied line is strictly after this durable baseline frontier. */
  afterFrontier: string;
  generation: number;
  replayed: boolean;
  lines: readonly unknown[];
}
export type GitHubObservationClass =
  | { kind: 'own'; receipt: GitHubStatusReceipt; hashes: string[] }
  | { kind: 'external' | 'unchanged' }
  | { kind: 'unknown'; why: string };

/**
 * Pure attribution of one frozen FIFO observation. No durable baseline means bootstrap is still required;
 * matching values alone prove nothing. The adapter supplies a pinned frontier/generation and ordered history
 * strictly after it, and rejects any already-consumed/older receipt. This function checks that evidence,
 * signatures, exact transitions and the terminal receipt. It neither ACKs nor grants a current write.
 */
export async function classifyGitHubStatusObservation(input: {
  scope: StatusScope & { space: string };
  trust: GitHubProofTrust;
  baseline: GitHubObservationBaseline | null;
  observation: { was: LogValue; now: LogValue; receipt: unknown; generation: number };
  chain: GitHubObservationChain | null;
}): Promise<GitHubObservationClass> {
  const baseline = input.baseline;
  const o = input.observation;
  if (
    !baseline ||
    typeof baseline.frontier !== 'string' ||
    !baseline.frontier ||
    baseline.frontier.length > 1024 ||
    !literal(baseline.value) ||
    exactCanonicalJson(baseline.value, LINE_MAX) === null ||
    !Number.isSafeInteger(baseline.generation) ||
    baseline.generation < 0
  )
    return { kind: 'unknown', why: 'github-observation-baseline' };
  if (
    o.generation !== baseline.generation ||
    !literal(o.was) ||
    !literal(o.now) ||
    stableJson(o.was) !== stableJson(baseline.value)
  )
    return { kind: 'unknown', why: 'github-observation-generation-or-baseline' };
  const expectedNow = exactCanonicalJson(o.now, LINE_MAX);
  if (expectedNow === null) return { kind: 'unknown', why: 'github-observation-value' };
  const baselineText = stableJson(baseline.value);
  const same = stableJson(o.was) === expectedNow;
  if (o.receipt === null || o.receipt === undefined) return { kind: same ? 'unchanged' : 'external' };
  const receipt = parseGitHubStatusReceipt(o.receipt);
  if (!receipt || receipt.field !== input.scope.field)
    return { kind: 'unknown', why: 'github-observation-receipt' };
  const previousReceipt =
    baseline.lastReceipt === null ? null : parseGitHubStatusReceipt(baseline.lastReceipt);
  if (baseline.lastReceipt !== null && !previousReceipt)
    return { kind: 'unknown', why: 'github-observation-baseline-receipt' };
  if (previousReceipt && stableJson(previousReceipt) === stableJson(receipt))
    return { kind: same ? 'unchanged' : 'external' };
  const chain = input.chain;
  if (
    !chain ||
    chain.afterFrontier !== baseline.frontier ||
    chain.generation !== baseline.generation ||
    chain.replayed !== false ||
    !Array.isArray(chain.lines) ||
    !chain.lines.length ||
    chain.lines.length > GITHUB_OBSERVATION_CHAIN_MAX
  )
    return { kind: 'unknown', why: 'github-observation-chain-frontier' };
  // Pin the complete supplied chain before awaits. Exact duplicate log deliveries do not add a transition.
  let total = 0;
  const serialized = new Set<string>();
  for (const line of chain.lines) {
    const text = exactCanonicalJson(line, LINE_MAX);
    if (text === null) return { kind: 'unknown', why: 'github-observation-chain-value' };
    total += new TextEncoder().encode(text).length;
    if (total > GITHUB_OBSERVATION_BYTES_MAX)
      return { kind: 'unknown', why: 'github-observation-chain-size' };
    serialized.add(text);
  }
  const lines = [...serialized].map((text) => JSON.parse(text) as unknown);
  const scope = { ...input.scope };
  const trust = trustSnapshot(input.trust);
  let value: LogValue = JSON.parse(baselineText) as LogValue;
  const hashes: string[] = [];
  const oids = new Set<string>();
  let terminal: GitHubStatusProof | undefined;
  for (const line of lines) {
    const classified = await classifyHistoricalGitHubStatusLine(line, scope, trust);
    if (classified.kind === 'unknown') return classified;
    if (classified.kind !== 'own') return { kind: 'unknown', why: 'github-observation-external-chain' };
    const proof = classified.proof;
    if (oids.has(proof.payload.oid)) return { kind: 'unknown', why: 'github-observation-repeated-oid' };
    if (stableJson(value) !== stableJson(proof.payload.was))
      return { kind: 'unknown', why: 'github-observation-chain-gap' };
    oids.add(proof.payload.oid);
    hashes.push(classified.hash);
    value = proof.payload.now;
    terminal = proof;
  }
  if (
    !terminal ||
    terminal.payload.oid !== receipt.oid ||
    hashes.at(-1) !== receipt.proofSha256 ||
    stableJson(value) !== expectedNow
  )
    return { kind: 'unknown', why: 'github-observation-terminal' };
  return { kind: 'own', receipt, hashes };
}
