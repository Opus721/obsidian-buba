// A device journal line: JSON on one line (https://jsonlines.org/). The parser neither repairs nor
// drops a line with an unknown schema or a broken line: the index skips and counts them, and nobody
// rewrites a journal file.
import { isRank } from '../bases/rank.ts';
import { isColorValue } from '../color/value.ts';
import { isIconId } from '../icon/icon-id.ts';
import { isLinkUrl } from './link.ts';
import { readPassportLine } from './passport.ts';
import { isWorkId, readWorkLine } from './work.ts';
import { exactImportedCommentFields, readCommentSource } from './comment-source.ts';
import {
  COMMENT_KINDS,
  COMMENT_VERDICTS,
  IDEM_MAX,
  OWNER_QUOTE_MAX,
  OWNER_SOURCE_MAX,
  PERSON_MAX,
  REACTION_MAX,
  ROLE_MAX,
  SCHEMA_VERSION,
  isCoverFrame,
  isCoverName,
  isDeviceId,
  isFolderPath,
  isMark,
  normalizeTag,
  tagKey,
  type CommentKind,
  type CommentMeta,
  type CommentVerdict,
  type KnownLine,
  type MetaAction,
  type OwnerWord,
  type Rating,
} from './types.ts';

/**
 * A known line is to be applied; unknown means a schema number above `SCHEMA_VERSION` or an unknown action;
 * broken means not JSON, a required field missing or of the wrong shape, or a cut-off last line.
 */
export type ParsedLine = { kind: 'line'; line: KnownLine } | { kind: 'unknown' } | { kind: 'broken' };

/**
 * Time exactly in `toISOString()` form: such strings compare as text, and the order is the same on any
 * device. The round trip rejects non-existent dates: some engines answer NaN for them, others roll the date
 * into the next month.
 */
export function isTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isRating = (value: unknown): value is Rating =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;
const known = (line: KnownLine | false): ParsedLine => (line ? { kind: 'line', line } : { kind: 'broken' });

/**
 * The `meta.set` setting. An unknown kind or field is "unknown": a newer version shapes its line its own
 * way, and its fields are not checked. A known field is checked strictly: a color goes into a style, so
 * only an `isColorValue` value or `null` ("no color") is accepted; a flag is boolean; a group or tag key
 * is a non-empty tag, a pinned color key is the color itself. A tag declaration is its spelling after
 * `normalizeTag` with the same key as the line, or `false` when deleted. Folder look: the key is a
 * folder path (`isFolderPath`), the color as for a tag, the icon `isIconId` or `null`, since its name
 * goes into `setIcon`, the cover `isCoverName` or `null`, since its name goes into a vault path, the cover frame
 * `isCoverFrame` or `null`. Builds before covers take a cover or frame line as unknown and skip it. A pinned
 * folder's place in the row is a rank (`isRank`), `null` unpins; builds before pins skip the line the same way.
 */
function meta(raw: Record<string, unknown>): MetaAction | false | null {
  const { kind, key, field, value } = raw;
  const color = value === null || isColorValue(value);
  const flag = typeof value === 'boolean';
  if (kind === 'group' || kind === 'tag') {
    const named = typeof key === 'string' && tagKey(key) !== null;
    if (field === 'color') return named && color && { op: 'meta.set', kind, key, field, value };
    if (field === 'exclusive' && kind === 'group')
      return named && flag && { op: 'meta.set', kind, key, field, value };
    if (field === 'declared' && kind === 'tag') {
      if (!named) return false;
      const spelled =
        value === false ||
        (typeof value === 'string' && normalizeTag(value) === value && tagKey(value) === tagKey(key));
      return spelled && { op: 'meta.set', kind, key, field, value };
    }
    return typeof field === 'string' ? null : false;
  }
  if (kind === 'palette') {
    if (field === 'pinned') return isColorValue(key) && flag && { op: 'meta.set', kind, key, field, value };
    return typeof field === 'string' ? null : false;
  }
  if (kind === 'folder') {
    const folder = isFolderPath(key);
    if (field === 'color') return folder && color && { op: 'meta.set', kind, key, field, value };
    if (field === 'icon')
      return folder && (value === null || isIconId(value)) && { op: 'meta.set', kind, key, field, value };
    if (field === 'cover')
      return folder && (value === null || isCoverName(value)) && { op: 'meta.set', kind, key, field, value };
    if (field === 'frame')
      return folder && (value === null || isCoverFrame(value)) && { op: 'meta.set', kind, key, field, value };
    if (field === 'pin')
      return folder && (value === null || isRank(value)) && { op: 'meta.set', kind, key, field, value };
    return typeof field === 'string' ? null : false;
  }
  return typeof kind === 'string' ? null : false;
}

