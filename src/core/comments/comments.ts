// Pure part of Buba comments (the file panel's "Comments" section and the comments of a base row): row order,
// labels and input checks, with no `obsidian` import so `node --test` tests it as is. Comment text is external input: it is passed on as is, unparsed,
// and the section shows it only as text.
import { t } from '../i18n/dict/inspector.ts';
import { splitNote } from '../bases/page-text.ts';
import { EDIT_DEPTH } from '../storage/record-index.ts';
import type { FileComment } from '../storage/types.ts';
import { historicalComment } from '../storage/comment-source.ts';
import { DEFAULT_DATE_LOOK, formatDateTime, formatRelative, type DateLook } from '../inspector/date.ts';

export interface CommentRow {
  id: string;
  text: string;
  /**
   * When it was added, short and without "ago": "now", "5 min", "3 h", "2 d", "Oct 6". The device is not
   * shown, though the data keeps it.
   */
  meta: string;
  /** Full date and time per the "Date format" and "Time format" settings; the row tooltip. */
  full: string;
  /** Marked as done. */
  done: boolean;
  /* 
                                                                                                                 
                                      
   */
  author: string | null;
  /** The text was edited after it was written: the date stays the first one, «(edited)» follows it, as in Notion. */
  edited: boolean;
  /** Full date and time of the last edit, the tooltip of «(edited)»; `null` — never edited or no edit time known. */
  editedAt: string | null;
  /** Imported history explicitly says that earlier revisions are unavailable. */
  revisionNote?: string;
}

/** Compares by code units: no locale, so the order is the same on every device. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Historical people never become «Me» or a current role by matching a local display name. */
export function commentAuthor(
  comment: Pick<FileComment, 'source' | 'provenanceUnknown' | 'by' | 'role'>,
): string | null {
  if (comment.source !== undefined) {
    const source = comment.source;
    const author = source?.author?.name ?? t('commentLinearUnknownAuthor');
    const behalf = source?.onBehalfOf;
    const name =
      behalf && behalf.id !== source?.author?.id
        ? t('commentOnBehalfOf', { author, person: behalf.name })
        : author;
    return t('commentLinearAuthor', { author: name });
  }
  if (comment.provenanceUnknown) return t('commentLinearUnknownAuthor');
  return comment.by === 'agent' ? (comment.role ?? t('commentByAgent')) : null;
}

function commentEdited(
  comment: FileComment,
  language: string | undefined,
  look: Readonly<DateLook>,
  timeZone?: string,
): { edited: boolean; editedAt: string | null } {
  const at = comment.edited ?? comment.source?.editedAt;
  const edited = !!comment.replaces || !!comment.source?.editedAt;
  return {
    edited,
    editedAt:
      edited && at && !Number.isNaN(Date.parse(at))
        ? formatDateTime(Date.parse(at), language, look, timeZone)
        : null,
  };
}

function revisionNote(comment: FileComment): { revisionNote?: string } {
  return comment.source?.latestRevisionOnly ? { revisionNote: t('commentLatestRevisionOnly') } : {};
}

/**
 * Comment rows: open ones on top, done ones below (like "Automatically sort checked items" in Apple Notes and
 * "Move checked items to bottom" in Google Keep); within each part by ascending time, ties by `id`. Dates
 * follow the "Date format" and "Time format" settings (`look`), month names the Obsidian language; the time
 * zone is the device's unless given; short times are relative to `now`.
 */
export function commentRows(
  comments: readonly FileComment[],
  language: string | undefined,
  timeZone?: string,
  look: Readonly<DateLook> = DEFAULT_DATE_LOOK,
  now: number = Date.now(),
): CommentRow[] {
  return [...comments]
    .sort(
      (a, b) =>
        Number(a.done ?? false) - Number(b.done ?? false) ||
        Date.parse(a.at) - Date.parse(b.at) ||
        compare(a.id, b.id),
    )
    .map((c) => ({
      id: c.id,
      text: c.text,
      meta: formatRelative(Date.parse(c.at), now, language, look, timeZone),
      full: formatDateTime(Date.parse(c.at), language, look, timeZone),
      done: c.done ?? false,
      author: commentAuthor(c),
      ...commentEdited(c, language, look, timeZone),
      ...revisionNote(c),
    }));
}

