// Answer of Buba agent commands: always one JSON naming the vault where the action ran, either
// `{"ok":true,"vault",…data}` or `{"ok":false,"vault","error":{"code","message"},…data}`. The
// error envelope follows the Google JSON Style Guide
// (https://google.github.io/styleguide/jsoncstyleguide.xml#error). No `obsidian` import.

/**
 * Error codes of the whole commands module, kept in one place: commands take codes from here and never edit
 * it. The text starts `message`; the command appends the detail (path, flag, number) after a colon.
 */
export const ERRORS = {
  'bad-format': 'Answer format must be json',
  'unknown-flag': 'Unknown flag',
  'bad-path': 'Path must start at the vault root: no "\\", "." or "..", no empty parts, no drive',
  'in-buba': 'The Buba data folder is closed to commands',
  'not-found': 'No such file or folder',
  'not-a-file': 'This is a folder, a file is needed',
  'not-a-folder': 'This is a file, a folder is needed',
  'bad-paths': 'Paths need exactly one of the flags: path=<path> or paths=<non-empty JSON array of strings>',
  'bad-query': 'Invalid combination of flags',
  'bad-tag': 'Tag is empty',
  'bad-rating': 'Rating must be a whole number from 0 to 5',
  'bad-text': 'Text is empty',
  'too-long': 'Text is too long',
  'no-comment': 'The file has no comment with this id',
  'no-thread': 'The file has no open thread with this id',
  'bad-mark': 'Mark must be one of red, orange, yellow, green, blue, purple, grey or none',
  'no-work': 'The file has no work note with this id',
  'bad-work': 'The work note is refused',
  'not-a-canvas': 'This is not a .canvas board',
  'too-many': 'Too many cards in one call',
  'not-folder-or-canvas': 'Only a folder or a .canvas board can be opened',
  'not-applied': "Obsidian didn't open what was asked",
  'no-storage': "Storage of tags, ratings and comments didn't open",
  'no-trash': 'The vault deletes files for good; commands delete only to a trash',
  'bad-json': 'Not a JSON object',
  invalid: 'The passport is refused',
  'too-large': 'The passport is too large',
  'ref-not-found': 'References are not in the vault; save them as vault files first',
  'not-in-inbox': 'The request must be a .json or .json.tmp file directly in __buba-data/inbox',
  'no-base': 'No such base',
  'no-row': 'No such row',
  'no-field': 'The base has no such field',
  ambiguous: 'More than one matches',
  'bad-value': 'The value does not fit the field',
  'read-only': 'The field is not written by commands',
  'not-tracker': 'The base has no tracker field for this, as a Tasks base has',
  cancelled: 'The task is cancelled',
  'base-busy': 'The base is being moved from the prototype; try again after it finishes',
  locked: 'The base is locked: commands do not change it',
  //                                                                                                    
  forbidden: 'The role may not do this',
  stale: 'The row changed after the version given',
  taken: 'The task is in work by another role',
  'text-anchor': 'The piece of text is not in the page exactly once',
  'secret-like': 'The text looks like a key',
  'not-author': 'Only its author edits a comment',
  'idem-mismatch': 'The operation key was used with another input',
  'idem-unverified':
    'This operation key was used before. The original input is unavailable. Check the existing change before sending another request.',
  internal: 'Internal Buba error',
} as const;

export type ErrorCode = keyof typeof ERRORS;

/** Answer data: fields next to `ok` and `vault`. */
export type Fields = Record<string, unknown>;

/** Command failure with an `ERRORS` code; `data` holds fields next to `error` (e.g. what opened instead). */
export class CliError extends Error {
  readonly code: ErrorCode;
  readonly data: Fields | undefined;

  constructor(code: ErrorCode, detail?: string, data?: Fields) {
    super(detail === undefined ? ERRORS[code] : `${ERRORS[code]}: ${detail}`);
    this.name = 'CliError';
    this.code = code;
    this.data = data;
  }
}

/** The same refusal with more fields next to `error` (e.g. that the vault was still being indexed). */
export function withFields(error: CliError, data: Fields): CliError {
  const out = new CliError(error.code, undefined, { ...error.data, ...data });
  out.message = error.message;
  return out;
}

/** Success: `ok` and `vault` come first and data fields cannot override them. */
export function answer(vault: string, data: Fields = {}): string {
  return asciiJson(Object.assign({ ok: true, vault }, data, { ok: true, vault }));
}

/** Failure: `ok: false`, the vault, `error` with code and message; data fields cannot override them. */
export function refusal(vault: string, code: ErrorCode, message: string, data: Fields = {}): string {
  const error = { code, message };
  return asciiJson(Object.assign({ ok: false, vault, error }, data, { ok: false, vault, error }));
}

/**
 * One-line JSON of printable ASCII only: every character above 0x7E becomes `\uXXXX`, a surrogate pair two of
 * them, like Python's `json.dumps(ensure_ascii=True)`. The answer reads the same under any terminal code
 * page; `JSON.stringify` already escapes newlines inside values.
 */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-￿]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
