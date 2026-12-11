//                                                                                                                   
// the fields next to it. One refusal carries two codes — the operation's, which the service answers, and the
// command's (`src/core/cli/answer.ts`), which `buba:*` has answered so far and goes on answering. A refusal never
// carries a key or the text of a page. No `obsidian` import.
import { CliError, ERRORS, type ErrorCode, type Fields } from '../../cli/answer.ts';

/*                                                                                                 */
export const OPS_CODES = [
  'unauthenticated',
  'key-expired',
  'forbidden',
  'not-found',
  'validation',
  'stale',
  'taken',
  'text-anchor',
  'secret-like',
  'too-large',
  'not-author',
  'idem-mismatch',
  'idem-unverified',
  'rate-limit',
  'unavailable',
  'ambiguous',
  'cancelled',
  'not-tracker',
  'too-long',
  'read-only',
  'locked',
  'base-busy',
] as const;
export type OpsCode = (typeof OPS_CODES)[number];

/** The operation's code of a command's code: what is not found, what does not pass the checks, the rest as it was. */
const FROM_CLI: Partial<Record<ErrorCode, OpsCode>> = {
  'no-base': 'not-found',
  'no-row': 'not-found',
  'no-field': 'not-found',
  'not-found': 'not-found',
  'no-comment': 'not-found',
  'no-thread': 'not-found',
  'bad-query': 'validation',
  'bad-json': 'validation',
  'bad-value': 'validation',
  'bad-text': 'validation',
  'unknown-flag': 'validation',
  'too-many': 'validation',
  'too-large': 'too-large',
  'too-long': 'too-long',
  ambiguous: 'ambiguous',
  cancelled: 'cancelled',
  'not-tracker': 'not-tracker',
  'read-only': 'read-only',
  locked: 'locked',
  'base-busy': 'base-busy',
};

/** The command's code of an operation's code it has no word for. */
const TO_CLI: Partial<Record<OpsCode, ErrorCode>> = {
  'not-found': 'not-found',
  validation: 'bad-query',
  'too-large': 'too-large',
};

/** Messages of the codes the commands have no word for. */
const MESSAGES: Partial<Record<OpsCode, string>> = {
  unauthenticated: 'The call is not signed by a known key',
  'key-expired': 'The key has expired',
  forbidden: 'The key may not do this',
  validation: 'The input is refused',
  stale: 'The row changed after the version given',
  taken: 'The task is in work by another role',
  'text-anchor': 'The piece of text is not in the page exactly once',
  'secret-like': 'The text looks like a key',
  'not-author': 'Only its author edits a comment',
  'idem-mismatch': 'The operation key was used with another input',
  'rate-limit': 'Too many calls',
  unavailable: 'The service cannot answer now',
};

/** A refused operation: `code` — the operation's, `cli` — the command's, `data` — fields next to the error. */
export class OpsError extends Error {
  readonly code: OpsCode;
  readonly cli: ErrorCode;
  readonly data: Fields | undefined;

  constructor(code: OpsCode, detail?: string, data?: Fields, cli?: ErrorCode) {
    const base = MESSAGES[code] ?? ERRORS[(cli ?? TO_CLI[code] ?? code) as ErrorCode] ?? code;
    super(detail === undefined ? base : `${base}: ${detail}`);
    this.name = 'OpsError';
    this.code = code;
    this.cli = cli ?? TO_CLI[code] ?? ((code in ERRORS ? code : 'bad-query') as ErrorCode);
    this.data = data;
  }
}

/** A refusal of the operations' own. */
export const refuse = (code: OpsCode, detail?: string, data?: Fields): OpsError =>
  new OpsError(code, detail, data);

/** A command's refusal (the value checks it shares with the operations) as the operation's: the message stays. */
export function fromCli(error: CliError): OpsError {
  const out = new OpsError(FROM_CLI[error.code] ?? 'validation', undefined, error.data, error.code);
  out.message = error.message;
  return out;
}

/** What an operation throws, as a refusal: a command's refusal turned into one; anything else is no refusal. */
export function asRefusal(error: unknown): unknown {
  return error instanceof CliError ? fromCli(error) : error;
}

/*                                                                                                    */
export function toCli(error: OpsError): CliError {
  const out = new CliError(error.cli, undefined, error.data);
  out.message = error.message;
  return out;
}