/** Rows in two groups: open rows are always visible, done ones sit under a "Done (N)" row. */
export interface CommentGroups {
  open: CommentRow[];
  done: CommentRow[];
}

/** Splits `commentRows` rows into open and done, keeping the order within each. */
export function commentGroups(rows: readonly CommentRow[]): CommentGroups {
  return { open: rows.filter((row) => !row.done), done: rows.filter((row) => row.done) };
}

/** Label of the toggle row of the done group. */
export function doneTitle(count: number): string {
  return t('doneGroup', { count });
}

/* 
                                                                                                                 
                                                                                                      
 */
export const COMMENT_MAX = 50_000;

/*                                                                                                   */
const LEFT_FROM = 1000;

/** Quiet counter under the field: "N left" when fewer than `LEFT_FROM` remain; otherwise nothing. */
export function leftNote(length: number, max = COMMENT_MAX): string | null {
  const left = Math.max(0, max - length);
  return left < LEFT_FROM ? t('commentLeft', { count: left }) : null;
}

/** Whether pasting `text` over `selected` selected characters in a field of `length` exceeds the limit. */
export function pasteOverflows(length: number, selected: number, text: string, max = COMMENT_MAX): boolean {
  return length - selected + text.length > max;
}

/** A message needs text or an attachment kept by the journal. */
export function canAdd(text: string, files: readonly unknown[] = []): boolean {
  return text.trim() !== '' || files.length > 0;
}

/** The comment input as `sendComment` sees it: read the text and set the text. */
export interface CommentField {
  get(): string;
  set(text: string): void;
}

/** Fields with a comment write in flight: until it ends, the next send leaves the text alone. */
const writing = new WeakSet<CommentField>();

/**
 * Sends the comment from the field. The sent text leaves the field at once, before the write answers, as in a
 * message form: what is typed during the write belongs to the next comment and stays. If the write fails, the
 * sent text comes back: alone in an empty field, otherwise followed by a newline and the typed text; the
 * error is rethrown for the section to show. Empty text and a send during a write do nothing: the field stays
 * as is.
 */
export async function sendComment(
  field: CommentField,
  write: (text: string) => Promise<unknown>,
): Promise<void> {
  const typed = field.get();
  if (writing.has(field) || !canAdd(typed)) return;
  const text = typed.trim();
  field.set('');
  writing.add(field);
  try {
    await write(text);
  } catch (error) {
    const next = field.get();
    field.set(canAdd(next) ? `${text}\n${next}` : text);
    throw error;
  } finally {
    writing.delete(field);
  }
}

/** The comment mark beside a row title in a table, list or card (as in Notion): how many are open. */
export interface CommentBadge {
  /*                                                                                   */
  count: number;
}

/**
 * `null` without open comments: nothing is drawn, as Notion hides resolved ones. Counted are the messages of
 * open threads (C6): an answer in a resolved thread is resolved with it.
 */
export function commentBadge(comments: readonly FileComment[]): CommentBadge | null {
  const count = openMessages(comments);
  return count ? { count } : null;
}

//                                                               

/** One message of a thread as it is drawn. */
export interface ThreadMessage {
  id: string;
  text: string;
  /** Short time, as `CommentRow.meta`. */
  meta: string;
  /** Full date and time, the tooltip. */
  full: string;
  /*                                                       */
  author: string | null;
  /** The text was edited after it was written. */
  edited: boolean;
  /** Full date and time of the last edit, the tooltip of «(edited)»; `null` — never edited or no edit time known. */
  editedAt: string | null;
  revisionNote?: string;
  /** Vault paths of attached files. */
  files: string[];
  /** The stored comment, for «Undo» of a deletion. */
  comment: FileComment;
}

/** A thread: its first message carries «Resolve» for all of it; answers follow in time order. */
export interface CommentThread {
  /** Id of the first message: «Resolve» and «Reopen» mark it, answers name it. */
  id: string;
  /** The piece of text the thread is about; `null` — a thread of the page itself. */
  quote: string | null;
  resolved: boolean;
  messages: ThreadMessage[];
  /** When the first and the last message were written (ms). */
  first: number;
  last: number;
}

/** When a comment was written (ms). */
const time = (c: FileComment): number => Date.parse(c.at);

