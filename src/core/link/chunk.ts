//                                                                                                                     
// marks it resumes from. A mark is, for each part of a base's log, how many bytes of it the service confirmed — the
// `have` of its last answer, never what the device merely sent. Each send starts from the marks, so a send cut
// anywhere loses nothing (what did not arrive goes again) and repeats nothing (the service takes only bytes after what
// it holds, `takePart`). A log line is never cut: a chunk is whole lines, and a part's last line without its newline
// yet waits for it. Each known line goes written again with its links as they may go, a line this build does not know
//                                                                                                             
// `obsidian`, no `node:*`.
import { asciiJson } from '../cli/answer.ts';
import { textHash } from '../bases/ids.ts';
import { CLIP_HEAD } from '../bases/log/line.ts';
import { utf8Length } from '../bases/log/parts.ts';
import { heldConfirmation, heldFor, historyHolds, type HeldBarrier } from './held.ts';
import { readImageApplication, IMAGE_APPLICATIONS_MAX, type ImageApplication } from './image-application.ts';
import {
  partKey,
  wireLogLineProjection,
  SYNC_RECEIPT_BUDGET,
  WIRE_MAX,
  WIRE_VERSION,
  type SyncAnswer,
  type SyncRequest,
  type LinkSight,
  type WireAck,
  type WireOp,
  type WirePartChunk,
  type WirePartRef,
  type WirePerson,
  type WirePrints,
  type WireRow,
  type WireRowComment,
  type WireSchema,
  type WireText,
  type WireValue,
} from './wire.ts';

/** By base id, by part key (`partKey`): the bytes of the part the service confirmed. Plain JSON, kept by the device. */
export type SendMarks = Record<string, Record<string, number>>;

/* 
                                                                                                                     
                                                                                                                  
                                                                                                                 
                                      
 */
export function marksFromAnswer(marks: SendMarks, answer: Pick<SyncAnswer, 'have'>): SendMarks {
  const out: SendMarks = {};
  for (const [base, parts] of Object.entries(marks)) out[base] = { ...parts };
  for (const { base, parts, partial } of answer.have) {
    const into: Record<string, number> = partial ? { ...out[base] } : {};
    for (const part of parts) into[partKey(part)] = part.size;
    out[base] = into;
  }
  return out;
}

/** A part of a base's log as the device has it: any device's part that lies in the base's `log/` folder. */
export interface LocalPart {
  ref: WirePartRef;
  text: string;
}

export type Unsent =
  /** The whole lines after byte `at`; none when the service holds them all, or more than this copy has yet. */
  | { at: number; lines: string[] }
  /** The mark falls inside a line of this copy: the part is not the one the service holds. Nothing of it goes. */
  | { mismatch: true };

/**
 * The lines of a part the service has not confirmed: from byte `mark` (UTF-8, as on disk) to the last newline. A copy
 * shorter than the mark — another device's part that Sync has not brought whole yet — has nothing to send.
 */
export function unsentLines(text: string, mark: number): Unsent {
  const lines: string[] = [];
  let pos = 0;
  let start = 0;
  for (;;) {
    const end = text.indexOf('\n', start);
    if (end < 0) break;
    const line = text.slice(start, end + 1);
    if (pos >= mark) lines.push(line);
    else if (pos + utf8Length(line) > mark) return { mismatch: true };
    pos += utf8Length(line);
    start = end + 1;
  }
  return { at: mark, lines };
}

/** One open base's share of a send. */
export interface SyncOpenInput {
  base: string;
  open: true;
  /** When a person opened it (the record of the switch): goes with every entry of the base (`switchAt`). */
  switchAt?: string;
  /** When it changed since the service took it (`wireSchema`). */
  schema?: WireSchema;
  policy?: Record<string, unknown>;
  parts?: readonly LocalPart[];
  /** Original complete local history, including confirmed parts, used only for transport barriers. Never sent. */
  history?: readonly LocalPart[];
  rows?: readonly WireRow[];
  texts?: readonly WireText[];
  /** Comments the service asked for (`want.comments`), or of rows it has not seen. */
  comments?: readonly WireRowComment[];
  prints?: readonly WirePrints[];
}

/** A base closed to agents: only its id goes, so the service drops what it holds of it. */
export interface SyncClosedInput {
  base: string;
  open: false;
  /** When a person closed it (the record of the switch). */
  switchAt?: string;
}

export type SyncBaseInput = SyncOpenInput | SyncClosedInput;

