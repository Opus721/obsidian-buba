// Internal native backup seam. It is bound to one live Milestones instance, never a public agent action.
import type { MilestoneRef } from '../../core/bases/milestone.ts';
export interface MilestoneRestoreControl {
  /** Complete native preimage, including current receipt; historical provenance is never an input. */
  expected: Readonly<Record<string, unknown>>;
  /** The backup owner's independently checked lifetime/schema/file witness. No permissive default. */
  current: () => boolean;
  /** Notification of this writer's exact committed native postimage, before later durability awaits.
   * Not authorization. A later refusal never makes foreign bytes part of this owned result. */
  observed?: (result: MilestoneRestoreResult) => void;
}
export interface MilestoneRestoreResult {
  changed: boolean;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}
/** Native mutation succeeded, but later bookkeeping/durability failed. This is owned evidence, not success ACK. */
export class MilestoneRestoreAppliedError extends Error {
  readonly applied: MilestoneRestoreResult;
  constructor(applied: MilestoneRestoreResult, cause: unknown) {
    super('Milestone Restore applied; subsequent completion failed', { cause });
    this.name = 'MilestoneRestoreAppliedError';
    this.applied = structuredClone(applied);
  }
}
export interface MilestoneRestoreWriter {
  restorePair(
    ref: MilestoneRef,
    input: MilestoneRestoreControl & {
      target: { project: MilestoneRef | null; stage: MilestoneRef | null };
    },
  ): Promise<MilestoneRestoreResult>;
  restoreArchive(
    ref: MilestoneRef,
    input: MilestoneRestoreControl & {
      archived: boolean;
    },
  ): Promise<MilestoneRestoreResult>;
}