/** Longest quoted piece of text a comment keeps (C6). */
export const QUOTE_MAX = 1000;
/** Most files attached to one comment (C6). */
export const COMMENT_FILES_MAX = 10;

/**
 * Thread, quote, attachments and the edited comment of a `comment.add` line (C6). Each one that is not of its
 * shape is left out alone, so the comment still reads: a thread or an edited comment is a non-empty id, a quote a
 * non-empty text up to `QUOTE_MAX`, files non-empty vault paths (only ever looked up in the vault, never drawn as
 * markup), at most `COMMENT_FILES_MAX`.
 */
function commentExtra(
  thread: unknown,
  quote: unknown,
  files: unknown,
  replaces: unknown,
  restores: unknown,
): { thread?: string; quote?: string; files?: string[]; replaces?: string; restores?: string } {
  const out: { thread?: string; quote?: string; files?: string[]; replaces?: string; restores?: string } = {};
  if (isText(thread) && thread.length <= 200) out.thread = thread;
  if (isText(quote) && quote.length <= QUOTE_MAX) out.quote = quote;
  if (Array.isArray(files)) {
    const list = files.filter((f): f is string => isText(f) && f.length <= 1000).slice(0, COMMENT_FILES_MAX);
    if (list.length) out.files = list;
  }
  if (isText(replaces) && replaces.length <= 200) out.replaces = replaces;
  if (isText(restores) && restores.length <= 200) out.restores = restores;
  return out;
}

/** A moment with its zone, `Z` or an offset, as the tracker's schemas take it (E8 `ownerWord.at`). */
function isZonedTime(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

/** The verdict of a comment (E8): one of `COMMENT_VERDICTS`. */
export function isVerdict(value: unknown): value is CommentVerdict {
  return (COMMENT_VERDICTS as readonly unknown[]).includes(value);
}

/** The owner's words of a comment (E8): a quote that is not blank, a moment with its zone, a link; else none. */
export function ownerWordOf(value: unknown): OwnerWord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { quote, at, source } = value as Record<string, unknown>;
  if (typeof quote !== 'string' || !quote.trim() || quote.length > OWNER_QUOTE_MAX) return null;
  if (!isZonedTime(at)) return null;
  if (!isText(source) || source.length > OWNER_SOURCE_MAX) return null;
  return { quote, at, source };
}

/** Marks of a comment (E8): only those this version knows; none — `null`. */
export function commentMetaOf(value: unknown): CommentMeta | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return (value as Record<string, unknown>).secretLike === true ? { secretLike: true } : null;
}

/** An idempotency key of a comment (E8): one line of text up to `IDEM_MAX`. */
export function isIdem(value: unknown): value is string {
  return isText(value) && value.length <= IDEM_MAX && !/[\r\n]/.test(value);
}

/**
 * Verdict, owner's words, marks and idempotency key of a `comment.add` line (E8). Each one not of its shape is left
 * out alone, so the comment still reads; older versions skip them all.
 */
function commentMarks(
  verdict: unknown,
  ownerWord: unknown,
  meta: unknown,
  idem: unknown,
): { verdict?: CommentVerdict; ownerWord?: OwnerWord; meta?: CommentMeta; idem?: string } {
  const word = ownerWordOf(ownerWord);
  const marks = commentMetaOf(meta);
  return {
    ...(isVerdict(verdict) ? { verdict } : {}),
    ...(word ? { ownerWord: word } : {}),
    ...(marks ? { meta: marks } : {}),
    ...(isIdem(idem) ? { idem } : {}),
  };
}

/** A person id of the people list on a comment line (E8). */
export function isPerson(value: unknown): value is string {
  return isText(value) && value.length <= PERSON_MAX;
}

/** A reaction's emoji: one short piece of text without line breaks (E8). */
export function isEmoji(value: unknown): value is string {
  return isText(value) && value.length <= REACTION_MAX && !/[\r\n]/.test(value) && value.trim() === value;
}

