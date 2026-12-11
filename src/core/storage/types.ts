// Contract of the storage module for tags, ratings, comments, file links and folder looks. The journal index,
// move pairing, storage, Obsidian adapters and the tag UI are built on it; no `obsidian` import. Paths are
// from the vault root.
import type { ColorValue } from '../color/value.ts';
import type { Passport } from './passport.ts';
import type { WorkNote } from './work.ts';
import type { LinearCommentSource } from './comment-source.ts';
export type { LinearCommentSource, LinearCommentPerson } from './comment-source.ts';

/** Schema version, in every journal line (`v`); a line with an unknown version is never deleted. */
export const SCHEMA_VERSION = 1;

/**
 * Buba data folder at the vault root, the only place that names it: everyone who writes or reads it takes the
 * name from here (a test checks it). Buba writes only here.
 */
export const JOURNAL_DIR = '__buba-data';

/**
 * Legacy data folder: read and never changed; only an old version on a device that has not updated yet writes
 * there. Own journals move from it to `JOURNAL_DIR` as a copy (`src/platform/storage/data-dir.ts`).
 */
export const LEGACY_JOURNAL_DIR = 'Buba';

/**
 * Folder covers: picture files named by `isCoverName`, written by any device and never changed after. Inside
 * the data folder, so the file index and the grid never show them as content; a subfolder, so `readAll` (only
 * `.jsonl` directly in a data folder) does not read them.
 */
export const COVERS_DIR = `${JOURNAL_DIR}/covers`;

/**
 * Cover file name in `COVERS_DIR`: 8–32 characters `[a-z0-9]` and a picture extension. A name, not a path: it
 * comes from journals, which a newer build or another device wrote, and goes into a vault path, so `/` and
 * `..` never pass.
 */
export function isCoverName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{8,32}\.(?:webp|jpg|png)$/.test(value);
}

/** Vault path of cover `name` (`isCoverName`). */
export const coverPath = (name: string): string => `${COVERS_DIR}/${name}`;

/**
 * How a cover sits in its folder tile, set by "Move cover": where the visible part lies across the picture
 * (`x`, `y` in percent, like `background-position`: 0 the left or top edge, 50 the middle, 100 the right or
 * bottom edge) and how much larger than just filling the tile the picture is (`zoom`, 1–4).
 */
export interface CoverFrame {
  x: number;
  y: number;
  zoom: number;
}

const FRAME_TEXT = /^(\d{1,3}(?:\.\d)?) (\d{1,3}(?:\.\d)?) (\d(?:\.\d{1,2})?)$/;

/**
 * A frame as stored in a journal: `"x y zoom"`, `x` and `y` with at most one decimal, `zoom` with at most
 * two. One text per frame, so the same frame is never written twice and lines compare as strings.
 */
export function isCoverFrame(value: unknown): value is string {
  return typeof value === 'string' && parseCoverFrame(value) !== null;
}

/** The frame of a stored text, `null` if it is not one (`isCoverFrame`). */
export function parseCoverFrame(text: string): CoverFrame | null {
  const match = FRAME_TEXT.exec(text);
  if (!match) return null;
  const [x, y, zoom] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (x > 100 || y > 100 || zoom < 1 || zoom > 4) return null;
  return { x, y, zoom };
}

/** The stored text of a frame, clamped to its ranges and rounded. */
export function coverFrameText(frame: CoverFrame): string {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const x = Math.round(clamp(frame.x, 0, 100) * 10) / 10;
  const y = Math.round(clamp(frame.y, 0, 100) * 10) / 10;
  const zoom = Math.round(clamp(frame.zoom, 1, 4) * 100) / 100;
  return `${x} ${y} ${zoom}`;
}

/** Both data folders, the new one first. */
export const DATA_DIRS: readonly string[] = [JOURNAL_DIR, LEGACY_JOURNAL_DIR];

/** The path is a data folder (new or legacy) or inside one: internal data, not a user file. */
export function inDataDir(path: string): boolean {
  return DATA_DIRS.some((dir) => path === dir || path.startsWith(`${dir}/`));
}

/** 0 means no rating. */
export type Rating = 0 | 1 | 2 | 3 | 4 | 5;

/* 
                                                                                                                  
                                                  
 */
