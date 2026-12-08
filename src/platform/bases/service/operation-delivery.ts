// The signed exchange lends immutable native operations. Neither a persisted op nor its source is a delivery grant.
import { exactCanonicalJson } from '../../../core/link/canonical.ts';
import { OP_BYTES_MAX } from '../../../core/bases/ops/plan.ts';
import { opContextPairs, readOpContext, type OpContext } from '../../../core/link/op-context.ts';
import type { WireOpV2 } from '../../../core/link/op-v2.ts';
import type { SyncAnswer } from '../../../core/link/wire.ts';
import type { DeviceFeatureSession } from './feature-session.ts';

export interface DeviceDelivery {
  readonly token: object;
}
export interface CurrentDeviceDelivery {
  issued: OpContext;
  current(): boolean;
}
const frames = new WeakMap<
  object,
  {
    operations: Map<string, { canonical: string; issued: OpContext }>;
    current: () => boolean;
  }
>();
/** Called by Uploader only after the pinned nonce-bound response and the whole wire envelope were validated. */
export function captureDeviceDelivery(
  answer: SyncAnswer,
  features: DeviceFeatureSession,
): DeviceDelivery | null {
  const current = features.current();
  if (!current || !features.online() || answer.epoch !== current.epoch) return null;
  const contexts = new Map<string, OpContext>();
  for (const raw of answer.opContexts ?? []) {
    const context = readOpContext(raw);
    if (!context || contexts.has(context.oid)) return null;
    contexts.set(context.oid, context);
  }
  const operations = new Map<string, { canonical: string; issued: OpContext }>();
  for (const op of answer.ops) {
    if (op.v !== 2) continue;
    const issued = contexts.get(op.oid),
      canonical = exactCanonicalJson(op, OP_BYTES_MAX);
    if (
      operations.has(op.oid) ||
      !issued ||
      canonical === null ||
      !opContextPairs(issued, op) ||
      issued.space !== current.binding.space ||
      issued.epoch !== current.epoch ||
      issued.recipient !== current.binding.pair
    )
      return null;
    operations.set(op.oid, { canonical, issued });
  }
  const token = Object.freeze({});
  frames.set(token, { operations, current: () => features.online() && features.stillCurrent(current) });
  return Object.freeze({ token });
}

/** Current in-memory delivery only. G0 still verifies the whole operation hash, fresh authority and row CAS. */
export function currentDeviceDelivery(
  ticket: DeviceDelivery | null | undefined,
  op: WireOpV2,
): CurrentDeviceDelivery | null {
  const frame = ticket && frames.get(ticket.token),
    found = frame?.operations.get(op.oid);
  if (!frame || !found || !frame.current() || found.canonical !== exactCanonicalJson(op, OP_BYTES_MAX))
    return null;
  return { issued: structuredClone(found.issued), current: frame.current };
}
