import { parseYaml, type App } from 'obsidian';
import { noteKey, parseField } from '../../../core/bases/fields.ts';
import { splitNote } from '../../../core/bases/page-text.ts';
import { rowPath } from '../../../core/bases/paths.ts';
import { logValue, parseLogLine } from '../../../core/bases/log/line.ts';
import { stableJson } from '../../../core/link/canonical.ts';
import { operationHash } from '../../../core/link/op-context.ts';
import {
  authorizedV2Effect,
  verifyAppliedImageOp,
  verifyImageReceiptAuthority,
  type ImageReceiptCurrent,
  type ImageOpV2,
  type AuthorizedV2,
  type V2Current,
} from '../../../core/link/op-v2.ts';
import { imageSlot, type ImageLinkStep } from '../../../core/link/media-wire.ts';
import { readStep } from '../../../core/link/wire.ts';
import type { ImageApplication } from '../../../core/link/image-application.ts';
import type { BubaStorage, CommentEdit } from '../../../core/storage/types.ts';
import type { BasesStore } from '../store.ts';
import type { PreparedMedia } from './media/engine.ts';
import { relativeMediaPath } from './media/filesystem.ts';
import type {
  ImageApplicationLedger,
  ImageApplicationRecord,
  ImageWriterBinding,
} from './image-applications.ts';

export interface DeviceImageWriterOptions {
  device: string;
  app: App;
  store: BasesStore;
  journal: BubaStorage & Pick<CommentEdit, 'appendCommentFile'> & { reload(): Promise<void> };
  ledger: ImageApplicationLedger;
  binding(): ImageWriterBinding | null;
}
export interface AppliedDeviceImage {
  readonly application: ImageApplication;
  readonly again: boolean;
  complete(): Promise<{ current(): boolean } | null>;
}
const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const held = () => {
  throw new Error('image-writer-held');
};
const commentIdentity = (comment: Record<string, unknown>) => {
  const {
    id: _id,
    first: _first,
    replaces: _replaces,
    device: _device,
    edited: _edited,
    reactions: _reactions,
    ...rest
  } = comment;
  return rest;
};

