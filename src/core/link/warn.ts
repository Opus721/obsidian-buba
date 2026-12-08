//                                                                                                             
// the «Agents' service» page and a notice. What the device can tell:
//
// - the service has disconnected this device: it refuses the device's pair (`unauthenticated` with `why` `revoked`
//   or `key` — the pair revoked by `pair revoke`, a second press on the setup page, a restore without it); a signed
//                                                                                                     
//   «Disconnected by the service», not «Connected»;
// - the service does not answer: the link is on, the exchange has failed since `failingSince`, no signed answer of the
//   service came since (a signed refusal is an answer), and it has lasted `SILENT_AFTER_MS`;
//                                                                                                             
//   owner should hear of: its daily copy was not made (`copy-missing`, `copy-failed`; the last copy's time is
//   `copy.last.at`, else the `detail.last` of `copy-missing`), its disk is nearly full (`disk-low`), an agent's key
//   ends soon or has ended (`key-expiring`, `key-expired`; the role and the end in `detail`). The service judges
//                                                                                          
//
// `devices-silent` is the agents' to read: this device is one of the devices, and its own silence is the warning
// above. What `/status` holds is read loosely: an answer without these keys (an older service) warns of nothing.
// Pure: no clock, no network, no `obsidian`.

/** How long the exchange fails, with no answer of the service, before the owner is told. */
export const SILENT_AFTER_MS = 15 * 60_000;
/*                                                              */
const COPY_CODES: ReadonlySet<unknown> = new Set(['copy-missing', 'copy-failed']);
/** The reasons of an `unauthenticated` refusal that mean the service no longer knows this device's pair. */
const GONE_WHYS: ReadonlySet<unknown> = new Set(['revoked', 'key']);

export type ServiceWarning =
  /** The service refuses this device's pair since `since` (device ms). */
  | { kind: 'refused'; since: number }
  /** No answer since `since` (device ms). */
  | { kind: 'silent'; since: number }
  /** The copy was not made; `last` — the last one the service names (ms), `null` — none named. */
  | { kind: 'copy'; last: number | null }
  /** The service's disk is nearly full. */
  | { kind: 'disk' }
  /** An agent's key ends (`ends`, ms; `null` — not named) or has ended (`ended`). */
  | { kind: 'key'; role: string; ends: number | null; ended: boolean }
  | { kind: 'pending-closes'; bases: readonly string[] }
  | { kind: 'upload-limited' }
  | { kind: 'vault-binding'; reason: 'other' | 'unreadable' };

export interface WarnInput {
  /** Device ms now. */
  now: number;
  /** The pair's switch. Off — the device asks nothing, so it warns of nothing. */
  on: boolean;
  /** The first failure of the exchange since its last success (device ms); `null` — it works. */
  failingSince: number | null;
  /** The last signed answer of the service (device ms), `0` — none. */
  contactAt: number;
  /** The last signed `/status` answer, `null` — none yet. */
  status: unknown;
  /** The first signed refusal of this device's pair since the last success (device ms); `null` — none. */
  refusedSince?: number | null;
  pendingCloses?: readonly string[];
  uploadLimited?: boolean;
  vaultBinding?: 'other' | 'unreadable' | null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A time of the service: ms or an ISO string; anything else is none. */
function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return v;
  if (typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

/** Whether a refusal of the service (its code and reason) says it no longer knows this device's pair. */
export function pairRefused(error: unknown, why: unknown): boolean {
  return error === 'unauthenticated' && GONE_WHYS.has(why);
}

const warningsOf = (status: unknown): Record<string, unknown>[] =>
  isObject(status) && Array.isArray(status.warnings) ? status.warnings.filter(isObject) : [];

/** What `/status` says of the service's daily copy: `null` — nothing wrong, or nothing said. */
export function statusCopy(status: unknown): { last: number | null } | null {
  const hits = warningsOf(status).filter((w) => COPY_CODES.has(w.code));
  if (!hits.length) return null;
  const s = status as Record<string, unknown>;
  const copy = isObject(s.copy) && isObject(s.copy.last) ? s.copy.last : null;
  const named = hits
    .map((w) => (w.code === 'copy-missing' && isObject(w.detail) ? timeOf(w.detail.last) : null))
    .find((x) => x !== null);
  return { last: (copy ? timeOf(copy.at) : null) ?? named ?? null };
}

/**
 * What `/status` warns the owner of besides the copy: the disk, the agents' keys (one warning a role, an ended key
 * before one that ends; the earliest end of a role named).
 */
export function statusOther(status: unknown): ServiceWarning[] {
  const out: ServiceWarning[] = [];
  const all = warningsOf(status);
  if (all.some((w) => w.code === 'disk-low')) out.push({ kind: 'disk' });
  const keys = new Map<string, { kind: 'key'; role: string; ends: number | null; ended: boolean }>();
  for (const w of all) {
    if (w.code !== 'key-expiring' && w.code !== 'key-expired') continue;
    const detail = isObject(w.detail) ? w.detail : {};
    const role = typeof detail.role === 'string' && detail.role.trim() ? detail.role.trim() : '';
    const ended = w.code === 'key-expired';
    const ends = timeOf(detail.expiresAt);
    const had = keys.get(role);
    if (
      !had ||
      (ended && !had.ended) ||
      (ended === had.ended && ends !== null && (had.ends === null || ends < had.ends))
    )
      keys.set(role, { kind: 'key', role, ends, ended });
  }
  const sorted = [...keys.values()].sort((a, b) =>
    a.ended !== b.ended ? (a.ended ? -1 : 1) : a.role < b.role ? -1 : a.role > b.role ? 1 : 0,
  );
  return [...out, ...sorted];
}

/** The warnings now: the device disconnected (or the silence) first, then what `/status` says. */
export function serviceWarnings(input: WarnInput): ServiceWarning[] {
  if (!input.on) return [];
  const out: ServiceWarning[] = [];
  const refused = input.refusedSince ?? null;
  const since = input.failingSince;
  if (refused !== null) out.push({ kind: 'refused', since: refused });
  else if (since !== null && input.contactAt < since && input.now - since >= SILENT_AFTER_MS)
    out.push({ kind: 'silent', since });
  if (input.vaultBinding) return [{ kind: 'vault-binding', reason: input.vaultBinding }];
  if (input.pendingCloses?.length) out.push({ kind: 'pending-closes', bases: input.pendingCloses });
  if (input.uploadLimited) out.push({ kind: 'upload-limited' });
  const copy = statusCopy(input.status);
  if (copy) out.push({ kind: 'copy', last: copy.last });
  out.push(...statusOther(input.status));
  return out;
}

/** One warning apart from its times: a key's role and whether it ended name it. */
export function warningId(w: ServiceWarning): string {
  if (w.kind === 'vault-binding') return w.kind + ':' + w.reason;
  return w.kind === 'key' ? `key:${w.ended ? 'ended' : 'ends'}:${w.role}` : w.kind;
}

/** What the warnings are, apart from their times: a change of it draws the settings page again. */
export function warningsKey(warnings: readonly ServiceWarning[]): string {
  return warnings
    .map((warning) =>
      warning.kind === 'pending-closes' ? JSON.stringify(warning.bases) : warningId(warning),
    )
    .join(',');
}
