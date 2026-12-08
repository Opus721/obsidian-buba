//                                                                                                                     
// log and the people. Two give it: the bases' store on the computer (the commands, `kind: 'vault'`) and the service's
// state made of what devices sent (`kind: 'service'`). The operations read nothing else, so one code answers both. A
//                                                                                                             
// service: the operations keep that rule themselves too (`seenBases`). No `obsidian` import.
import type { MilestoneRowEvidence } from '../../link/milestone-wire.ts';
import type { BaseInfo } from '../base.ts';
import type { FieldSchema } from '../fields.ts';
import { textHash } from '../ids.ts';
import type { OrderedLine } from '../log/fold.ts';
import type { Person } from '../people.ts';
import type { Frontmatter } from '../row.ts';
import type { FileComment } from '../../storage/types.ts';

/** A row of a base: its id (the note's name, the same on every device) and its title. */
export interface WorldRow {
  id: string;
  title: string;
}

/* 
                                                                                                                      
                                                                                                                    
 */
export type WorldTarget = { baseId: string; rowId: string } | { note: string; path?: string };

/* 
                                                                                                                      
                                                                                                                      
                                                               
 */
export interface WorldText {
  body: string | null;
  hash: string;
  length: number;
}

/** The text of a page as a world gives it: the one fingerprint of the commands, the service and the log. */
export function worldText(body: string): WorldText {
  return { body, hash: textHash(body), length: body.length };
}

export interface OpsWorld {
  /** The computer's vault (the commands) or the service's state. */
  readonly kind: 'vault' | 'service';
  /** The build that answers: the commit of the plugin, or of the service. */
  readonly build: string;
  /** The time now, ms: «due today», «overdue». */
  now(): number;
  /** The bases there are. The service has only the bases open to agents. */
  bases(): readonly BaseInfo[];
  /** The fields of a base, as its schema files hold them. */
  fields(baseId: string): readonly FieldSchema[];
  rows(baseId: string): readonly WorldRow[];
  /** Optional indexed equivalent of rows(baseId)'s first matching live row; null is authoritative, not a fallback. */
  rowById?(baseId: string, rowId: string): WorldRow | null;
  /** The values of a row by property key, as its note holds them; `{}` — no such row. */
  frontmatter(baseId: string, rowId: string): Frontmatter;
  /** Actual scoped tagged-row proof only. Missing/null is unknown, not an empty catalogue. */
  milestoneEvidence?(baseId: string, rowId: string): MilestoneRowEvidence | null;
  /** Original authorized schema JSON, never reconstructed from permissively parsed UI fields. */
  milestoneSchema?(
    baseId: string,
  ):
    | { base: Record<string, unknown>; fields: Record<string, unknown>[] }
    | null
    | Promise<{ base: Record<string, unknown>; fields: Record<string, unknown>[] } | null>;
  /** Fresh native/control format guard; absent is unknown for semantically dependent writes. */
  rowFormatHeld?(baseId: string, rowId: string): boolean | null;
  /** Native request preparation before a synchronous semantic lookup. Missing preparation stays unknown. */
  prepareMilestoneRow?(baseId: string, rowId: string): Promise<void>;
  /** Where a link in a value of the row `from` leads; `null` — nowhere known. */
  resolve(link: string, from: { baseId: string; rowId: string }): WorldTarget | null;
  /** The page text of a row. */
  text(baseId: string, rowId: string): Promise<WorldText>;
  /** The row's discussion as its journal folds it: edits in place of what they edit, deleted ones gone. */
  comments(baseId: string, rowId: string): readonly FileComment[];
  /** Every line of the base's log in the log's order (`foldLines`); none — the base keeps no history. */
  lines(baseId: string): Promise<readonly OrderedLine[]>;
  /* 
                                                                                                                       
                                                                                                                       
                             
   */
  rowLines?(baseId: string, rowId: string): readonly OrderedLine[];
  numberLines?(baseId: string): readonly OrderedLine[];
  /** The vault's people: persons and agents, «Me» marked. */
  people(): readonly Person[];
}

/** Whether a base is open to agents: `agents: true` in its `base.json`, kept by an older build as a key it does not know. */
export function agentsOpen(info: BaseInfo): boolean {
  return (info as { agents?: unknown }).agents === true || info.extra?.agents === true;
}

/* 
                                                                                                                    
                                                               
 */
export function seenBases(world: OpsWorld): BaseInfo[] {
  const all = world.bases();
  return world.kind === 'service' ? all.filter(agentsOpen) : [...all];
}