export const MARKS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'grey'] as const;
export type Mark = (typeof MARKS)[number];
export const isMark = (value: unknown): value is Mark =>
  typeof value === 'string' && (MARKS as readonly string[]).includes(value);

export interface FileComment {
  id: string;
  text: string;
  /** ISO 8601 UTC. */
  at: string;
  /** Id of the device where the comment was added. */
  device: string;
  /** Historical provenance only. Never confers local owner/role identity or editing rights. */
  source?: LinearCommentSource;
  /** Derived from unresolved/cyclic edit or restore ancestry; never grants local editing/deletion rights. */
  provenanceUnknown?: true;
  /**
   * Marked done (`CommentDone`). An open comment has no field, so its record is the same as before done flags
   * existed, and storage fakes, agent commands and the `buba:info` output do not change.
   */
  done?: true;
  /* 
                                                                                                               
                                                               
   */
  by?: CommentAuthor;
  /* 
                                                                                                           
                                                                                                                   
   */
  thread?: string;
  /** A comment on a piece of the text: the piece as it was quoted (C6); older versions skip it. */
  quote?: string;
  /** Vault paths of the files attached to the comment (C6); older versions skip them. */
  files?: string[];
  /**
   * The comment this one is the edited text of (C6): an edit writes the new text as a comment of its own, with the
   * date of the first and `replaces`, and removes the first — older versions read it as the comment with the new
   * text; this version puts it in the place of the first, answers to the first included.
   */
  replaces?: string;
  /** When the text was edited (the time of the edit's line); the date shown stays `at`. */
  edited?: string;
  /* 
                                                                                                                  
                                                                                                                  
                                                                                                             
               
   */
  restores?: string;
  /* 
                                                                                                                 
                                                                                 
   */
  role?: string;
  /* 
                                                                                                                  
                                                                                           
   */
  person?: string;
  /** What an agent's comment is (spine §4.7): a checkpoint, a verdict… Older versions read the line without it. */
  kind?: CommentKind;
  /* 
                                                                                                       
                                                                                                              
                
   */
  verdict?: CommentVerdict;
  /** The owner's words the comment carries (E8): the quote, when and where he said it. */
  ownerWord?: OwnerWord;
  /** Marks of the comment (E8): `secretLike` — the text looked like a key and «Me» let it in on purpose. */
  meta?: CommentMeta;
  /**
   * The key that made the comment (E8): a repeated create with the same key on the same file answers the comment
   * already there, after a restart too. Older versions read the line without it.
   */
  idem?: string;
  /** Who marked the thread done (`comment.done` `doneBy`); only while it is done. */
  doneBy?: string;
  /**
   * The id of the comment's first version, when this one is an edit (`replaces` chain): the comment's lasting
   * number — reactions and agent commands go by it (spine §4.7).
   */
  first?: string;
  /** First known revision of the thread this reply names, derived while folding the journal. */
  threadFirst?: string;
  /** Reactions, in the order they were set (`comment.react`): an emoji and who set it (`person`, absent — «me»). */
  reactions?: CommentReaction[];
}

/** A reaction on a comment: the emoji and who set it (a person's id; absent — the device's owner). */
export interface CommentReaction {
  emoji: string;
  person?: string;
}

/*                                                                                              */
export const COMMENT_VERDICTS = ['rejected'] as const;
export type CommentVerdict = (typeof COMMENT_VERDICTS)[number];

/** The owner's words of a comment (E8): the quote, the moment with its zone and a link to where they were said. */
export interface OwnerWord {
  quote: string;
  at: string;
  source: string;
}

/** Marks of a comment (E8). */
export interface CommentMeta {
  secretLike?: true;
}

/** The longest owner's quote a comment keeps (the tracker's `save_comment` schema). */
export const OWNER_QUOTE_MAX = 2000;
/** The longest link to where the owner said it. */
export const OWNER_SOURCE_MAX = 2048;
/** The longest idempotency key of a comment. */
export const IDEM_MAX = 200;

/** Kinds of agents' comments in the tracker (spine §3a p. 13, §4.7). */
export const COMMENT_KINDS = [
  'checkpoint',
  'verdict',
  'mergeProtocol',
  'testResult',
  'ownerWords',
  'ownerQuestion',
  'handoff',
  'note',
] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];

/** The longest emoji of a reaction, in UTF-16 units: a flag or a family is several code points. */
export const REACTION_MAX = 32;
/** The longest person id a comment line keeps. */
export const PERSON_MAX = 200;