/**
 * The comments of a file as threads (C6). A comment names the thread it answers by the id of the thread's first
 * comment (`thread`); one without it starts a thread — every comment of earlier builds is a thread of its own, its
 * done mark the thread's «resolved». An edited comment is a new one that `replaces` the old: it stands in the old
 * one's place, and answers to the old one go to it. A thread whose first comment was deleted keeps its answers;
 * the earliest of them leads it. Threads by the time of their first message; messages by time, ties by id.
 */
export function commentThreads(
  comments: readonly FileComment[],
  language: string | undefined,
  timeZone?: string,
  look: Readonly<DateLook> = DEFAULT_DATE_LOOK,
  now: number = Date.now(),
): CommentThread[] {
  const threads: CommentThread[] = [];
  for (const list of threadGroups(comments)) {
    const head = list[0]!;
    threads.push({
      id: head.id,
      quote: list.find((c) => c.quote)?.quote ?? null,
      resolved: head.done === true,
      messages: list.map((c) => ({
        id: c.id,
        text: c.text,
        meta: formatRelative(time(c), now, language, look, timeZone),
        full: formatDateTime(time(c), language, look, timeZone),
        //                                                                            
        author: commentAuthor(c),
        ...commentEdited(c, language, look, timeZone),
        ...revisionNote(c),
        files: c.files ? [...c.files] : [],
        comment: c,
      })),
      first: time(head),
      last: time(list[list.length - 1]!),
    });
  }
  return threads.sort((a, b) => a.first - b.first || compare(a.id, b.id));
}

/* 
                                                                                                                    
                                                                                                                    
                                                                                                               
 */
