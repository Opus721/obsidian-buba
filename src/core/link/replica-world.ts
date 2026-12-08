//                                                                                                                    
// `row` that answer the commands on the computer answer the agents from what devices sent, with the pending
// operations laid over it; `changes` and `acceptances` read the service's feed. A base whose schema says it is not
// open to agents is not seen (`seenBases`); a link leads only to a row the service has. No `obsidian`, no `node:*`;
// the clock is the caller's, given in.
import type { BaseInfo } from '../bases/base.ts';
import type { FieldSchema } from '../bases/fields.ts';
import type { OrderedLine } from '../bases/log/fold.ts';
import { parseLink } from '../bases/links.ts';
import type { Person } from '../bases/people.ts';
import type { Frontmatter } from '../bases/row.ts';
import { callRead } from '../bases/ops/read.ts';
import type { OpName, OpsAnswer, OpsCaller, OpsInput } from '../bases/ops/types.ts';
import {
  agentsOpen,
  type OpsWorld,
  type WorldRow,
  type WorldTarget,
  type WorldText,
} from '../bases/ops/world.ts';
import type { FileComment } from '../storage/types.ts';
import { acceptances, changes, type Feed, type FeedSource } from './feed.ts';
import type { Replica, ReplicaOp } from './replica.ts';

export class ReplicaWorld implements OpsWorld, FeedSource {
  readonly kind = 'service' as const;
  readonly build: string;
  readonly replica: Replica;
  readonly #clock: () => number;

  /** `clock` — the service's time, for «due today»; the state itself has none. */
  constructor(replica: Replica, build: string, clock: () => number) {
    this.replica = replica;
    this.build = build;
    this.#clock = clock;
  }

  get feed(): Feed {
    return this.replica.feed;
  }

  op(oid: string): ReplicaOp | undefined {
    return this.replica.op(oid);
  }

  now(): number {
    return this.#clock();
  }

  bases(): readonly BaseInfo[] {
    return this.replica.bases();
  }

  fields(baseId: string): readonly FieldSchema[] {
    return this.replica.fields(baseId);
  }

  rows(baseId: string): readonly WorldRow[] {
    const base = this.replica.baseInfo(baseId);
    if (!base || !agentsOpen(base)) return [];
    return this.replica.rowIds(baseId).map((id) => ({ id, title: this.replica.row(baseId, id)!.title }));
  }

  rowById(baseId: string, rowId: string): WorldRow | null {
    const base = this.replica.baseInfo(baseId);
    if (!base || !agentsOpen(base)) return null;
    const row = this.replica.row(baseId, rowId);
    return row && !row.deleted ? { id: row.id, title: row.title } : null;
  }

  frontmatter(baseId: string, rowId: string): Frontmatter {
    const row = this.replica.row(baseId, rowId);
    return row && !row.deleted ? row.fm : {};
  }

  milestoneSchema(baseId: string) {
    return this.replica.originalWireSchema(baseId);
  }
  milestoneEvidence(baseId: string, rowId: string) {
    return this.replica.milestoneEvidence(baseId, rowId);
  }
  rowFormatHeld(baseId: string, rowId: string): boolean | null {
    return this.replica.rowFormatEvidence(baseId, rowId)?.formatHeld ?? null;
  }
  /** A link leads to a row the service has, by the id in it; nothing else is known to the service. */
  resolve(link: string): WorldTarget | null {
    const path = parseLink(link)?.path ?? link.trim();
    const baseId = this.replica.rowBase(path);
    return baseId ? { baseId, rowId: path } : null;
  }

  async text(baseId: string, rowId: string): Promise<WorldText> {
    const row = this.replica.row(baseId, rowId);
    return row ? row.text : { body: '', hash: '', length: 0 };
  }

  comments(baseId: string, rowId: string): readonly FileComment[] {
    return this.replica.row(baseId, rowId)?.comments ?? [];
  }

  async lines(baseId: string): Promise<readonly OrderedLine[]> {
    return this.replica.lines(baseId);
  }

  /** The lines of one row, kept apart by the state: a call reads its row's history without a walk of the log. */
  rowLines(baseId: string, rowId: string): readonly OrderedLine[] {
    return this.replica.rowLines(baseId, rowId);
  }

  /** The lines about numbers, kept apart by the state: a number is found without a fold of the whole log. */
  numberLines(baseId: string): readonly OrderedLine[] {
    return this.replica.numberLines(baseId);
  }

  people(): readonly Person[] {
    return this.replica.people();
  }
}

/** A reading operation on the service's state: `changes` and `acceptances` from its feed, the rest as everywhere. */
export async function callServiceRead(
  name: OpName,
  world: ReplicaWorld,
  caller: OpsCaller,
  input: OpsInput,
): Promise<OpsAnswer> {
  if (name === 'changes') return changes(world, world, caller, input);
  if (name === 'acceptances') return acceptances(world, world, caller, input);
  return callRead(name, world, caller, input);
}