/** The thread, quote and attachments of a new comment (C6). */
export interface CommentExtra {
  /** Trusted local import metadata; public command/agent operations do not accept this field. */
  source?: LinearCommentSource;
  /** The time of a service operation, shared by devices that received it. */
  when?: string;
  thread?: string;
  quote?: string;
  files?: string[];
  /** The agent's role (D-4); kept only with `by`. */
  role?: string;
  /** The author in the people list (E8). */
  person?: string;
  /** What an agent's comment is (spine §4.7). */
  kind?: CommentKind;
  /** A rejection in the owner's words (E8). */
  verdict?: CommentVerdict;
  /** The owner's words (E8). */
  ownerWord?: OwnerWord;
  /** Marks of the comment (E8). */
  meta?: CommentMeta;
  /** The idempotency key of the create (E8). */
  idem?: string;
}

/** The longest agent role a comment keeps. */
export const ROLE_MAX = 64;

/** Who other than the person wrote a comment. */
export type CommentAuthor = 'agent';

export interface FileRecord {
  tags: string[];
  rating: Rating;
  comments: FileComment[];
}

export interface TagCount {
  tag: string;
  count: number;
}

/** File fingerprint: used to recognize a move made in the system file manager. */
export interface Fingerprint {
  /** Bytes. */
  size: number;
  /** Modification time, ms since 1970, like `stat.mtime` of an Obsidian file. */
  mtime: number;
  /** Name with extension, without the folder. */
  name: string;
}

/**
 * Tag group settings: `exclusive` means a file shows only the group tag set last; `color` is the group color,
 * `null` if never set.
 */
export interface GroupSettings {
  exclusive: boolean;
  color: ColorValue | null;
}

/**
 * Storage for the tag UI. Reads are synchronous from the in-memory index; tags and groups compare by
 * `tagKey`. A file's tags are the visible ones: one tag of an exclusive group.
 */
export interface BubaStorage {
  /** An empty record if there are none. */
  get(path: string): FileRecord;
  addTags(paths: string[], tags: string[]): Promise<void>;
  removeTags(paths: string[], tags: string[]): Promise<void>;
  setRating(paths: string[], rating: Rating): Promise<void>;
  /** `by` — an agent wrote it; a person's comment has none. `extra` — its thread, quote, attachments and the agent's role. */
  addComment(
    path: string,
    text: string,
    by?: CommentAuthor,
    extra?: CommentExtra,
    guard?: JournalGuard,
  ): Promise<FileComment>;
  removeComment(path: string, id: string): Promise<void>;
  allTags(): TagCount[];
  filesWithTag(tag: string): string[];
  /** Those of `paths` that have no tags. */
  untagged(paths: string[]): string[];
  /** The listener receives changed paths; returns an unsubscribe function. */
  onChange(listener: (paths: string[]) => void): () => void;
  /** Group as `tagGroup` returns it, any case; no settings means the flag is off and no color. */
  groupSettings(group: string): GroupSettings;
  /** Tag color; `null` if never set or removed. */
  tagColor(tag: string): ColorValue | null;
  /** Pinned colors of the color dialog by pinning time, pinned earlier first. */
  pinnedColors(): ColorValue[];
  /**
   * Files with more than one tag of the group, hidden ones included: their count is shown when
   * confirming the flag.
   */
  groupOverlaps(group: string): string[];
  /** Turns group exclusivity on or off; no file tag lines are written. */
  setGroupExclusive(group: string, exclusive: boolean): Promise<void>;
  /** `null` removes the color. */
  setGroupColor(group: string, color: ColorValue | null): Promise<void>;
  /** `null` removes the color. */
  setTagColor(tag: string, color: ColorValue | null): Promise<void>;
  setColorPinned(color: ColorValue, pinned: boolean): Promise<void>;
}

/**
 * A tag lives until deleted: a declared tag stays in the tag list without files and goes away only by
 * deletion or rename. A declaration is written by "New tag", and by the first set and first removal of a tag
 * that has no declaration line yet. Separate from `BubaStorage`: the file panel and agent commands do not
 * need to declare or delete, and the contract leaves their storage fakes alone.
 */
