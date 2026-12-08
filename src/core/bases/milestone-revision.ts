// Deterministic initial state tags and distinct owned-event tags. No clock, label or workspace-name guesses.
import { sha256Hex } from '../link/sign.ts';
import { isWireId } from '../link/wire-id.ts';
import type { MilestoneRef } from './milestone-schema.ts';
const isArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);
export interface MilestoneRevisionInput {
  catalogBase: string;
  rowId: string;
  owner: MilestoneRef;
  archived: boolean;
}
function checked(input: MilestoneRevisionInput): void {
  if (
    !isWireId(input.catalogBase) ||
    !isWireId(input.rowId) ||
    !isWireId(input.owner.baseId) ||
    !isWireId(input.owner.rowId) ||
    typeof input.archived !== 'boolean'
  )
    throw new Error('Invalid milestone revision scope');
}
/** Fresh create/import only. Preserve an existing verified revision on no-op/repeat. This hash grants no access. */
export async function initialMilestoneRevision(input: MilestoneRevisionInput): Promise<string> {
  checked(input);
  return sha256Hex(
    JSON.stringify({
      v: 1,
      kind: 'milestone-initial',
      catalogBase: input.catalogBase,
      rowId: input.rowId,
      owner: { baseId: input.owner.baseId, rowId: input.owner.rowId },
      archived: input.archived,
    }),
  );
}
/** The private native writer supplies a stable operation intent/nonce, and direct known causal parents only. */
export async function milestoneEventRevision(
  input: MilestoneRevisionInput & { parents: readonly string[]; intent: string },
): Promise<string> {
  checked(input);
  if (
    !isWireId(input.intent) ||
    !isArray(input.parents) ||
    input.parents.length > 32 ||
    new Set(input.parents).size !== input.parents.length ||
    input.parents.some((parent) => typeof parent !== 'string' || !/^[a-f0-9]{64}$/.test(parent))
  )
    throw new Error('Invalid milestone event identity');
  return sha256Hex(
    JSON.stringify({
      v: 1,
      kind: 'milestone-event',
      catalogBase: input.catalogBase,
      rowId: input.rowId,
      owner: { baseId: input.owner.baseId, rowId: input.owner.rowId },
      archived: input.archived,
      parents: [...input.parents].sort(),
      intent: input.intent,
    }),
  );
}