/** Everything a device has to send now. */
export interface SyncInput {
  /** The device's id in the logs. */
  dev: string;
  /** The device's clock when it read what it sends. */
  at: string;
  /** Where a link leads (`LinkSight`): the log's lines go with their links as they may go. */
  sight: LinkSight;
  capabilities?: readonly string[];
  /** Barriers from the same round's normal history, also applied to separately packed report requests. */
  barriers?: readonly HeldBarrier[];
  /** The device takes operations now. */
  take?: boolean;
  partialHave?: true;
  seen?: SyncRequest['seen'];
  acks?: readonly WireAck[];
  imageApplications?: readonly ImageApplication[];
  people?: readonly WirePerson[];
  bases: readonly SyncBaseInput[];
}

/** Something that does not fit an empty request: it stays on the device, the caller says so. */
export interface Oversize {
  base: string | null;
  what:
    | 'ack'
    | 'image-application'
    | 'person'
    | 'schema'
    | 'policy'
    | 'line'
    | 'row'
    | 'text'
    | 'comment'
    | 'prints';
  /** The ack's operation, the person, the part (`partKey`), the row, the text's fingerprint, the comment's id. */
  id: string;
}

export interface Packed {
  /** In the order they go; at least one, so a device with nothing new still gets its operations. */
  requests: SyncRequest[];
  oversize: Oversize[];
  /** Parts whose mark falls inside a line here (`unsentLines`): none of their bytes went. */
  mismatch: { base: string; part: string }[];
  /** Proof-bearing or future lines that cannot go safely. Retry after availability changes, not in a send loop. */
  held: { base: string; part: string; at: number; reason: string }[];
  barriers: HeldBarrier[];
}

const bytes = (value: unknown): number => utf8Length(JSON.stringify(value));
/** Bytes a string adds inside a JSON string: escaping is per character, so a text's cost is the sum of its lines'. */
const inner = (text: string): number => bytes(text) - 2;

type BaseKey = 'log' | 'rows' | 'texts' | 'comments' | 'prints';

/** One request being filled, its size known exactly at every step. */
class Filling {
  readonly request: SyncRequest;
  size: number;
  #receipt = 0;
  readonly #bases = new Map<string, Record<string, unknown>>();
  readonly #limit: number;
  /** By base: when a person opened or closed it, as its every entry carries it. */
  readonly #said: ReadonlyMap<string, string>;
  readonly #policies: ReadonlyMap<string, Record<string, unknown>>;
  empty = true;