/** G4 bytes + ordinary native writers/journals. A link or upload manifest alone is never completion. */
export class DeviceImageWriter {
  readonly options: DeviceImageWriterOptions;
  constructor(options: DeviceImageWriterOptions) {
    this.options = options;
  }
  async apply(
    op: ImageOpV2,
    permit: AuthorizedV2,
    readCurrent: () => V2Current,
    prepared: PreparedMedia,
    current: () => boolean,
    beforeMutation: () => boolean = () => true,
  ): Promise<AppliedDeviceImage | null> {
    const binding = this.options.binding(),
      hash = await operationHash(op);
    if (!binding || !hash || !current()) return null;
    const record = await this.options.ledger.get(binding, op.oid);
    if (record) return this.#recover(record, op, readCurrent, prepared, current);
    const effect = authorizedV2Effect(permit, op, readCurrent());
    if (effect?.kind !== 'image' || !this.#prepared(op, prepared) || !this.#binding(binding, readCurrent()))
      return null;
    const target = effect.step.target,
      path = relativeMediaPath(prepared.path);
    const filePath = rowPath(op.base, op.row, this.options.store.root),
      file = this.options.app.vault.getFileByPath(filePath);
    if (!file || !path.startsWith(`${this.options.store.filesDir(op.base, file)}/`) || /[[\]#|]/.test(path))
      return null;
    if (target.kind !== 'field' && path.length > 1000) return null;
    const intent: ImageApplicationRecord = {
      v: 1,
      device: this.options.device,
      binding,
      op: structuredClone(op),
      operationHash: hash,
      path,
      rowPath: filePath,
      acknowledged: false,
    };
    if (target.kind === 'field') {
      const field = readCurrent()
          .fields.map(parseField)
          .find((f) => f?.id === target.field),
        key = field && noteKey(field.prop);
      if (!key || field.type !== 'files') return null;
      const before = readCurrent().row.fm[key] ?? null;
      const values = before === null ? [] : Array.isArray(before) ? before : [before];
      if (values.some((v) => typeof v !== 'string') || values.includes(`[[${path}]]`)) return null;
      intent.field = {
        key,
        before: structuredClone(before),
        after: [...(values as string[]), `[[${path}]]`],
      };
    } else if (target.kind === 'comment') {
      const comment = readCurrent().row.comments.find(
        (c) => c.id === target.version && (c.first ?? c.id) === target.first,
      );
      if (!comment || comment.files?.includes(path)) return null;
      intent.commentBefore = structuredClone(comment);
    }
    let nativeWritten = false;
    const fence = () => {
      if (!nativeWritten && !beforeMutation()) held();
      if (
        !current() ||
        !this.#binding(binding, readCurrent()) ||
        !same(binding, this.options.binding()) ||
        this.options.app.vault.getFileByPath(filePath) !== file ||
        file.path !== filePath ||
        authorizedV2Effect(permit, op, readCurrent())?.kind !== 'image'
      )
        held();
    };
    try {
      fence();
      // Atomically claim before the first real write. A concurrent/restarted intent never repeats that write.
      if (!(await this.options.ledger.begin(intent))) {
        const prior = await this.options.ledger.get(binding, op.oid);
        return prior ? this.#recover(prior, op, readCurrent, prepared, current) : null;
      }
      const published = await prepared.commit(fence);
      if (published.path !== path || !same(published.ref, effect.ref)) return null;
      await this.#verifyPrepared(prepared, fence);
      fence();
      if (target.kind === 'field') {
        if (
          (await this.options.store.writeAuthorizedImageField(file, op, permit, readCurrent, path, () => {
            try {
              fence();
              return true;
            } catch {
              return false;
            }
          })) !== 'written'
        )
          return null;
        nativeWritten = true;
        const field = intent.field!;
        this.options.store.history!.applied(
          this.options.store,
          op.base,
          op.row,
          [
            {
              op: 'row.set',
              row: op.row,
              f: target.field,
              was: logValue(field.before),
              now: logValue(field.after),
              via: 'svc',
              oid: op.oid,
              ...(op.by ? { by: op.by } : {}),
            },
          ],
          file,
        );
        await this.options.store.history!.logs.flush(op.base);
      } else if (target.kind === 'comment') {
        await this.options.journal.appendCommentFile(filePath, target.version, path, hash, fence);
        nativeWritten = true;
      } else {
        if (!effect.comment || this.options.journal.get(filePath).comments.some((c) => c.idem === op.oid))
          return null;
        await this.options.journal.addComment(
          filePath,
          effect.comment.text,
          'agent',
          {
            role: op.role,
            ...(op.by ? { person: op.by } : {}),
            idem: op.oid,
            when: op.at,
            files: [path],
            ...(effect.comment.kind ? { kind: effect.comment.kind } : {}),
            ...(effect.comment.thread ? { thread: effect.comment.thread } : {}),
          },
          fence,
        );
        nativeWritten = true;
      }
      return await this.#recover(intent, op, readCurrent, prepared, current, false);
    } catch {
      return null;
    }
  }
  /** Repeats only evidence checks. Safe to call after restart before asking for a mutation permit. */
  async recover(
    op: ImageOpV2,
    readCurrent: () => V2Current,
    prepared: PreparedMedia,
    current: () => boolean,
  ) {
    const binding = this.options.binding();
    const record = binding && (await this.options.ledger.get(binding, op.oid));
    return record ? this.#recover(record, op, readCurrent, prepared, current) : null;
  }
  /** Cold reconciliation only accepts an existing durable application, never an ambiguous write intent. */
  async reconcileExistingReceipt(
    op: ImageOpV2,
    readCurrent: () => ImageReceiptCurrent,
    prepared: PreparedMedia,
    current: () => boolean,
  ) {
    const binding = this.options.binding(),
      record = binding && (await this.options.ledger.get(binding, op.oid));
    return record?.application ? this.#recover(record, op, readCurrent, prepared, current, true, true) : null;
  }
  #binding(binding: ImageWriterBinding, now: Pick<V2Current, 'recipient'>) {
    return (
      now.recipient.id === binding.recipient &&
      now.recipient.space === binding.space &&
      now.recipient.epoch === binding.epoch
    );
  }
  #prepared(op: ImageOpV2, prepared: PreparedMedia) {
    const target = (op.do.at(-1)! as ImageLinkStep).target;
    return (
      prepared.oid === op.oid &&
      prepared.ref.id === op.source.mediaId &&
      prepared.ref.sha256 === op.source.sha256 &&
      prepared.ref.base === op.base &&
      prepared.ref.row === op.row &&
      prepared.ref.slot === imageSlot(target, op.oid)
    );
  }
  async #verifyPrepared(prepared: PreparedMedia, check: () => void, existing = false) {
    const verified = existing ? await prepared.verifyExisting(check) : await prepared.verify(check);
    if (
      verified.path !== prepared.path ||
      verified.sha256 !== prepared.ref.sha256 ||
      !same(verified.ref, prepared.ref)
    )
      held();
    check();
  }
  async #application(record: ImageApplicationRecord): Promise<ImageApplication | null> {
    const { op } = record,
      target = (op.do.at(-1)! as ImageLinkStep).target;
    const head = {
      v: 1 as const,
      oid: op.oid,
      operationHash: record.operationHash,
      space: record.binding.space,
      epoch: record.binding.epoch,
      recipient: record.binding.recipient,
      base: op.base,
      row: op.row,
      mediaId: op.source.mediaId,
      sha256: op.source.sha256,
      target,
    };
    if (target.kind !== 'field') {
      // reload is a disk read, not an optimistic addComment return value.
      await this.options.journal.reload();
      const comment = this.options.journal
        .get(record.rowPath)
        .comments.find((c) =>
          target.kind === 'comment'
            ? c.id === `image-edit-${record.operationHash}` &&
              (c.first ?? c.id) === target.first &&
              c.replaces === target.version
            : c.idem === op.oid && !c.replaces,
        );
      if (!comment || comment.device !== record.device || !comment.files?.includes(record.path)) return null;
      if (target.kind === 'comment') {
        const before = record.commentBefore;
        if (
          !before ||
          !same(
            commentIdentity(comment as unknown as Record<string, unknown>),
            commentIdentity({ ...before, files: [...(before.files ?? []), record.path] }),
          )
        )
          return null;
      } else {
        const create = op.do[0];
        if (
          create?.k !== 'comment' ||
          comment.by !== 'agent' ||
          comment.role !== op.role ||
          comment.text !== create.text ||
          comment.at !== op.at ||
          comment.kind !== create.kind ||
          comment.thread !== create.thread ||
          !same(comment.files, [record.path])
        )
          return null;
      }
      return {
        ...head,
        journal: {
          kind: 'comment',
          id: comment.id,
          first: comment.first ?? comment.id,
          ...(comment.replaces ? { replaces: comment.replaces } : {}),
        },
      };
    }
    if (!record.field) return null;
    const file = this.options.app.vault.getFileByPath(record.rowPath);
    if (!file) return null;
    const note = splitNote(await this.options.app.vault.read(file));
    const fm = parseYaml(note.front.replace(/^---\r?\n|\r?\n---\r?\n?$/g, '')) as Record<string, unknown>;
    if (!fm || !same(fm[record.field.key], record.field.after)) return null;
    const history = await this.options.store.history!.logs.rawHistory(op.base);
    const matches: ImageApplication[] = [];
    for (const part of history)
      for (const text of part.text.split('\n')) {
        if (!text.trim()) continue;
        const read = parseLogLine(text);
        if (read.kind !== 'line') continue;
        const l = read.line;
        if (
          l.op === 'row.set' &&
          l.row === op.row &&
          l.f === target.field &&
          l.oid === op.oid &&
          l.via === 'svc' &&
          l.by === op.by &&
          l.dev === record.device &&
          same(l.was, logValue(record.field.before)) &&
          same(l.now, logValue(record.field.after))
        )
          matches.push({ ...head, journal: { kind: 'field', field: target.field, at: l.at, dev: l.dev } });
      }
    return matches.length === 1 ? matches[0]! : null;
  }
  async #recover(
    record: ImageApplicationRecord,
    op: ImageOpV2,
    readCurrent: () => V2Current | ImageReceiptCurrent,
    prepared: PreparedMedia,
    current: () => boolean,
    again = true,
    receiptOnly = false,
  ): Promise<AppliedDeviceImage | null> {
    if (
      record.device !== this.options.device ||
      record.operationHash !== (await operationHash(op)) ||
      !same(record.op, op) ||
      !this.#prepared(op, prepared) ||
      record.path !== prepared.path ||
      !same(record.binding, this.options.binding())
    )
      return null;
    const check = () => {
      if (
        !current() ||
        !prepared.current() ||
        !same(record.binding, this.options.binding()) ||
        !this.#binding(record.binding, readCurrent())
      )
        held();
    };
    const verify = async (): Promise<boolean> => {
      try {
        check();
        // Recovery is read-only: a removed/replaced binary must never be recreated from staged cache.
        await this.#verifyPrepared(prepared, check, true);
        const application = await this.#application(record);
        await this.#verifyPrepared(prepared, check, true);
        if (!application || (record.application && !same(record.application, application))) return false;
        const actual = () => {
          const now = readCurrent();
          return { ...now, row: { ...now.row, comments: this.options.journal.get(record.rowPath).comments } };
        };
        if (receiptOnly) {
          if (
            !record.application ||
            !(await verifyImageReceiptAuthority(op, actual(), record.application, readStep))
          )
            return false;
        } else if (!(await verifyAppliedImageOp(op, { readCurrent: actual as () => V2Current }, readStep)))
          return false;
        // Repeat native attachment readback after all crypto/history awaits as well as bytes verification.
        if (!same(application, await this.#application(record))) return false;
        const rowToken = stableJson(readCurrent());
        await this.#verifyPrepared(prepared, check, true);
        if (stableJson(readCurrent()) !== rowToken) return false;
        check();
        record = { ...record, application };
        return true;
      } catch {
        return false;
      }
    };
    if (!(await verify())) return null;
    if (!receiptOnly) await this.options.ledger.finish(record);
    if (!(await verify())) return null;
    return {
      application: structuredClone(record.application!),
      again,
      complete: async () => {
        if (!(await verify())) return null;
        const token = stableJson(readCurrent());
        return {
          current: () => {
            try {
              check();
              return stableJson(readCurrent()) === token;
            } catch {
              return false;
            }
          },
        };
      },
    };
  }
  acknowledge(binding: ImageWriterBinding, oids: readonly string[]) {
    if (!same(binding, this.options.binding())) return Promise.reject(new Error('image-ack-binding'));
    return this.options.ledger.acknowledge(binding, oids);
  }
}
