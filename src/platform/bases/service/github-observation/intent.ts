// Private device evidence. Parsing grants no permission; every use still needs current independent authority.
import { exactCanonicalJson, stableJson } from '../../../../core/link/canonical.ts';
import { buildGitHubStatusLine, gitHubStatusProofHash } from '../../../../core/link/github-proof.ts';
import { operationHash, readOpContext, opContextPairs } from '../../../../core/link/op-context.ts';
import { readOpV2 } from '../../../../core/link/op-v2.ts';
import { readStep } from '../../../../core/link/wire.ts';
import { sha256Hex } from '../../../../core/link/sign.ts';
import { isDeviceId } from '../../../../core/storage/types.ts';
import { logLineText } from '../../../../core/bases/log/line.ts';
import type { GitHubStatusIntent } from './types.ts';

export const INTENT_MAX_BYTES = 256 * 1024;
const DOMAIN = 'buba.github.status-native-intent.v1\n';
export async function statusIntentHash(
  value: Omit<GitHubStatusIntent, 'intentSha256'>,
): Promise<string | null> {
  const text = exactCanonicalJson(value, INTENT_MAX_BYTES);
  return text === null ? null : sha256Hex(DOMAIN + text);
}
export async function readStatusIntent(raw: unknown): Promise<GitHubStatusIntent | null> {
  const text = exactCanonicalJson(raw, INTENT_MAX_BYTES);
  if (text === null) return null;
  const value = JSON.parse(text) as GitHubStatusIntent;
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).sort().join(',') !==
      'baseline,before,device,epoch,history,intentSha256,issued,line,lineText,nonce,op,operationHash,pin,proofSha256,recipient,scope,v' ||
    value.v !== 1 ||
    !isDeviceId(value.device) ||
    !/^[a-f0-9]{64}$/.test(value.intentSha256) ||
    !/^[a-f0-9]{64}$/.test(value.operationHash) ||
    !/^[a-f0-9]{64}$/.test(value.proofSha256) ||
    !/^[a-f0-9]{32}$/.test(value.nonce) ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.pin) ||
    !value.baseline ||
    !value.before ||
    !Array.isArray(value.history) ||
    value.history.length > 256
  )
    return null;
  const op = readOpV2(value.op, readStep),
    issued = readOpContext(value.issued);
  if (
    !op ||
    op === 'unknown' ||
    op.source.kind !== 'github' ||
    !('githubProof' in op) ||
    !op.githubProof ||
    !issued ||
    issued.binding.kind !== 'github' ||
    !opContextPairs(issued, op) ||
    issued.operationHash !== value.operationHash ||
    issued.space !== value.scope?.space ||
    issued.epoch !== value.epoch ||
    issued.recipient !== value.recipient ||
    op.base !== value.scope?.base ||
    op.row !== value.scope?.row ||
    op.do.length !== 1 ||
    op.do[0]?.k !== 'set' ||
    op.do[0].f !== value.scope.field ||
    value.line?.dev !== value.device ||
    value.line?.oid !== op.oid ||
    (await operationHash(op)) !== value.operationHash ||
    (await gitHubStatusProofHash(op.githubProof)) !== value.proofSha256
  )
    return null;
  const line = buildGitHubStatusLine(op.githubProof, {
    at: value.line.at,
    dev: value.device,
    ...(op.by ? { by: op.by } : {}),
  });
  const { intentSha256, ...payload } = value;
  if (
    !line.ok ||
    stableJson(line.line) !== stableJson(value.line) ||
    value.lineText !== logLineText(line.line) ||
    (await statusIntentHash(payload)) !== intentSha256
  )
    return null;
  return value;
}
