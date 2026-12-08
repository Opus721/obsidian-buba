//                                                                                                             
// written in the note itself. The file's own dates are not used — Sync and copying change them, and two
// devices would write two different files. Without a date the time is unknown: nothing is written, and an id
// that needs a time is seeded with SEED_TIME.

import type { Frontmatter } from './row.ts';

/**
 * Time of what has no date of its own: ids of such rows and bases are seeded with it — never the time of the
 * migration or adoption, so two devices write byte-identical files (review 2A, N6). It is not a creation time:
 * `buba-created` and the base's `created` are left out instead (review 3, D2).
 */
export const SEED_TIME = 0;

/** Frontmatter keys a creation date may be under (Notion export, Obsidian templates, the module's own). */
const CREATED_KEYS = new Set([
  'buba-created',
  'created',
  'created time',
  'created_time',
  'created at',
  'creation date',
  'date created',
  '\u0434\u0430\u0442\u0430 \u0441\u043e\u0437\u0434\u0430\u043d\u0438\u044f', //                
  '\u0441\u043e\u0437\u0434\u0430\u043d\u043e', //          
  '\u0441\u043e\u0437\u0434\u0430\u043d', //         
]);

/** A creation time from a written date (`2024-05-01`, `2024-05-01T10:20`, ISO); `null` for none or SEED_TIME. */
export function knownTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?/.exec(
    value.trim(),
  );
  if (!m) return null;
  const ms = Date.UTC(
    +m[1]!,
    +m[2]! - 1,
    +m[3]!,
    +(m[4] ?? 0),
    +(m[5] ?? 0),
    +(m[6] ?? 0),
    +(m[7] ?? '0').padEnd(3, '0'),
  );
  return Number.isFinite(ms) && ms !== SEED_TIME ? ms : null;
}

/** Creation time written in a note (`created: 2024-05-01`), milliseconds; `null` when there is none. */
export function createdOf(frontmatter: Frontmatter): number | null {
  for (const [key, value] of Object.entries(frontmatter)) {
    if (!CREATED_KEYS.has(key.trim().toLowerCase())) continue;
    const ms = knownTime(value);
    if (ms !== null) return ms;
  }
  return null;
}

/**
 * `buba-created` holding SEED_TIME (1970-01-01), as the migration of review round 2A wrote for rows without a
 * date: it means "unknown" and is removed, so no view shows or sorts 1970 (review 3, D2).
 */
export function seedCreated(value: unknown): boolean {
  return typeof value === 'string' && Date.parse(value) === SEED_TIME;
}
