// Fresh paired-device evidence for restoring one existing local image relation. No paths or image bytes.
import { isLogTime } from '../bases/log/value.ts';
import { mediaWireId as id, mediaWireObject as object } from './media-wire.ts';
import { sha256Hex } from './sign.ts';
import { stableJson } from './canonical.ts';
import type { WireRow } from './wire.ts';
export const MEDIA_BINDINGS_MAX = 1;
export const MEDIA_BINDING_BYTES_MAX = 2048;
export interface MediaRebindWitness {
  v: 1;
  base: string;
  row: string;
  slot: string;
  mediaId: string;
  sha256: string;
  epoch: string;
  consentAt: string;
  targetRevision: string;
}
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function mediaBindingSlot(slot: unknown): 'field' | 'comment' | 'inline' | null {
  if (typeof slot !== 'string') return null;
  if (slot.startsWith('field:') && id(slot.slice(6))) return 'field';
  if (slot.startsWith('comment:') && id(slot.slice(8))) return 'comment';
  return /^inline:[a-f0-9]{64}$/.test(slot) ? 'inline' : null;
}
export function readMediaRebindWitness(raw: unknown): MediaRebindWitness | null {
  if (
    !object(raw) ||
    Object.keys(raw).length !== 9 ||
    raw.v !== 1 ||
    !['base', 'row', 'mediaId', 'epoch'].every((key) => id(raw[key])) ||
    !mediaBindingSlot(raw.slot) ||
    !hash(raw.sha256) ||
    !hash(raw.targetRevision) ||
    !isLogTime(raw.consentAt) ||
    (typeof raw.slot === 'string' && raw.slot.startsWith('inline:') && raw.slot.slice(7) !== raw.sha256)
  )
    return null;
  return new TextEncoder().encode(JSON.stringify(raw)).length <= MEDIA_BINDING_BYTES_MAX
    ? (structuredClone(raw) as unknown as MediaRebindWitness)
    : null;
}
export function readMediaBindings(raw: unknown): MediaRebindWitness[] | null {
  if (!Array.isArray(raw) || raw.length > MEDIA_BINDINGS_MAX) return null;
  const result: MediaRebindWitness[] = [];
  for (const value of raw) {
    const item = readMediaRebindWitness(value);
    if (!item) return null;
    result.push(item);
  }
  return result;
}
/** Same already-permitted wire projection on device/server. This is a target revision, never proof of local bytes. */
export async function mediaTargetRevision(
  scope: { base: string; row: string; slot: string },
  snapshot: WireRow,
  comment?: { id: string; first: string; print: string },
): Promise<string | null> {
  const kind = mediaBindingSlot(scope.slot);
  if (!kind || !id(scope.base) || !id(scope.row) || snapshot.row !== scope.row || snapshot.deleted)
    return null;
  let target: unknown;
  if (kind === 'field') {
    const value = snapshot.values[scope.slot.slice(6)];
    if (
      !Array.isArray(value) ||
      !value.length ||
      value.some((part) => typeof part !== 'string' || part.startsWith('buba-image:'))
    )
      return null;
    target = { kind, value };
  } else if (kind === 'comment') {
    if (
      !comment ||
      comment.first !== scope.slot.slice(8) ||
      !snapshot.talk.some(([id, print]) => id === comment.id && print === comment.print)
    )
      return null;
    target = { kind, ...comment };
  } else {
    if (!snapshot.text.hash || !Number.isSafeInteger(snapshot.text.length) || snapshot.text.length <= 0)
      return null;
    target = { kind, text: snapshot.text };
  }
  return sha256Hex(stableJson({ v: 1, base: scope.base, row: scope.row, slot: scope.slot, target }));
}