function threadGroups(comments: readonly FileComment[]): FileComment[][] {
  const replacedBy = new Map<string, string>();
  for (const c of comments) {
    if (c.first) replacedBy.set(c.first, c.id);
    if (c.replaces) replacedBy.set(c.replaces, c.id);
    // A deleted comment brought back by «Undo» stands in its own old place (S3-8).
    if (c.restores) replacedBy.set(c.restores, c.id);
  }
  const current = (id: string): string => {
    let at = id;
    for (let i = 0; i < EDIT_DEPTH && replacedBy.has(at); i++) at = replacedBy.get(at)!;
    return at;
  };
  const groups = new Map<string, FileComment[]>();
  for (const c of comments) {
    const key = c.thread ? current(c.threadFirst ?? c.thread) : c.id;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  for (const [key, list] of groups)
    list.sort(
      (a, b) => Number(b.id === key) - Number(a.id === key) || time(a) - time(b) || compare(a.id, b.id),
    );
  return [...groups.values()];
}

/** Discussion destinations count threads, including resolved ones; replies never add a destination. */
export function discussionCounts(comments: readonly FileComment[]): {
  total: number;
  open: number;
  resolved: number;
} {
  const groups = threadGroups(comments);
  const resolved = groups.filter((list) => list[0]!.done === true).length;
  return { total: groups.length, open: groups.length - resolved, resolved };
}

/**
 * What a thread shows (C4 of the owner's comments): a long one, not opened in this session, shows its first and
 * last message with «Show N replies» between them; a short one or an opened one shows everything.
 */
export function threadFold(count: number, expanded: boolean): { hidden: number } {
  return { hidden: !expanded && count > 2 ? count - 2 : 0 };
}

/** «Show N replies». */
export function showRepliesTitle(count: number): string {
  return t('commentShowReplies', { count });
}

/**
 * The thread a comment typed into the page's own field goes to (C5): the open page thread written in last; none
 * when every page thread is resolved — the comment then starts a new thread.
 */
export function pageThreadFor(threads: readonly CommentThread[]): CommentThread | null {
  let best: CommentThread | null = null;
  for (const th of threads)
    if (!th.resolved && th.quote === null && (!best || th.last > best.last)) best = th;
  return best;
}

export type ThreadFilter = 'open' | 'resolved';

/** Threads of «All discussions» by the filter: the latest written in first, as Notion lists them. */
export function discussionList(threads: readonly CommentThread[], filter: ThreadFilter): CommentThread[] {
  return threads
    .filter((th) => th.resolved === (filter === 'resolved'))
    .sort((a, b) => b.last - a.last || compare(a.id, b.id));
}

/** Messages in open threads: the number beside a row title. */
export function openMessages(comments: readonly FileComment[]): number {
  if (!comments.length) return 0;
  let open = 0;
  for (const list of threadGroups(comments)) if (list[0]!.done !== true) open += list.length;
  return open;
}

/** An open thread on a piece of text: its quote, its id and how many messages it has. */
export interface OpenQuote {
  quote: string;
  thread: string;
  count: number;
}

/* 
                                                                                                                 
                                                                                                                
                                                 
 */
export function openQuotes(comments: readonly FileComment[]): OpenQuote[] {
  if (!comments.length) return [];
  const found: (OpenQuote & { first: number })[] = [];
  for (const list of threadGroups(comments)) {
    const head = list[0]!;
    if (head.done === true) continue;
    // Imported quotes remain in their discussion; the historical Linear anchor is not a current indexOf match.
    if (list.some((c) => c.quote && historicalComment(c))) continue;
    const quote = list.find((c) => c.quote)?.quote;
    if (quote) found.push({ quote, thread: head.id, count: list.length, first: time(head) });
  }
  found.sort((a, b) => a.first - b.first || compare(a.thread, b.thread));
  return found.map(({ quote, thread, count }) => ({ quote, thread, count }));
}

/** A current native quote with one unambiguous place in this note. Imported evidence never becomes an anchor. */
export function linkedQuote(
  comments: readonly FileComment[],
  thread: string,
  text: string,
): { quote: string; from: number; to: number } | null {
  const list = threadGroups(comments).find((group) => group[0]?.id === thread);
  if (!list || list.some((c) => c.quote && historicalComment(c))) return null;
  const quote = list.find((c) => c.quote)?.quote;
  if (!quote) return null;
  return uniqueQuote(quote, text);
}

/** A quote has one current location or none; shared by drawing marks and quote navigation. */
export function uniqueQuote(quote: string, text: string): { quote: string; from: number; to: number } | null {
  if (!quote) return null;
  const from = text.indexOf(quote);
  if (from < 0 || text.indexOf(quote, from + 1) >= 0) return null;
  return { quote, from, to: from + quote.length };
}

/** A native quote in the note body, returned in full-document offsets for CodeMirror. YAML is never an anchor. */
export function quoteInNote(quote: string, note: string): { quote: string; from: number; to: number } | null {
  const { front, body } = splitNote(note);
  const range = uniqueQuote(quote, body);
  return range ? { ...range, from: front.length + range.from, to: front.length + range.to } : null;
}

/** The action of a comment link: `obsidian://buba-comment?…`, which Buba opens. */
export const COMMENT_LINK_ACTION = 'buba-comment';

/**
 * «Copy link» of a comment (C6), as Notion's «Copy link to discussion»: a link that opens the file's page in
 * Obsidian with «All discussions» on that comment, lit up (`obsidian://buba-comment`, handled by the module that
 * shows the file); the vault, the file and the comment are named, so an agent reads them too.
 */
export function commentLink(vault: string, path: string, id: string): string {
  const q = (s: string): string => encodeURIComponent(s);
  return `obsidian://${COMMENT_LINK_ACTION}?vault=${q(vault)}&file=${q(path)}&comment=${q(id)}`;
}

/**
 * The comment a link names, as it stands now: an edited comment is a new one that `replaces` it, so the link
 * follows the edits to the last one; `null` once the comment was deleted.
 */
export function currentComment(comments: readonly FileComment[], id: string): string | null {
  const replacedBy = new Map<string, string>();
  for (const c of comments) {
    if (c.first) replacedBy.set(c.first, c.id);
    if (c.replaces) replacedBy.set(c.replaces, c.id);
    // A deleted comment brought back by «Undo» stands in its own old place (S3-8).
    if (c.restores) replacedBy.set(c.restores, c.id);
  }
  let at = id;
  for (let i = 0; i < EDIT_DEPTH && replacedBy.has(at); i++) at = replacedBy.get(at)!;
  return comments.some((c) => c.id === at) ? at : null;
}

/** The letter of an avatar: the first letter of the name, upper case. */
export function avatarLetter(name: string): string {
  const first = [...name.trim()][0] ?? '?';
  return first.toLocaleUpperCase();
}

/**
 * The text an edit writes: the edited text with its edges trimmed, or `null` when nothing is to be written — an
 * empty text (a comment is deleted by its cross, not emptied) or the same text as before.
 */
export function editedText(before: string, typed: string): string | null {
  const text = typed.trim();
  return text && text !== before ? text : null;
}