export interface TagDeclarations {
  /** Declared tags in the index spelling, with and without files. */
  declaredTags(): string[];
  /**
   * `true` declares the tag in the spelling `tag` ("New tag"): a tag without files and without a
   * declaration starts without old settings, as on its first set; `false` removes the declaration. The same
   * value is not written again.
   */
  setTagDeclared(tag: string, declared: boolean): Promise<void>;
  /**
   * "Delete tag…" as one write: removal from all records with the tag, hidden ones included (removing
   * a visible tag of an exclusive group takes its hidden neighbours too), plus removal of the
   * declaration and color.
   */
  deleteTag(tag: string): Promise<void>;
}

/**
 * Counts for the "All tags" tree straight from index records: tags in the index spelling, groups by
 * group key (`tagKey`).
 */
export interface TagTally {
  /** Visible tags of existing files with their file counts; declared tags without files count 0. */
  tags: TagCount[];
  /**
   * Group key -> files that exist with any visible tag of the group, once per file; a group made only
   * of 0-count tags has 0.
   */
  groups: Map<string, number>;
  /** Group key -> spellings of its tags from `tags`: the list picks the group name from them. */
  members: Map<string, string[]>;
}

/**
 * Tag tree and group grid queries as a pass over index record keys, without building a file record per path:
 * at 50,000 files building a record for each path is more than half of the pass. Separate from `BubaStorage`:
 * the file panel and agent commands do not need them, and the contract leaves their storage fakes alone.
 */
export interface TagQueries {
  /**
   * Tree counts for files where `exists` is true; storage keeps records of missing files, but
   * they are not counted.
   */
  tagTally(exists: (path: string) => boolean): TagTally;
  /**
   * Files with any visible tag of the group, missing files' records included; case-insensitive; an
   * empty name gives nothing.
   */
  groupFiles(group: string): string[];
}

/**
 * Storage for the tag list, menus and dialogs: reading and writing tags and their declarations. The plugin's
 * storage always has the tree queries (`StorageEngine`); a storage fake in a test may lack them, and then the
 * list counts by a pass over file records.
 */
export type TagStorage = BubaStorage & TagDeclarations & Partial<TagQueries>;

/**
 * A file's link: one, only http or https (`isLinkUrl`), travels with the file like tags. Separate from
 * `BubaStorage`: `FileRecord` stays as it was, and the contract leaves the panel and agent command
 * storage fakes alone.
 */
export interface FileLinks {
  /** `null` if there is no link. */
  link(path: string): string | null;
  /** `null` removes it; an invalid one is refused before writing; the same value is not written again. */
  setLink(path: string, url: string | null): Promise<void>;
}

/* 
                                                                                                                   
                                                                            
 */
export interface FileMarks {
  /** `null` if the file has no mark. */
  mark(path: string): Mark | null;
  /** `null` takes the mark off; a path that has it already gets no line. */
  setMark(paths: string[], mark: Mark | null, guard?: JournalGuard): Promise<void>;
}

/**
 * Folder look: icon color and Lucide icon (`isIconId`) of the Buba tree and the folder tile, and the cover of
 * the folder tile in the grid (`isCoverName`, a file in `COVERS_DIR`); `null` if never set or removed.
 */
export interface FolderLook {
  color: ColorValue | null;
  icon: string | null;
  cover: string | null;
  /** How the cover sits in the tile (`isCoverFrame`), `null` for centered and filling it. */
  frame: string | null;
  /*                                                                                                        */
  pin: string | null;
}

/** A pinned folder and its rank (`isRank`); the row goes by rank, equal ranks by path. */
export interface PinnedFolder {
  path: string;
  rank: string;
}

/**
 * Folder looks of the Buba tree, keyed by folder path like `TFolder.path`; they follow a renamed
 * folder. Own event channel: writing a look does not wake tag subscribers, and editing tags does not
 * wake look subscribers.
 */
