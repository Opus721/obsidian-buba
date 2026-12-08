// Local transport barriers, rebuilt from original durable history on every pass. They deny progress; they never
// establish proof trust, create a receipt, or travel on the wire. Unknown scope holds the whole base.
import { isWireId, partKey, wireLogLineProjection, type LinkSight, type WirePartRef } from './wire.ts';
import { utf8Length } from '../bases/log/parts.ts';

export interface HeldBarrier {
  base: string;
  row?: string;
  /** Local projection hold; this row has no outgoing snapshot, including its page text. */
  reason?: 'inline-uri-projection';
  oid?: string;
  part?: string;
  offset?: number;
}

export function heldFor(barriers: readonly HeldBarrier[], base: string, row?: string, oid?: string): boolean {
  return barriers.some(
    (hold) =>
      hold.base === base && (!hold.row || !row || hold.row === row || (!!hold.oid && hold.oid === oid)),
  );
}

/** Affected rows are held as a whole: ACKs have acknowledgement time, not the operation's causal order. */
export function historyHolds(
  base: string,
  parts: readonly { text: string; ref?: WirePartRef }[],
  sight: LinkSight,
): HeldBarrier[] {
  const holds: HeldBarrier[] = [];
  for (const part of parts) {
    let offset = 0;
    for (const text of part.text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      if (!text) continue;
      if (wireLogLineProjection(text, sight).kind === 'held') {
        let raw: Record<string, unknown> = {};
        try {
          raw = JSON.parse(text) as Record<string, unknown>;
        } catch {
          /* no scope: base-wide hold */
        }
        holds.push({
          base,
          ...(isWireId(raw.row) ? { row: raw.row } : {}),
          ...(isWireId(raw.oid) ? { oid: raw.oid } : {}),
          ...(part.ref ? { part: partKey(part.ref), offset } : {}),
        });
      }
      offset += utf8Length(text);
    }
  }
  return holds;
}

/** No later op.skip / oid-bearing record may imply confirmation past a locally held row. */
export function heldConfirmation(text: string, base: string, barriers: readonly HeldBarrier[]): boolean {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return (
      Object.hasOwn(raw, 'oid') &&
      heldFor(
        barriers,
        base,
        isWireId(raw.row) ? raw.row : undefined,
        isWireId(raw.oid) ? raw.oid : undefined,
      )
    );
  } catch {
    return false;
  }
}
