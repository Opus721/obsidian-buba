// Flag parsing for the agent write commands `buba:tag`, `buba:rate`, `buba:comment`, `buba:mark` with the rules of
// `./input.ts`: failures throw `CliError` with a code before any write. No `obsidian` import.
import { COMMENT_MAX } from '../comments/comments.ts';
import { isMark, MARKS, type Mark, type Rating } from '../storage/types.ts';
import { CliError } from './answer.ts';
import { checkPath, checkPaths, checkRating, checkTag, checkText, type Params } from './input.ts';

/** `buba:tag`: paths, the tag after `normalizeTag`, and whether to remove or add it. */
export interface TagQuery {
  paths: string[];
  tag: string;
  remove: boolean;
}

/** `buba:rate`: paths and a rating 0…5 (0 means no rating). */
export interface RateQuery {
  paths: string[];
  rating: Rating;
}

/** `buba:comment`: add text — a new thread, or an answer in `thread` — or delete a comment by id. */
export type CommentQuery = { path: string; text: string; thread?: string } | { path: string; delete: string };

/*                                                                              */
export interface MarkQuery {
  paths: string[];
  mark: Mark | null;
}

/** `remove` is a bare flag that Obsidian passes as the string `"true"`; any other value gives `bad-query`. */
export function parseTag(params: Params): TagQuery {
  const paths = checkPaths(params);
  const tag = checkTag(params.tag);
  const { remove } = params;
  if (remove !== undefined && remove !== 'true') throw new CliError('bad-query', `remove=${remove}`);
  return { paths, tag, remove: remove === 'true' };
}

export function parseRate(params: Params): RateQuery {
  return { paths: checkPaths(params), rating: checkRating(params.rating) };
}

/* 
                                                                                                                    
                                                                                                     
 */
export function parseComment(params: Params): CommentQuery {
  const path = checkPath(params.path);
  const { text, delete: id, thread } = params;
  if ((text === undefined) === (id === undefined))
    throw new CliError('bad-query', 'exactly one of the flags is needed: text=<text> or delete=<id>');
  if (id !== undefined) {
    if (thread !== undefined) throw new CliError('bad-query', 'thread=<id> goes only with text=<text>');
    return { path, delete: id };
  }
  const body = checkText(text);
  if (body.length > COMMENT_MAX)
    throw new CliError('too-long', `${body.length} characters, at most ${COMMENT_MAX}`);
  return thread === undefined ? { path, text: body } : { path, text: body, thread };
}

/** `mark=<colour>` of `MARKS`, or `none` to take it off; anything else gives `bad-mark`. */
export function checkMark(raw: string | undefined): Mark | null {
  const mark = (raw ?? '').trim().toLowerCase();
  if (mark === 'none') return null;
  if (!isMark(mark)) throw new CliError('bad-mark', raw ?? '');
  return mark;
}

export function parseMark(params: Params): MarkQuery {
  return { paths: checkPaths(params), mark: checkMark(params.mark) };
}

/** The colours `mark=` takes, for the flag's description. */
export const MARK_VALUES = [...MARKS, 'none'].join(' | ');