export interface FolderLooks {
  /** All fields `null` if there is no look. */
  folderLook(path: string): FolderLook;
  /**
   * `null` removes it; an invalid path or color is refused before writing; the same value
   * is not written again.
   */
  setFolderColor(path: string, color: ColorValue | null): Promise<void>;
  /**
   * `null` means the default icon; an invalid path or icon is refused before writing; the same value
   * is not written again.
   */
  setFolderIcon(path: string, icon: string | null): Promise<void>;
  /**
   * Cover file name (`isCoverName`), written to `COVERS_DIR` beforehand; `null` removes the cover. An invalid
   * path or name is refused before writing; the same value is not written again.
   */
  setFolderCover(path: string, cover: string | null): Promise<void>;
  /**
   * Cover frame (`isCoverFrame`); `null` puts the cover back in the middle. An invalid path or frame is
   * refused before writing; the same value is not written again.
   */
  setFolderFrame(path: string, frame: string | null): Promise<void>;
  /** Whether any folder's look names cover file `name`: an unused one can go to the trash. */
  coverInUse(name: string): boolean;
  /*                                                                                             */
  pinnedFolders(): PinnedFolder[];
  /**
   * Pins folder `path` at `rank` (`isRank`) or moves it there; `null` unpins. An invalid path or rank is refused
   * with `RangeError` before writing; the same value is not written again.
   */
  setFolderPin(path: string, rank: string | null): Promise<void>;
  /**
   * Several pins in one write (ranks rewritten, a move): each as `setFolderPin`; one invalid entry or a path
   * given twice refuses them all before writing; unchanged ones are not written.
   */
  setFolderPins(list: readonly { path: string; rank: string | null }[]): Promise<void>;
  /* 
                                                                                                                
                                                                                                                  
                                                                                                           
   */
  folderMovedTo(path: string, exists: (path: string) => boolean): string | null;
  /* 
                                                                                                                  
                                                                                                            
                                                                                                 
   */
  followPinMoves(exists: (path: string) => boolean): Promise<void>;
  /** The listener receives paths of folders whose look changed; returns an unsubscribe function. */
  onFolderLook(listener: (paths: string[]) => void): () => void;
}

/** Vault events, for the Obsidian adapter. */
export interface StorageEvents {
  load(): Promise<void>;
  reload(): Promise<void>;
  fileRenamed(from: string, to: string): Promise<void>;
  fileAppeared(path: string, fp: Fingerprint): Promise<void>;
  fileDisappeared(path: string, fp: Fingerprint): Promise<void>;
  fileChanged(path: string, fp: Fingerprint): Promise<void>;
  reconcile(files: { path: string; fp: Fingerprint }[]): Promise<void>;
}

/**
 * A comment's "done" flag: a `comment.done` line keyed by comment id; the last line in the common line order
 * wins. Separate from `BubaStorage`, like `FileLinks`: the contract leaves the panel, tag and agent command
 * storage fakes alone.
 */
export interface CommentDone {
  /**
   * No line is written if the file has no comment `id` or the flag is already the same. `doneBy` — who marked it
   * done, a person's id (E8); written only with `done: true`.
   */
  setCommentDone(path: string, id: string, done: boolean, doneBy?: string): Promise<void>;
}

/**
 * Reactions on a comment (engine.md E8, `comment.react`): by the comment's first-version id, so an edit keeps them;
 * the last line for one emoji and one person wins. Separate from `BubaStorage`, like `CommentDone`.
 */
export interface CommentReact {
  /** No line is written if the file has no comment `id` or the reaction is already so. */
  setCommentReaction(path: string, id: string, emoji: string, on: boolean, person?: string): Promise<void>;
}

/**
 * A file's generation passport: one per path, travels with the file like the link; its references
 * are vault paths that follow their files. Separate from `BubaStorage`, like `FileLinks`: the contract leaves
 * the panel, tag and agent command storage fakes alone.
 */
export interface FilePassports {
  /** `null` if the file has no passport. */
  passport(path: string): Passport | null;
  /**
   * `null` removes it; an invalid one is refused before writing (`RangeError`, see `readPassportInput`); the
   * same value is not written again. Storage adds its own fingerprint of the file and of every reference.
   */
  setPassport(path: string, passport: unknown): Promise<void>;
  /** Results whose passport names `path` as a reference, existing files only, newest `createdAt` first. */
  usedIn(path: string): string[];
  /**
   * Whether some passport names `path` as a reference, the result's own file there or not: the record of a
   * referenced path is one storage carries along on vault events (`hasRecords`), while `usedIn` answers for
   * the panel and leaves out results whose file is gone.
   */
  referenced(path: string): boolean;
}

/**
 * «Undo» of a deleted comment (review RG-1): a removed comment never comes back by its id (tombstone), so
 * its copy is written under a new id with the same text, date, author and "done" mark. Separate from
 * `BubaStorage`, like `CommentDone`: the storage fakes stay as they are.
 */
