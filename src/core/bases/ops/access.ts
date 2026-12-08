//                                                                                                                   
// `reviewer` gives a review's verdict; no role writes under the owner's name or edits a comment not its own. A base
// being moved from the prototype, locked by the owner or written by a newer Buba is not written, as the commands
// refused before (`src/cli/bases-run.ts`). What no role can do at all — delete, change a schema, open a base to
// agents, accept a task — has no operation. No `obsidian` import.
import { newerBaseVersion, type BaseInfo } from '../base.ts';
import { baseRefusal, type BaseAction } from '../access.ts';
import { sameName } from '../people.ts';
import { isWord } from '../words.ts';
import { strings as roleWords } from '../../i18n/dict/bases-roles.ts';
import { noteKey, propName } from '../fields.ts';
import { newerField, type FieldSchema } from '../fields.ts';
import { CliError } from '../../cli/answer.ts';
import type { FileComment } from '../../storage/types.ts';
import { historicalComment } from '../../storage/comment-source.ts';
import { fromCli, refuse } from './errors.ts';
import type { OpsCaller } from './types.ts';
import type { OpsWorld } from './world.ts';

/** The role that only reads (scripts, summaries). */
export const READER = 'reader';
/** The role whose comment may be a review's verdict. */
export const REVIEWER = 'reviewer';
/** The name of an agent that named no role, as the commands sign it. */
export const AGENT = 'Agent';
/** Internal service principal only; never a caller/key role or a public `as=` value. */
export const GITHUB_SYSTEM_ROLE = 'github';
export type SystemRole = typeof GITHUB_SYSTEM_ROLE;

/**
 * A role as it is compared: the service's key says `builder`, a command's `as=` may say `Builder`; «Agent» in any
 * language is no role at all.
 */
const roleWord = (role: string | null | undefined): string | null => {
  const word = role?.trim().toLocaleLowerCase() || null;
  return word && isWord('tplAgent', word) ? null : word;
};

/** The name a caller writes under: its role, else «Agent». */
export const authorName = (caller: OpsCaller): string => caller.role?.trim() || AGENT;

/* 
                                                                                                                     
                                    
 */
export function mayWrite(world: OpsWorld, caller: OpsCaller): void {
  if (roleWord(caller.role) === GITHUB_SYSTEM_ROLE)
    throw refuse('forbidden', 'the github role is internal to the service');
  if (roleWord(caller.role) === READER) throw refuse('forbidden', 'the role reader only reads');
  const me = world.people().find((p) => p.me);
  if (caller.role && me && sameName(caller.role, me.name))
    throw refuse(
      'validation',
      `${caller.role} names the vault's owner, not an agent's role; write as your own role`,
    );
}

/*                                                              */
export function mayGiveVerdict(caller: OpsCaller): void {
  if (roleWord(caller.role) !== REVIEWER) throw refuse('forbidden', 'only the role reviewer gives a verdict');
}

/** Whether a base was written by a newer Buba: its file or a field's in a format this build does not know. */
export function newerBase(info: BaseInfo, fields: readonly FieldSchema[]): boolean {
  return newerBaseVersion(info) || fields.some((f) => newerField(f) || !!f.rawType);
}

/**
 * A base whose rows an operation changes: not one being moved from the prototype (its rows are still coming), not
 * one written by a newer Buba (read-only here), not one the owner locked — what the commands' `#editable` refused.
 */
export function writableBase(
  info: BaseInfo,
  fields: readonly FieldSchema[],
  action: BaseAction = 'row-write',
): void {
  if (info.migrating) throw fromCli(new CliError('base-busy', info.name));
  const refusal = baseRefusal(info, action, newerBase(info, fields));
  if (refusal === 'newer-format')
    throw fromCli(
      new CliError(
        'read-only',
        `the format of base «${info.name}» could not be verified as safe to edit. A newer Buba may have saved it.`,
      ),
    );
  if (refusal)
    throw fromCli(
      new CliError('locked', `the base «${info.name}» is locked by the owner (its menu › Unlock)`),
    );
}

/** A comment the caller wrote: an agent's, signed with the caller's role (none — «Agent»). */
export function ownComment(caller: OpsCaller, comment: FileComment): void {
  const mine =
    !historicalComment(comment) && comment.by === 'agent' && roleWord(comment.role) === roleWord(caller.role);
  if (!mine) throw refuse('not-author', comment.first ?? comment.id);
}

/** Existing development properties, resolved without choosing the first ambiguous translated label. */
export function githubDevelopmentFields(fields: readonly FieldSchema[]): {
  pr: FieldSchema | null;
  branch: FieldSchema | null;
} {
  const find = (part: 'rolePr' | 'roleBranch', type: 'url' | 'text') => {
    const names = new Set(
      Object.values(roleWords).flatMap((dictionary) => {
        const name = (dictionary as Record<string, unknown>)[part];
        return typeof name === 'string' ? [name.toLocaleLowerCase()] : [];
      }),
    );
    const found = fields.filter(
      (field) =>
        !field.archived &&
        [field.label, propName(field.prop), noteKey(field.prop)].some(
          (value) => !!value && names.has(value.toLocaleLowerCase()),
        ),
    );
    return found.length === 1 &&
      found[0]!.type === type &&
      !found[0]!.rawType &&
      (type !== 'url' || found[0]!.many === true)
      ? found[0]!
      : null;
  };
  return { pr: find('rolePr', 'url'), branch: find('roleBranch', 'text') };
}
