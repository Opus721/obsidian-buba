//                                                                                                                  
//                                                                                                                  
//                                                                                                                 
//                                                                                                                
//                                                                                                                 
//                                                                                                            
//
//                                                                                                                  
//                              
import { isLogValue, logValue, type LogValue } from '../log/line.ts';
import type { CommentKind } from '../../storage/types.ts';
import type { TextHow } from './text.ts';
import type { OpName, OpsVia } from './types.ts';
import type { ImageLinkStep } from '../../link/media-wire.ts';

/** The version of a plan's shape: a device meets a newer one and applies nothing of it. */
export const PLAN_VERSION = 1;
/** Separate internal operation envelope; ordinary public plans and their step vocabulary stay v1. */
export const OP_V2_VERSION = 2;
export type PlanStepV2 = SetStep | ListStep | CommentStep | ImageLinkStep;

/* 
                                                                                                                       
                                                                                                                       
 */
export const OP_BYTES_MAX = 224 * 1024;

/** The head the service adds to a plan's steps on the wire (its time, the agent's id…), counted generously. */
const OP_HEAD_BYTES = 1024;

/** The bytes an operation of this plan takes on the wire, its head counted as `OP_HEAD_BYTES`. */
export function planBytes(plan: Pick<OpsPlan, 'do' | 'repeat' | 'oid' | 'base' | 'row' | 'role'>): number {
  const text = JSON.stringify({
    do: plan.do,
    repeat: plan.repeat,
    oid: plan.oid,
    base: plan.base,
    row: plan.row,
  });
  return (
    new TextEncoder().encode(text).length + new TextEncoder().encode(plan.role ?? '').length + OP_HEAD_BYTES
  );
}

/* 
                                                                                                                       
                                                                                                     
 */
export function planValue(v: unknown): LogValue {
  if (v !== null && typeof v === 'object' && !Array.isArray(v) && isLogValue(v)) return v;
  return logValue(v);
}

/*                                                                                        */
export const STEP_KINDS = ['new', 'set', 'add', 'drop', 'text', 'comment', 'comment-edit'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/* 
                                                                                                               
                                                                                                                  
                                                                                                                   
                                                                                                                 
 */
export interface NewStep {
  k: 'new';
  title: string;
  values: Record<string, unknown>;
  defaults: Record<string, unknown>;
  text: string | null;
  template?: string | null;
  n?: number;
}

/** A field set: `f` — its id (`@title` for the title), `was` — the value the call saw, `now` — the new value. */
export interface SetStep {
  k: 'set';
  f: string;
  was: LogValue;
  now: unknown;
}

/**
 * Items added to or taken from a list field: links of a relation (`[[id|Title]]`, matched by the row they lead
 * to), links of «PR», options of a multi-select. Applied on the list as it is then, whoever changed it.
 */
export interface ListStep {
  k: 'add' | 'drop';
  f: string;
  items: string[];
}

/** A change of the page text (`editText`): the way, the text, the piece replaced, the fingerprint it was planned on. */
export interface TextStep {
  k: 'text';
  how: TextHow;
  text: string;
  piece?: string;
  was: string;
}

/**
 * A comment of the row's discussion by the agent: its text, its kind, the thread it answers (the thread's first
 * comment). Its repeat key is the plan's `oid`, written as the comment's `idem` (1.5.0 reads it).
 */
export interface CommentStep {
  k: 'comment';
  text: string;
  kind?: CommentKind;
  thread?: string;
}

/** An edit of the agent's own comment: `id` — the version it replaces, `first` — the comment's lasting id. */
export interface CommentEditStep {
  k: 'comment-edit';
  id: string;
  first: string;
  text: string;
}

export type PlanStep = NewStep | SetStep | ListStep | TextStep | CommentStep | CommentEditStep;

/**
 * A repeating task put into «Done» (`repeatOnDone`, stage 6): its status goes back and its due date on — two `set`
 * steps of the plan — and a note of Buba's own goes to its comments, as every place that marks it done leaves one.
 */
export interface PlanRepeat {
  /** The day it was done and the next due date, `YYYY-MM-DD`. */
  done: string;
  next: string;
  /** Native-only preimage of a bound end property, which need not have a schema field of its own. */
  range?: { field: string; endKey: string; wasStart: unknown; wasEnd: unknown; nextEnd: string | null };
}

/**
 * What one operation changes, in one row of one base. `oid` — the operation's key (`idem`), the log lines it makes
 * carry it; `role` — who, `null` for «Agent»; `via` — the command or the service. `row` — the row the steps change:
 * for a new row its id, made here; for «blocked by» the row that blocks, whose «Blocks» field holds the link.
 */
export interface OpsPlan {
  v: typeof PLAN_VERSION;
  oid: string;
  op: OpName;
  role: string | null;
  via: OpsVia;
  base: string;
  row: string;
  do: PlanStep[];
  repeat?: PlanRepeat;
}
