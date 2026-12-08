//                                                                                                                     
//                                                                                                       
// (`replica.ts`) — a snapshot, a comment, a page text, a confirmation go into the state in the shape they came in, a
// chunk of a part with its offsets, the schema and the people with the request's time. Closed bases and the pages of
// fingerprints are the service's to act on: they are handed back beside. And the plan of a call made on the service
// as the operation that goes down (`opOf`). No `obsidian`, no `node:*`.
import { parseBase } from '../bases/base.ts';
import { parseField, type FieldSchema } from '../bases/fields.ts';
import type { OpsPlan } from '../bases/ops/plan.ts';
import type { Person, PersonKind } from '../bases/people.ts';
import type { RowApply } from './apply.ts';
import type { Sent } from './replica.ts';
import {
  partKey,
  type SyncRequest,
  type WireAck,
  type WireOp,
  type WirePerson,
  type WirePrints,
} from './wire.ts';

/** A request as the service takes it in: the things in the order the state receives them, and the rest. */
export interface RequestIn {
  items: Sent[];
  /** Bases closed to agents again: the service drops them (`Replica.drop`). */
  closed: string[];
  /** Pages of row fingerprints, by base: the service compares them with its own and asks for fresh snapshots. */
  prints: { base: string; pages: WirePrints[] }[];
}

/** A person as the state keeps one: the people of a request carry no color, which the agents never see. */
function person(p: WirePerson): Person {
  return {
    id: p.id,
    name: p.name,
    color: 'gray',
    kind: p.kind as PersonKind,
    ...(p.me ? { me: true as const } : {}),
  };
}

/**
 * What the service's state receives of a request (checked by `readSyncRequest`), in this order: each base's schema,
 * its log, its page texts and comments, its snapshots; then the people and the confirmations. A schema that does not
 * read as a base is left out (the device sends it again when it changes).
 */
export function requestIn(request: SyncRequest): RequestIn {
  const out: RequestIn = { items: [], closed: [], prints: [] };
  for (const base of request.bases) {
    if ('closed' in base) {
      out.closed.push(base.base);
      continue;
    }
    if (base.schema) {
      const info = parseBase(base.schema.base);
      const fields = base.schema.fields.map((f) => parseField(f)).filter((f): f is FieldSchema => f !== null);
      if (info && info.id === base.base)
        out.items.push({
          k: 'schema',
          base: base.base,
          at: request.at,
          info,
          fields,
          rawWireSchema: structuredClone({ base: base.schema.base, fields: base.schema.fields }),
        });
    }
    for (const chunk of base.log ?? [])
      out.items.push({
        k: 'log',
        base: base.base,
        part: partKey(chunk),
        from: chunk.at,
        to: chunk.to,
        text: chunk.text,
      });
    for (const text of base.texts ?? [])
      out.items.push({ k: 'text', base: base.base, hash: text.hash, body: text.body });
    for (const c of base.comments ?? [])
      out.items.push({ k: 'comment', base: base.base, row: c.row, comment: c.comment });
    for (const row of base.rows ?? []) out.items.push({ k: 'snapshot', base: base.base, ...row });
    if (base.prints?.length) out.prints.push({ base: base.base, pages: base.prints });
  }
  if (request.people) out.items.push({ k: 'people', at: request.at, list: request.people.map(person) });
  for (const ack of request.acks ?? []) out.items.push({ k: 'ack', ...ack });
  return out;
}

/* 
                                                                                                                      
                                                                                                                     
                                                                                
 */
export function rowAcks(out: Pick<RowApply, 'base' | 'row' | 'acks'>, at: string): WireAck[] {
  return out.acks.map((a) => ({
    oid: a.oid,
    base: out.base,
    row: out.row,
    at,
    ...(a.skip?.length ? { skip: a.skip.map((s) => ({ ...(s.f ? { f: s.f } : {}), why: s.why })) } : {}),
    ...(a.again ? { again: true as const } : {}),
  }));
}

/* 
                                                                                                                   
                                                                                                                    
                                                          
 */
export function opOf(plan: OpsPlan, at: string, by?: string): WireOp {
  return {
    v: plan.v,
    oid: plan.oid,
    at,
    role: plan.role ?? 'agent',
    ...(by ? { by } : {}),
    base: plan.base,
    row: plan.row,
    do: plan.do,
    ...(plan.repeat ? { repeat: plan.repeat } : {}),
  };
}