  constructor(input: SyncInput, limit: number, said: ReadonlyMap<string, string>) {
    const { dev, at, take, partialHave, seen, capabilities } = input;
    this.request = {
      v: WIRE_VERSION,
      dev,
      at,
      bases: [],
      ...(take ? { take: true as const } : {}),
      ...(partialHave ? { partialHave } : {}),
      ...(seen ? { seen } : {}),
      ...(capabilities ? { capabilities: [...capabilities] } : {}),
    };
    this.size = bytes(this.request);
    this.#limit = limit;
    this.#said = said;
    this.#policies = new Map(
      input.bases.flatMap((base) => (base.open && base.policy ? [[base.base, base.policy] as const] : [])),
    );
  }

  /** What an entry of the base starts with: its id, and when a person opened it. */
  #head(base: string): Record<string, unknown> {
    const at = this.#said.get(base);
    const policy = this.#policies.get(base);
    return { base, ...(at === undefined ? {} : { switchAt: at }), ...(policy ? { policy } : {}) };
  }

  get room(): number {
    return this.#limit - this.size;
  }

  canReceipt(cost: number): boolean {
    return !this.request.partialHave || this.#receipt + cost <= SYNC_RECEIPT_BUDGET;
  }

  receiptBase(base: string): number {
    return this.#bases.has(base)
      ? 0
      : asciiJson(base).length +
          100 +
          (this.#policies.has(base)
            ? asciiJson({
                base,
                at: '9999-12-31T23:59:59.999Z',
                digest: 'f'.repeat(64),
                images: false,
                epoch: 'x'.repeat(200),
              }).length + 1
            : 0);
  }

  receiptPart(part: WirePartRef): number {
    return (
      asciiJson({ dev: part.dev, month: part.month, n: part.n, size: Number.MAX_SAFE_INTEGER }).length + 1
    );
  }

  /** Bytes a new item of a top level list adds. */
  costTop(key: 'acks' | 'people' | 'imageApplications', item: unknown): number {
    const list = this.request[key];
    return bytes(item) + (list ? 1 : bytes(key) + 4);
  }

  addTop(key: 'acks' | 'people' | 'imageApplications', item: WireAck | WirePerson | ImageApplication): void {
    this.size += this.costTop(key, item);
    if ('oid' in item) this.#receipt += asciiJson(item.oid).length + 1;
    const list: unknown[] = (this.request[key] ??= []);
    list.push(item);
    this.empty = false;
  }

  /** Bytes the base's entry adds before anything of it goes, when it is not here yet. */
  #costEntry(base: string): number {
    return this.#bases.has(base) ? 0 : bytes(this.#head(base)) + (this.request.bases.length ? 1 : 0);
  }

  #entry(base: string): Record<string, unknown> {
    let entry = this.#bases.get(base);
    if (!entry) {
      entry = this.#head(base);
      this.#bases.set(base, entry);
      this.request.bases.push(entry as never);
    }
    return entry;
  }

  /** Bytes a new item of one of a base's lists adds; `itemBytes` — the item's own JSON. */
  costIn(base: string, key: BaseKey, itemBytes: number): number {
    const list = this.#bases.get(base)?.[key] as unknown[] | undefined;
    return this.#costEntry(base) + itemBytes + (list ? 1 : bytes(key) + 4);
  }

  addIn(base: string, key: BaseKey, item: unknown, cost: number): void {
    this.#receipt += this.receiptBase(base) + (key === 'log' ? this.receiptPart(item as WirePartRef) : 0);
    this.size += cost;
    ((this.#entry(base)[key] ??= []) as unknown[]).push(item);
    this.empty = false;
  }

  costSchema(base: string, schema: WireSchema): number {
    return this.#costEntry(base) + bytes('schema') + 2 + bytes(schema);
  }

  addSchema(base: string, schema: WireSchema): void {
    this.#receipt += this.receiptBase(base);
    this.size += this.costSchema(base, schema);
    this.#entry(base).schema = schema;
    this.empty = false;
  }
  costOpen(base: string): number {
    return this.#costEntry(base);
  }
  addOpen(base: string): void {
    this.#receipt += this.receiptBase(base);
    this.size += this.#costEntry(base);
    this.#entry(base);
    this.empty = false;
  }

  #closed(base: string): { base: string; closed: true; switchAt?: string } {
    const at = this.#said.get(base);
    return at === undefined ? { base, closed: true } : { base, closed: true, switchAt: at };
  }

  costClosed(base: string): number {
    return bytes(this.#closed(base)) + (this.request.bases.length ? 1 : 0);
  }

  addClosed(base: string): void {
    this.#receipt += this.receiptBase(base);
    this.size += this.costClosed(base);
    const entry = this.#closed(base);
    this.#bases.set(base, entry);
    this.request.bases.push(entry);
    this.empty = false;
  }
}

/**
 * A snapshot with every long value clipped as the log clips it: the way a row too large for a request still goes. Its
 * discussion is ids and fingerprints only (the comments go apart), so a long one never holds the row back.
 */
export function clipRow(row: WireRow): WireRow {
  const f: Record<string, WireValue> = {};
  for (const [key, value] of Object.entries(row.values)) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const clipped = value !== null && typeof value === 'object' && !Array.isArray(value);
    f[key] =
      clipped || text.length <= CLIP_HEAD
        ? value
        : { cut: text.slice(0, CLIP_HEAD), len: text.length, hash: textHash(text) };
  }
  return { ...row, values: f };
}

/**
 * Everything a device has to send, cut into requests of at most `limit` bytes from the marks the service confirmed.
 * Acks first, then people, then each base: its schema, its log, its rows, its texts, its pages of fingerprints. Nothing
 * of a closed base goes but its id.
 */