/** Parses one journal line. Extra fields of a known line do not prevent applying it and are not kept. */
export function parseLine(text: string): ParsedLine {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'broken' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { kind: 'broken' };
  const { v, at, dev, op } = raw as Record<string, unknown>;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { kind: 'broken' };
  // A newer schema may shape the line differently, so its fields are not checked.
  if (v > SCHEMA_VERSION) return { kind: 'unknown' };
  if (!isTime(at) || !isDeviceId(dev) || typeof op !== 'string') return { kind: 'broken' };
  const {
    path,
    tag,
    rating,
    mark,
    id,
    text: body,
    to,
    size,
    mtime,
    url,
    done,
    gen,
    by,
    role,
    when,
    thread,
    quote,
    files,
    replaces,
    restores,
    person,
    kind,
    verdict,
    ownerWord,
    meta: marks,
    idem,
    doneBy,
    emoji,
    on,
    source,
  } = raw as Record<string, unknown>;
  switch (op) {
    case 'tag.add':
    case 'tag.remove':
      return known(
        isText(path) && typeof tag === 'string' && tagKey(tag) !== null && { v, at, dev, op, path, tag },
      );
    case 'rating.set':
      return known(isText(path) && isRating(rating) && { v, at, dev, op, path, rating });
    case 'mark.set':
      return known(isText(path) && (mark === null || isMark(mark)) && { v, at, dev, op, path, mark });
    // An author other than "agent" is not known: the comment reads as a person's; a broken `when`, as dated
    // by the line. A `replaces` or another field not of its shape is left out alone, so the comment still reads.
    case 'comment.add': {
      const provenance = source === undefined ? undefined : readCommentSource(source);
      if (source !== undefined && !provenance) {
        // Never downgrade unreadable historical authorship to an editable local-owner comment.
        const future =
          source &&
          typeof source === 'object' &&
          !Array.isArray(source) &&
          ((typeof (source as Record<string, unknown>).kind === 'string' &&
            (source as Record<string, unknown>).kind !== 'linear') ||
            (typeof (source as Record<string, unknown>).v === 'number' &&
              Number.isInteger((source as Record<string, unknown>).v) &&
              ((source as Record<string, unknown>).v as number) > 1));
        return { kind: future ? 'unknown' : 'broken' };
      }
      if (
        provenance &&
        (!exactImportedCommentFields(
          { when, thread, quote, files, replaces, restores },
          provenance,
          QUOTE_MAX,
          COMMENT_FILES_MAX,
        ) ||
          (when ?? at) !== provenance.originalAt)
      )
        return { kind: 'broken' };
      return known(
        isText(path) &&
          isText(id) &&
          typeof body === 'string' && {
            v,
            at,
            dev,
            op,
            path,
            id,
            text: body,
            ...(provenance ? { source: provenance } : {}),
            ...(by === 'agent' ? { by } : {}),
            ...(by === 'agent' && typeof role === 'string' && role.trim() && role.length <= ROLE_MAX
              ? { role }
              : {}),
            ...(isTime(when) ? { when } : {}),
            ...commentExtra(thread, quote, files, replaces, restores),
            ...(isPerson(person) ? { person } : {}),
            ...((COMMENT_KINDS as readonly unknown[]).includes(kind) ? { kind: kind as CommentKind } : {}),
            ...commentMarks(verdict, ownerWord, marks, idem),
          },
      );
    }
    case 'comment.remove':
      return known(isText(path) && isText(id) && { v, at, dev, op, path, id });
    // `doneBy` — who marked it done (E8); older versions skip it, a broken one is dropped and the flag stays.
    case 'comment.done':
      return known(
        isText(path) &&
          isText(id) &&
          typeof done === 'boolean' && {
            v,
            at,
            dev,
            op,
            path,
            id,
            done,
            ...(done && isPerson(doneBy) ? { doneBy } : {}),
          },
      );
    case 'comment.react':
      return known(
        isText(path) &&
          isText(id) &&
          isEmoji(emoji) &&
          typeof on === 'boolean' && {
            v,
            at,
            dev,
            op,
            path,
            id,
            emoji,
            on,
            ...(isPerson(person) ? { person } : {}),
          },
      );
    case 'file.move':
      return known(isText(path) && isText(to) && { v, at, dev, op, path, to });
    case 'file.seen':
      return known(
        isText(path) && isNumber(size) && isNumber(mtime) && { v, at, dev, op, path, size, mtime },
      );
    // The link is opened in the system browser, so only http and https are accepted.
    case 'link.set':
      return known(isText(path) && (url === null || isLinkUrl(url)) && { v, at, dev, op, path, url });
    // A passport is checked field by field (passport.ts); a broken one is not applied and the previous one
    // stays.
    case 'gen.set': {
      if (!isText(path)) return { kind: 'broken' };
      if (gen === null) return { kind: 'line', line: { v, at, dev, op, path, gen } };
      const passport = readPassportLine(gen);
      return known(passport !== null && { v, at, dev, op, path, gen: passport });
    }
    case 'work.add': {
      if (!isText(path) || !isWorkId(id)) return { kind: 'broken' };
      const note = readWorkLine(body, by);
      return known(note !== null && { v, at, dev, op, path, id, ...note });
    }
    case 'work.remove':
      return known(isText(path) && isWorkId(id) && { v, at, dev, op, path, id });
    case 'meta.set': {
      const action = meta(raw as Record<string, unknown>);
      return action === null ? { kind: 'unknown' } : known(action && { v, at, dev, ...action });
    }
    default:
      return { kind: 'unknown' };
  }
}

/** Line to append to the journal: JSON on one line plus a newline. */
export function formatLine(line: KnownLine): string {
  return `${JSON.stringify(line)}\n`;
}
