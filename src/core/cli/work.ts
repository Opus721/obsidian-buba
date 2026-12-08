// Flag parsing of `buba:work`, the agent work log of a file (src/core/storage/work.ts): add a note with
// `text` (and `by`), or delete one by id; and of a `work` inbox request. Failures throw `CliError` before any
// write. No `obsidian` import.
import { readWorkInput, type WorkInput } from '../storage/work.ts';
import { CliError } from './answer.ts';
import { checkPath, type Params } from './input.ts';

export type WorkQuery = { path: string; note: WorkInput } | { path: string; delete: string };

/** A note checked by storage rules; a refusal names the field, like a refused passport. */
export function workNote(raw: unknown): WorkInput {
  const reading = readWorkInput(raw);
  if (!reading.ok) {
    const { field, reason } = reading;
    throw new CliError('bad-work', `${field} ${reason}`, { field, reason });
  }
  return reading.note;
}

/** Exactly one of `text` and `delete`; `by` goes only with `text`. Any other mix gives `bad-query`. */
export function parseWork(params: Params): WorkQuery {
  const path = checkPath(params.path);
  const { text, by, delete: id } = params;
  if ((text === undefined) === (id === undefined))
    throw new CliError('bad-query', 'exactly one of the flags is needed: text=<text> or delete=<id>');
  if (id !== undefined) {
    if (by !== undefined) throw new CliError('bad-query', 'by goes with text only');
    return { path, delete: id };
  }
  return { path, note: workNote(by === undefined ? { text } : { text, by }) };
}

/** A `work` inbox request: `{kind: "work", path, text, by?}`. */
export function workRequest(request: Record<string, unknown>): { path: string; note: WorkInput } {
  if (typeof request.path !== 'string') throw new CliError('bad-path', 'request has no path');
  return { path: checkPath(request.path), note: workNote({ text: request.text, by: request.by }) };
}