export function packSync(input: SyncInput, marks: SendMarks, limit: number = WIRE_MAX): Packed {
  const requests: SyncRequest[] = [];
  const oversize: Oversize[] = [];
  const mismatch: Packed['mismatch'] = [];
  const held: Packed['held'] = [];
  const barriers = [
    ...(input.barriers ?? []),
    ...input.bases.flatMap((base) =>
      base.open ? historyHolds(base.base, base.history ?? base.parts ?? [], input.sight) : [],
    ),
  ];
  if (new Set(input.bases.map((b) => b.base)).size !== input.bases.length)
    throw new RangeError('A base is given twice');
  const said = new Map<string, string>();
  for (const b of input.bases) if (b.switchAt !== undefined) said.set(b.base, b.switchAt);
  let cur = new Filling(input, limit, said);
  const flush = () => {
    requests.push(cur.request);
    cur = new Filling(input, limit, said);
  };
  /** Puts one item in: in this request if it fits, else in a new one; `false` — it fits no request. */
  const put = (cost: () => number, add: () => void, receipt = () => 0): boolean => {
    const fits = () => cost() <= cur.room && cur.canReceipt(receipt());
    if (!fits()) {
      if (cur.empty) return false;
      flush();
      if (!fits()) return false;
    }
    add();
    return true;
  };

  for (const ack of input.acks ?? []) {
    if (heldFor(barriers, ack.base, ack.row, ack.oid)) continue;
    if (
      !put(
        () => cur.costTop('acks', ack),
        () => cur.addTop('acks', ack),
        () => asciiJson(ack.oid).length + 1,
      )
    )
      oversize.push({ base: null, what: 'ack', id: ack.oid });
  }
  const applicationIds = new Set<string>();
  for (const raw of input.imageApplications ?? []) {
    const application = readImageApplication(raw);
    if (!application || applicationIds.has(application.oid))
      throw new RangeError('Invalid image application');
    applicationIds.add(application.oid);
    if (heldFor(barriers, application.base, application.row, application.oid)) continue;
    if ((cur.request.imageApplications?.length ?? 0) >= IMAGE_APPLICATIONS_MAX) flush();
    if (
      !put(
        () => cur.costTop('imageApplications', application),
        () => cur.addTop('imageApplications', application),
        () => asciiJson(application.oid).length + 1,
      )
    )
      oversize.push({ base: application.base, what: 'image-application', id: application.oid });
  }
  for (const person of input.people ?? [])
    if (
      !put(
        () => cur.costTop('people', person),
        () => cur.addTop('people', person),
      )
    )
      oversize.push({ base: null, what: 'person', id: person.id });

  for (const base of input.bases) {
    if (!base.open) {
      put(
        () => cur.costClosed(base.base),
        () => cur.addClosed(base.base),
        () => cur.receiptBase(base.base),
      );
      continue;
    }
    const id = base.base;
    if (
      base.policy &&
      !put(
        () => cur.costOpen(id),
        () => cur.addOpen(id),
        () => cur.receiptBase(id),
      )
    )
      oversize.push({ base: id, what: 'policy', id });
    if (base.schema) {
      const schema = base.schema;
      if (
        !put(
          () => cur.costSchema(id, schema),
          () => cur.addSchema(id, schema),
          () => cur.receiptBase(id),
        )
      )
        oversize.push({ base: id, what: 'schema', id });
    }
    for (const part of base.parts ?? []) packPart(id, part);
    for (const row of base.rows ?? []) {
      if (heldFor(barriers, id, row.row)) continue;
      const whole = bytes(row);
      const item = fitsAlone(id, 'rows', whole) ? row : clipRow(row);
      if (!putIn(id, 'rows', item, item === row ? whole : bytes(item)))
        oversize.push({ base: id, what: 'row', id: row.row });
    }
    for (const text of base.texts ?? []) {
      // Projection-held rows were omitted before packing. Their local barrier must still deny stale report
      // payloads, while an independently read neighbouring row's page text can continue to go.
      if (
        heldFor(
          barriers.filter((hold) => hold.reason !== 'inline-uri-projection'),
          id,
        )
      )
        continue;
      if (base.rows?.some((row) => row.text.hash === text.hash && heldFor(barriers, id, row.row))) continue;
      if (!putIn(id, 'texts', text, bytes(text))) oversize.push({ base: id, what: 'text', id: text.hash });
    }
    for (const comment of base.comments ?? []) {
      if (heldFor(barriers, id, comment.row)) continue;
      if (!putIn(id, 'comments', comment, bytes(comment)))
        oversize.push({ base: id, what: 'comment', id: comment.comment.id });
    }
    for (const page of base.prints ?? []) {
      // An omitted row inside a page would falsely advertise its absence.
      if (heldFor(barriers, id)) continue;
      if (!putIn(id, 'prints', page, bytes(page))) oversize.push({ base: id, what: 'prints', id: page.from });
    }
  }
  if (!cur.empty || requests.length === 0) requests.push(cur.request);

  // Keys in the order the service reads them back, so a request read and written again is the same bytes.
  const ordered = requests.map(
    ({
      v,
      dev,
      at,
      bases,
      people,
      acks,
      imageApplications,
      take,
      partialHave,
      seen,
      capabilities,
    }): SyncRequest => ({
      v,
      dev,
      at,
      bases,
      ...(people ? { people } : {}),
      ...(acks ? { acks } : {}),
      ...(imageApplications ? { imageApplications } : {}),
      ...(take ? { take } : {}),
      ...(partialHave ? { partialHave } : {}),
      ...(seen ? { seen } : {}),
      ...(capabilities ? { capabilities } : {}),
    }),
  );
  for (const request of ordered)
    if (bytes(request) > limit) throw new Error(`A sync request came out at ${bytes(request)} bytes`);
  return { requests: ordered, oversize, mismatch, held, barriers };

  /** Whether an item of `itemBytes` fits an empty request. */
  function fitsAlone(base: string, key: BaseKey, itemBytes: number): boolean {
    const empty = new Filling(input, limit, said);
    return empty.costIn(base, key, itemBytes) <= empty.room;
  }

  function putIn(base: string, key: BaseKey, item: unknown, itemBytes: number): boolean {
    return put(
      () => cur.costIn(base, key, itemBytes),
      () => cur.addIn(base, key, item, cur.costIn(base, key, itemBytes)),
      () => cur.receiptBase(base),
    );
  }

  /**
   * A part's unconfirmed lines, in chunks of whole lines that each fill what room a request has: each line as it goes
   * (`wireLogLineProjection`). Legacy unknown lines keep their former byte accounting; a held proof/future line
   * stops this part at its start. Only the preceding prefix can be confirmed.
   */
  function packPart(base: string, part: LocalPart): void {
    const key = partKey(part.ref);
    const unsent = unsentLines(part.text, marks[base]?.[key] ?? 0);
    if ('mismatch' in unsent) {
      mismatch.push({ base, part: key });
      return;
    }
    const lines: { bytes: number; text: string }[] = [];
    let boundary = unsent.at;
    for (const line of unsent.lines) {
      const projected = wireLogLineProjection(line, input.sight);
      if (projected.kind === 'held') {
        held.push({ base, part: key, at: boundary, reason: projected.reason });
        break;
      }
      if (heldConfirmation(line, base, barriers)) {
        held.push({ base, part: key, at: boundary, reason: 'held-row' });
        break;
      }
      const bytes = utf8Length(line);
      lines.push({ bytes, text: projected.kind === 'line' ? `${projected.text}\n` : '' });
      boundary += bytes;
    }
    let at = unsent.at;
    let i = 0;
    while (i < lines.length) {
      const shell: WirePartChunk = {
        dev: part.ref.dev,
        month: part.ref.month,
        n: part.ref.n,
        at,
        to: at,
        text: '',
      };
      if (!cur.canReceipt(cur.receiptBase(base) + cur.receiptPart(shell))) flush();
      let room = cur.room - cur.costIn(base, 'log', bytes(shell));
      let j = i;
      let text = '';
      let to = at;
      while (j < lines.length) {
        // The end offset grows with the chunk: the digits it gains are counted too.
        const cost = inner(lines[j]!.text) + String(to + lines[j]!.bytes).length - String(to).length;
        if (cost > room) break;
        room -= cost;
        text += lines[j]!.text;
        to += lines[j]!.bytes;
        j++;
      }
      if (j === i) {
        // Not even one line fits here: a new request, unless this one is empty — then the line fits none.
        if (cur.empty) {
          oversize.push({ base, what: 'line', id: key });
          return;
        }
        flush();
        continue;
      }
      const chunk: WirePartChunk = { ...shell, to, text };
      cur.addIn(base, 'log', chunk, cur.costIn(base, 'log', bytes(chunk)));
      at = to;
      i = j;
    }
  }
}

/* 
                                                                                                                   
                                                                                                                 
                                                                                                                    
                             
 */
export function packAnswer(
  answer: Omit<SyncAnswer, 'ops' | 'more'>,
  ops: readonly WireOp[],
  limit: number = WIRE_MAX,
  oversize: string[] = [],
): SyncAnswer {
  const out: SyncAnswer = { ...answer, ops: [] };
  let size = bytes(out);
  const more = bytes({ more: true }) - 1;
  if (size + more > limit) throw new Error(`A sync answer without operations is ${size} bytes`);
  const empty = size;
  for (const [i, op] of ops.entries()) {
    const own = bytes(op);
    if (empty + own + more > limit) {
      oversize.push(op.oid);
      continue;
    }
    const cost = own + (out.ops.length ? 1 : 0);
    const left = i + 1 < ops.length;
    if (size + cost + (left ? more : 0) > limit) {
      out.more = true;
      return out;
    }
    out.ops.push(op);
    size += cost;
  }
  return out;
}