export interface CommentRestore {
  restoreComment(path: string, comment: FileComment): Promise<FileComment>;
}

/**
 * Editing a comment's text in place (C6): the new text under a new id that `replaces` the old one, the old one
 * removed, its done mark carried over — every line one that older versions already read. Separate from
 * `BubaStorage`, like `CommentDone`.
 */
export interface CommentEdit {
  /** Append one native attachment as a normal edited version; preserves the creation idempotency key. */
  appendCommentFile(
    path: string,
    id: string,
    file: string,
    operationHash: string,
    guard?: JournalGuard,
  ): Promise<FileComment>;
  editComment(
    path: string,
    id: string,
    text: string,
    oid?: string,
    guard?: JournalGuard,
  ): Promise<FileComment>;
  /** Whether this operation left a version, even if it has since been edited or removed. */
  hasCommentEdit?(path: string, oid: string): boolean;
}

/**
 * A file's agent work log (work.ts): notes oldest first, carried with the file like comments. Separate from
 * `BubaStorage`, like `FilePassports`.
 */
export interface FileWork {
  work(path: string): WorkNote[];
  /** Checked before writing (`RangeError`, see `readWorkInput`). */
  addWork(path: string, note: unknown): Promise<WorkNote>;
  /**
   * A note from an inbox request with its id (`inboxWorkId`): a note with that id already in the log is not
   * written again and the existing one is returned; one deleted before is not written again either, and the
   * answer is `null`.
   */
  addInboxWork(path: string, note: unknown, id: string): Promise<WorkNote | null>;
  /** No line is written if the file has no note `id`. */
  removeWork(path: string, id: string): Promise<void>;
}

/** A confirmed batch and its Undo restore individual scores in one guarded journal write. */
export interface FileRatings {
  setFileRatings(ratings: ReadonlyMap<string, Rating>, guard: JournalGuard): Promise<void>;
}

export type StorageEngine = TagStorage &
  FileRatings &
  TagQueries &
  FileLinks &
  FileMarks &
  FolderLooks &
  CommentDone &
  CommentReact &
  CommentRestore &
  CommentEdit &
  FilePassports &
  FileWork &
  StorageEvents;

/**
 * Journal I/O provided by the platform. The contract allows neither rewriting nor deleting a journal, so
 * lines of an unknown schema are never lost on any device.
 */
export interface JournalIO {
  /** Appends to the end of the journal; creates it if missing. A rejecting guard stops the append. */
  append(file: string, text: string, guard?: JournalGuard): Promise<void>;
  readAll(): Promise<{ file: string; text: string }[]>;
}

/** Rejects before the append if the target can no longer be written. */
export type JournalGuard = () => void | Promise<void>;

/** A journal action about a file. The tag is after `normalizeTag`, in its original spelling. */
export type JournalAction =
  | { op: 'tag.add'; path: string; tag: string }
  | { op: 'tag.remove'; path: string; tag: string }
  | { op: 'rating.set'; path: string; rating: Rating }
  /*                                                                                                           */
  | { op: 'mark.set'; path: string; mark: Mark | null }
  /**
   * `by` — written by an agent; older versions read the line without it, as a person's comment. `when` — the
   * comment's own date when it is not the line time: a deleted comment brought back by «Undo» keeps its date
   * (`CommentRestore`); older versions skip the field and date it by the line.
   */
  /**
   * `thread`, `quote`, `files`, `replaces` (C6): the thread it answers, the quoted piece of text, attachments, the
   * comment it is the edit of; older versions skip them and read a comment as before.
   */
  | {
      op: 'comment.add';
      path: string;
      id: string;
      text: string;
      source?: LinearCommentSource;
      by?: CommentAuthor;
      role?: string;
      when?: string;
      thread?: string;
      quote?: string;
      files?: string[];
      replaces?: string;
      restores?: string;
      person?: string;
      kind?: CommentKind;
      verdict?: CommentVerdict;
      ownerWord?: OwnerWord;
      meta?: CommentMeta;
      idem?: string;
    }
  | { op: 'comment.remove'; path: string; id: string }
  /**
   * Comment done flag: lives by `id`, like the `comment.remove` tombstone, so it survives a file move; `path`
   * is the file where it was set. Older versions that do not know the line skip it and never erase it.
   */
  | { op: 'comment.done'; path: string; id: string; done: boolean; doneBy?: string }
  /**
   * A reaction set (`on: true`) or taken off: `id` is the comment's first-version id, `person` who (absent — the
   * device's owner). Older versions skip the line as unknown and never erase it (E8).
   */
  | { op: 'comment.react'; path: string; id: string; emoji: string; on: boolean; person?: string }
  | { op: 'file.move'; path: string; to: string }
  | { op: 'file.seen'; path: string; size: number; mtime: number }
  /** A file's link: `isLinkUrl`, or `null` when removed. */
  | { op: 'link.set'; path: string; url: string | null }
  /** A file's generation passport (`readPassportLine`), or `null` when removed. */
  | { op: 'gen.set'; path: string; gen: Passport | null }
  /** An agent work note (work.ts): kept by `id` like a comment; older versions skip both lines. */
  | { op: 'work.add'; path: string; id: string; text: string; by?: string }
  | { op: 'work.remove'; path: string; id: string };

/**
 * A group, tag, color dialog or folder look setting: the last line in the common line order wins. The group
 * and tag key is `tagKey`, the pinned color key is the color itself, the folder look key is its path
 * (`isFolderPath`). A tag declaration (`declared`) carries its spelling, because the key is lower case and a
 * tag without files would otherwise lose it; `false` means the tag was deleted.
 */
export type MetaAction =
  | { op: 'meta.set'; kind: 'group'; key: string; field: 'exclusive'; value: boolean }
  | { op: 'meta.set'; kind: 'group' | 'tag'; key: string; field: 'color'; value: ColorValue | null }
  | { op: 'meta.set'; kind: 'tag'; key: string; field: 'declared'; value: string | false }
  | { op: 'meta.set'; kind: 'palette'; key: ColorValue; field: 'pinned'; value: boolean }
  | { op: 'meta.set'; kind: 'folder'; key: string; field: 'color'; value: ColorValue | null }
  | { op: 'meta.set'; kind: 'folder'; key: string; field: 'icon'; value: string | null }
  | { op: 'meta.set'; kind: 'folder'; key: string; field: 'cover'; value: string | null }
  | { op: 'meta.set'; kind: 'folder'; key: string; field: 'frame'; value: string | null }
  | { op: 'meta.set'; kind: 'folder'; key: string; field: 'pin'; value: string | null };

/** Line head: `v` schema version, `at` ISO 8601 UTC, `dev` device id. */
interface LineHead {
  v: number;
  at: string;
  dev: string;
}

/** A journal line about a file. */
export type JournalLine = JournalAction & LineHead;

/** A `meta.set` setting line. */
export type MetaLine = MetaAction & LineHead;

/** Any known journal line: about a file, or a setting. */
export type KnownLine = JournalLine | MetaLine;

/** Device id: exactly 8 characters `[a-z0-9]`. */
export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{8}$/.test(value);
}

/**
 * Folder path as a folder look key: like `TFolder.path` after Obsidian's `normalizePath`, non-empty, no `/`
 * at either end and no empty segments. The vault root (`/`) has no look.
 */
export function isFolderPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    !value.startsWith('/') &&
    !value.endsWith('/') &&
    !value.includes('//')
  );
}

/**
 * Device journal for a month: `<data folder>/<device>-<YYYY-MM>.jsonl`, month in UTC. A malformed device id
 * throws: it goes into the file path, and `../` would put the write outside the data folder.
 */
export function journalPath(device: string, date: Date | number): string {
  if (!isDeviceId(device))
    throw new RangeError(`Device id must be 8 characters [a-z0-9], not ${JSON.stringify(device)}`);
  return `${JOURNAL_DIR}/${device}-${new Date(date).toISOString().slice(0, 7)}.jsonl`;
}

/** Edges trimmed, inner whitespace collapsed to one space; empty gives `null`. Case is kept. */
export function normalizeTag(tag: string): string | null {
  return tag.trim().replace(/\s+/g, ' ') || null;
}

/**
 * Tag comparison key, case-insensitive: the spelling of the first record is shown, the journal keeps the
 * original. `toLowerCase` without a locale, so the key is the same on all devices. Empty gives `null`.
 */
export function tagKey(tag: string): string | null {
  return normalizeTag(tag)?.toLowerCase() ?? null;
}
