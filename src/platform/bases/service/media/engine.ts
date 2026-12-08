import { sha256Hex } from '../../../../core/link/sign.ts';
import { validateImageHeaders, IMAGE_HEADER_LIMITS } from '../../../../core/media/image-headers.ts';
import { FileTransferStates, type FileTransferState } from '../../ui/file-transfer-state.ts';
import { MediaAccess, type MediaGrant } from './access.ts';
import type { MediaCheckpoint, MediaCheckpoints } from './checkpoint-state.ts';
import { relativeMediaPath, type MediaBinaryFiles, type MediaBinaryReader } from './filesystem.ts';
import type { MediaDiscovery, MediaSources, MediaUploadSource } from './sources.ts';
import {
  chunkCount,
  chunkLength,
  decodeChunk,
  encodeChunk,
  extensionOf,
  hashId,
  mediaId,
  mediaScopeId,
  MediaError,
  object,
  readMediaLimits,
  readMediaRef,
  requireMedia,
  sameRef,
  type MediaRef,
  type MediaScope,
  type MediaSendGuard,
  type MediaTransport,
} from './protocol.ts';

export interface MediaDestination {
  confirm(scope: MediaScope): Promise<void>;
  current(scope: MediaScope): boolean;
  directory(scope: MediaScope): string;
}
export interface MediaTransferDeps {
  access: MediaAccess;
  transport: MediaTransport;
  checkpoints: MediaCheckpoints;
  sources: MediaSources;
  files: MediaBinaryFiles;
  /** Same-vault physical rereader, when the host uses the public desktop/mobile DataAdapter. No write grant. */
  verificationReader?: MediaBinaryReader;
  destination: MediaDestination;
  states?: FileTransferStates;
  maxActive?: number;
}
export type MediaTransferResult =
  | { ok: true; ref: MediaRef; path?: string; uploadId?: string; prepared?: PreparedMedia }
  | { ok: false; code: string; retryable: boolean; reason?: string; limit?: number };
/** Host-only proof from the current authenticated operation/recovery context and exact durable local comment binding.
 * Input labels, another comment/OID or a matching image hash alone are never proof. */
export type MediaSlotProof = (
  binding: MediaScope & { mediaId: string; sha256: string; expectedSlot: string; actualSlot: string },
) => boolean;
export interface VerifiedMedia {
  readonly path: string;
  /** The prepared operation view; canonical signed manifests remain on the ordinary transfer result. */
  readonly ref: MediaRef;
  readonly sha256: string;
}
export interface PreparedMedia {
  readonly oid: string;
  /** Operation view; a proven comment alias retains the originating comment-op slot. Not a routing manifest. */
  readonly ref: MediaRef;
  /** Planned deterministic local path; it must not be linked before commit succeeds. */
  readonly path: string;
  /** Synchronous authorization fence, not proof that bytes stayed unchanged since the previous commit. */
  current(): boolean;
  /** External CAS/authorization fence throws on refusal; it is called synchronously at each filesystem action. */
  commit(externalCheck: () => void): Promise<{ path: string; ref: MediaRef; created: boolean }>;
  /** Fresh bounded SHA/length observation of the actual published path; not a lease or cross-file transaction.
   * Call immediately before native CAS and again after actual attachment reread, before any receipt/ACK. */
  verify(externalCheck: () => void): Promise<VerifiedMedia>;
  /** Recovery only: observe the already existing pinned file without publishing bytes or changing cache.
   * The writer independently proves its durable OID/target/journal intent before issuing a receipt. */
  verifyExisting(externalCheck: () => void): Promise<VerifiedMedia>;
  /** Drop only this operation's staged cache. Published binaries are never automatically deleted. */
  rollback(): Promise<void>;
}
const denied = new Set(['access', 'pair', 'epoch', 'capability', 'stopped', 'withheld', 'forbidden']);
const unsupported = new Set([
  'unsupported',
  'mismatch',
  'malformed',
  'bytes',
  'dimensions',
  'pixels',
  'frames',
]);
const scopeCheck = (scope: MediaScope): void =>
  requireMedia(mediaScopeId(scope.base) && mediaScopeId(scope.row), 'scope', 'Invalid media scope');

/** Resumable leaf operations only. G7 supplies the existing runtime/context and schedules these operations. */
export class MediaTransfers {
  readonly states: FileTransferStates;
  readonly #deps: MediaTransferDeps;
  readonly #inflight = new Map<string, Promise<MediaTransferResult>>();
  #active = 0;
  #closed = false;
  constructor(deps: MediaTransferDeps) {
    this.#deps = deps;
    this.states = deps.states ?? new FileTransferStates();
  }
  observeDiscovery(discovery: MediaDiscovery): void {
    for (const source of discovery.held)
      this.states.set({
        base: source.base,
        row: source.row,
        slot: source.slot,
        file: source.path,
        direction: 'upload',
        phase: source.reason === 'unsupported' ? 'unsupported' : 'stopped',
        doneBytes: 0,
        totalBytes: 0,
        reason: source.reason,
        retryable: false,
      });
  }
  put(source: MediaUploadSource): Promise<MediaTransferResult> {
    return this.#once(
      JSON.stringify([
        'put',
        source.base,
        source.row,
        source.slot,
        source.path,
        source.name,
        source.mime,
        source.requestId ?? null,
        source.revision,
      ]),
      () => this.#put(source),
    );
  }
  get(
    scope: MediaScope,
    refId: string,
    expected?: { sha256: string; slot: string },
  ): Promise<MediaTransferResult> {
    scope = { base: scope.base, row: scope.row };
    expected = expected ? { sha256: expected.sha256, slot: expected.slot } : undefined;
    return this.#once(JSON.stringify(['get', scope.base, scope.row, refId, expected]), () =>
      this.#get(scope, refId, expected),
    );
  }
  prepareOperation(
    input: MediaScope & { oid: string; mediaId: string; sha256: string; slot: string },
    slotProof?: MediaSlotProof,
  ): Promise<MediaTransferResult> {
    input = {
      base: input.base,
      row: input.row,
      oid: input.oid,
      mediaId: input.mediaId,
      sha256: input.sha256,
      slot: input.slot,
    };
    if (!mediaId(input.oid)) return Promise.resolve({ ok: false, code: 'scope', retryable: false });
    return this.#once(
      JSON.stringify(['stage', input.base, input.row, input.oid, input.mediaId, input.sha256, input.slot]),
      () =>
        this.#get(
          input,
          input.mediaId,
          { sha256: input.sha256, slot: input.slot },
          { oid: input.oid, slotProof },
        ),
    );
  }
  /** Current direct attachment→committed ref cache. No remote hash probe; a miss goes through put(). */
  async reference(source: MediaUploadSource): Promise<MediaRef | null> {
    scopeCheck(source);
    const version = this.#deps.access.version(source.base),
      grant = await this.#deps.access.acquire(source);
    await this.#deps.sources.confirm(source);
    const revision = await this.#deps.files.revision(source.path);
    const records = await this.#deps.checkpoints.list(source.base);
    this.#deps.access.assert(source, grant, version);
    requireMedia(
      this.#deps.sources.current(source),
      'source',
      'The attachment changed while reading its mapping',
    );
    const found = records.find(
      (record) =>
        record.direction === 'upload' &&
        record.ref &&
        record.row === source.row &&
        record.space === grant.space &&
        record.epoch === grant.epoch &&
        record.grant.pair === grant.pair &&
        record.grant.consentAt === grant.consentAt &&
        record.grant.digest === grant.digest &&
        record.mime === source.mime &&
        record.name === source.name &&
        record.fileRevisions?.[source.path] === revision &&
        (record.slot === source.slot ||
          (source.slot === 'inline' && record.slot === `inline:${record.sha256}`)),
    );
    return found?.ref ? readMediaRef(found.ref) : null;
  }
  #once(key: string, work: () => Promise<MediaTransferResult>): Promise<MediaTransferResult> {
    const prior = this.#inflight.get(key);
    if (prior) return prior;
    const promise = work().finally(() => {
      if (this.#inflight.get(key) === promise) this.#inflight.delete(key);
    });
    this.#inflight.set(key, promise);
    return promise;
  }
  #enter(grant: MediaGrant, scope: MediaScope, requireOnline = true): () => void {
    requireMedia(!this.#closed, 'stopped', 'Image transfer runtime is closed');
    if (requireOnline && !this.#deps.access.online(scope))
      throw new MediaError('offline', 'Image transfer waits for a connection', true);
    if (
      this.#active >=
      Math.min(this.#deps.maxActive ?? 2, grant.limits.concurrent, grant.limits.signerConcurrent)
    )
      throw new MediaError('local-busy', 'Image transfer waits for a free local slot', true);
    this.#active++;
    return () => {
      this.#active--;
    };
  }
  #failure(state: FileTransferState, error: unknown): MediaTransferResult {
    const code = error instanceof MediaError ? error.code : 'io';
    const retryable =
      error instanceof MediaError
        ? error.retryable || ['offline', 'local-busy', 'source', 'changed', 'cache'].includes(code)
        : true;
    const phase = denied.has(code)
      ? 'stopped'
      : unsupported.has(code)
        ? 'unsupported'
        : ['offline', 'unconfirmed', 'local-busy'].includes(code)
          ? 'waiting'
          : 'error';
    const detail =
      error instanceof MediaError
        ? {
            ...(error.reason ? { reason: error.reason } : {}),
            ...(error.limit ? { limit: error.limit } : {}),
          }
        : {};
    this.states.set({
      ...state,
      phase,
      reason: code,
      errorCode: code,
      ...detail,
      retryable,
      ref: undefined,
      ...(phase === 'stopped' ? { revokePending: this.#deps.access.revocationPending(state) } : {}),
    });
    return { ok: false, code, retryable, ...detail };
  }
  #guard(
    scope: MediaScope,
    grant: MediaGrant,
    version: number,
    prepare: () => Promise<void>,
    current: () => boolean,
  ): MediaSendGuard {
    const canSend = (): boolean => {
      try {
        if (this.#closed) return false;
        this.#deps.access.assert(scope, grant, version);
        return current();
      } catch {
        return false;
      }
    };
    return {
      prepare: async () => {
        requireMedia(!this.#closed, 'stopped', 'Image transfer runtime is closed');
        await this.#deps.access.refresh(scope, grant, version);
        await prepare();
        this.#deps.access.assert(scope, grant, version);
        requireMedia(current(), 'source', 'The attachment changed before transfer');
      },
      canSend,
    };
  }
  async #save(record: MediaCheckpoint, grant: MediaGrant, version: number): Promise<void> {
    this.#deps.access.assert(record, grant, version);
    await this.#deps.checkpoints.put(record);
    try {
      this.#deps.access.assert(record, grant, version);
    } catch (error) {
      await this.#deps.checkpoints.drop(record);
      throw error;
    }
  }
  async #ready(
    record: MediaCheckpoint,
    source: MediaUploadSource,
    revision: string,
    ref: MediaRef,
    grant: MediaGrant,
    version: number,
  ): Promise<void> {
    requireMedia(
      (await this.#deps.files.revision(source.path)) === revision,
      'changed',
      'The original changed while its commit was pending',
    );
    const prior = await this.#deps.checkpoints.get(record);
    const bindings = Object.entries(prior?.fileRevisions ?? {})
      .filter(([key]) => key !== source.path)
      .slice(-31);
    await this.#save(
      { ...record, ref, fileRevisions: Object.fromEntries([...bindings, [source.path, revision]]) },
      grant,
      version,
    );
  }
  async #put(source: MediaUploadSource): Promise<MediaTransferResult> {
    let state: FileTransferState = {
      ...source,
      file: source.path,
      slot: source.slot,
      phase: 'waiting',
      direction: 'upload',
      doneBytes: 0,
      totalBytes: 0,
    };
    this.states.set(state);
    let leave: (() => void) | undefined;
    try {
      scopeCheck(source);
      requireMedia(
        source.requestId === undefined || /^[A-Za-z0-9_-]{8,64}$/.test(source.requestId),
        'scope',
        'Invalid explicit upload idempotency key',
      );
      const version = this.#deps.access.version(source.base),
        grant = await this.#deps.access.acquire(source);
      leave = this.#enter(grant, source);
      const bytes = await this.#deps.sources.read(
        source,
        Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes),
      );
      this.#deps.access.assert(source, grant, version);
      const checked = validateImageHeaders(bytes, source.name, source.mime);
      if (!checked.ok) throw new MediaError(checked.code, checked.detail);
      const sha256 = await sha256Hex(bytes);
      const slot = source.slot === 'inline' ? `inline:${sha256}` : source.slot;
      const guard = this.#guard(
        source,
        grant,
        version,
        () => this.#deps.sources.confirm(source),
        () => this.#deps.sources.current(source),
      );
      const idem =
        source.requestId ??
        (await sha256Hex(
          JSON.stringify([
            'image-put-v1',
            grant.pair,
            grant.space,
            grant.epoch,
            source.base,
            source.row,
            slot,
            sha256,
            source.name,
            source.mime,
            grant.consentAt,
          ]),
        ));
      await guard.prepare();
      state = { ...state, phase: 'transferring', totalBytes: bytes.byteLength };
      this.states.set(state);
      const begin = await this.#deps.transport.call(
        'begin',
        {
          base: source.base,
          row: source.row,
          slot,
          name: source.name,
          mime: source.mime,
          bytes: bytes.byteLength,
          sha256,
          idem,
          consentAt: grant.consentAt,
        },
        guard,
      );
      this.#deps.access.assert(source, grant, version);
      requireMedia(
        object(begin) && mediaId(begin.uploadId) && Array.isArray(begin.missing),
        'answer',
        'Invalid begin answer',
      );
      const limits = readMediaLimits(begin.limits);
      requireMedia(
        JSON.stringify(limits) === JSON.stringify(grant.limits),
        'stopped',
        'Signed media limits changed',
      );
      const count = chunkCount(bytes.byteLength, limits.chunkBytes);
      requireMedia(
        begin.missing.length <= count &&
          new Set(begin.missing).size === begin.missing.length &&
          begin.missing.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n < count),
        'answer',
        'Invalid missing media chunk indexes',
      );
      const missing = [...(begin.missing as number[])];
      let record: MediaCheckpoint = {
        v: 1,
        direction: 'upload',
        space: grant.space,
        epoch: grant.epoch,
        base: source.base,
        row: source.row,
        slot,
        sha256,
        uploadId: begin.uploadId,
        idem,
        grant,
        ...checked.metadata,
        chunkBytes: limits.chunkBytes,
        name: source.name,
        sourcePath: source.path,
        done: [],
      };
      const match = (raw: unknown): MediaRef => {
        const ref = readMediaRef(raw);
        requireMedia(
          ref.base === source.base &&
            ref.row === source.row &&
            ref.slot === slot &&
            ref.sha256 === sha256 &&
            ref.bytes === bytes.byteLength &&
            ref.mime === source.mime &&
            ref.name === source.name &&
            ref.width === checked.metadata.width &&
            ref.height === checked.metadata.height &&
            ref.frames === checked.metadata.frames,
          'answer',
          'Committed media manifest disagrees with the original',
        );
        return ref;
      };
      if (begin.ref !== undefined) {
        const ref = match(begin.ref);
        await guard.prepare();
        const revision = await this.#deps.files.revision(source.path);
        requireMedia(
          (await sha256Hex(
            await this.#deps.sources.read(
              source,
              Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes),
            ),
          )) === sha256,
          'changed',
          'The original changed after a prior upload',
        );
        this.#deps.access.assert(source, grant, version);
        record = { ...record, ref, done: Array.from({ length: count }, (_, n) => n) };
        await this.#ready(record, source, revision, ref, grant, version);
        this.#deps.access.assert(source, grant, version);
        this.states.set({ ...state, phase: 'ready', doneBytes: bytes.byteLength, ref });
        return { ok: true, ref, uploadId: record.uploadId };
      }
      record.done = Array.from({ length: count }, (_, n) => n).filter((n) => !missing.includes(n));
      await this.#save(record, grant, version);
      for (const index of missing) {
        await guard.prepare();
        const chunk = bytes.subarray(
          index * limits.chunkBytes,
          index * limits.chunkBytes + chunkLength(bytes.byteLength, index, limits.chunkBytes),
        );
        const hash = await sha256Hex(chunk);
        const reply = await this.#deps.transport.call(
          'chunk',
          {
            uploadId: record.uploadId,
            index,
            sha256: hash,
            data: encodeChunk(chunk),
            idem: await sha256Hex(`${idem}:chunk:${index}:${hash}`),
          },
          guard,
        );
        this.#deps.access.assert(source, grant, version);
        requireMedia(
          object(reply) &&
            reply.uploadId === record.uploadId &&
            reply.index === index &&
            reply.sha256 === hash,
          'answer',
          'Media chunk receipt disagrees with the request',
        );
        record.done.push(index);
        await this.#save(record, grant, version);
        this.#deps.access.assert(source, grant, version);
        state = {
          ...state,
          doneBytes: record.done.reduce((sum, n) => sum + chunkLength(record.bytes, n, record.chunkBytes), 0),
        };
        this.states.set(state);
      }
      await guard.prepare();
      const revision = await this.#deps.files.revision(source.path);
      requireMedia(
        (await sha256Hex(
          await this.#deps.sources.read(source, Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes)),
        )) === sha256,
        'changed',
        'The source image changed before commit',
      );
      await guard.prepare();
      const committed = await this.#deps.transport.call(
        'commit',
        { uploadId: record.uploadId, idem: await sha256Hex(`${idem}:commit`) },
        guard,
      );
      this.#deps.access.assert(source, grant, version);
      requireMedia(object(committed), 'answer', 'Invalid commit answer');
      const ref = match(committed.ref);
      await this.#ready(record, source, revision, ref, grant, version);
      this.#deps.access.assert(source, grant, version);
      this.states.set({ ...state, phase: 'ready', doneBytes: bytes.byteLength, ref });
      return { ok: true, ref, uploadId: record.uploadId };
    } catch (error) {
      return this.#failure(state, error);
    } finally {
      leave?.();
    }
  }
  async #get(
    scope: MediaScope,
    refId: string,
    expected?: { sha256: string; slot: string },
    staged?: { oid: string; slotProof?: MediaSlotProof },
  ): Promise<MediaTransferResult> {
    scope = { base: scope.base, row: scope.row };
    let state: FileTransferState = {
      ...scope,
      slot: `ref:${refId}`,
      direction: 'download',
      phase: 'waiting',
      doneBytes: 0,
      totalBytes: 0,
    };
    this.states.set(state);
    let leave: (() => void) | undefined;
    try {
      scopeCheck(scope);
      requireMedia(mediaId(refId), 'scope', 'Invalid media reference ID');
      if (expected)
        requireMedia(
          hashId(expected.sha256) &&
            typeof expected.slot === 'string' &&
            expected.slot.length > 0 &&
            expected.slot.length <= 400,
          'scope',
          'Invalid expected operation media identity',
        );
      const version = this.#deps.access.version(scope.base),
        grant = await this.#deps.access.acquire(scope);
      leave = this.#enter(grant, scope);
      const guard = this.#guard(
        scope,
        grant,
        version,
        () => this.#deps.destination.confirm(scope),
        () => this.#deps.destination.current(scope),
      );
      await guard.prepare();
      const first = await this.#deps.transport.call('read', { ...scope, refId, index: 0 }, guard);
      this.#deps.access.assert(scope, grant, version);
      requireMedia(object(first), 'answer', 'Invalid media read answer');
      let ref = readMediaRef(first.manifest);
      requireMedia(
        ref.base === scope.base &&
          ref.row === scope.row &&
          ref.id === refId &&
          ref.bytes <= grant.limits.imageBytes,
        'answer',
        'Media reference belongs to another scope or exceeds its limit',
      );
      const acceptsSlot = (candidate: MediaRef): boolean =>
        !expected ||
        candidate.slot === expected.slot ||
        (!!staged &&
          expected.slot === `comment-op:${staged.oid}` &&
          /^comment:[A-Za-z0-9_-]{1,200}$/.test(candidate.slot) &&
          staged.slotProof?.({
            ...scope,
            mediaId: refId,
            sha256: candidate.sha256,
            expectedSlot: expected.slot,
            actualSlot: candidate.slot,
          }) === true);
      const sameImage = (candidate: MediaRef): boolean =>
        sameRef({ ...candidate, slot: ref.slot }, ref) && acceptsSlot(candidate);
      requireMedia(
        !expected || (expected.sha256 === ref.sha256 && acceptsSlot(ref)),
        'scope',
        'The committed media does not match this operation target',
      );
      const chunkBytes = grant.limits.chunkBytes,
        count = chunkCount(ref.bytes, chunkBytes);
      let record: MediaCheckpoint = {
        ...scope,
        space: grant.space,
        epoch: grant.epoch,
        uploadId: `read:${ref.id}${staged ? `:${staged.oid}` : ''}`,
        direction: 'download',
        idem: ref.id,
        grant,
        ...ref,
        chunkBytes,
        done: [],
        hashes: {},
        ref,
        ...(staged ? { operationId: staged.oid } : {}),
      };
      const prior = await this.#deps.checkpoints.get(record);
      if (
        prior &&
        prior.direction === 'download' &&
        prior.chunkBytes === chunkBytes &&
        prior.ref &&
        sameRef({ ...prior.ref, slot: ref.slot }, ref)
      )
        record = { ...record, done: prior.done, hashes: prior.hashes ?? {} };
      await this.#save(record, grant, version);
      state = { ...state, phase: 'transferring', totalBytes: ref.bytes };
      this.states.set(state);
      const parts: Uint8Array[] = [];
      for (let index = 0; index < count; index++) {
        await guard.prepare();
        let data =
          index > 0 && record.done.includes(index) && hashId(record.hashes?.[String(index)])
            ? await this.#deps.checkpoints.chunk(record, index)
            : null;
        if (
          data &&
          (data.byteLength !== chunkLength(ref.bytes, index, chunkBytes) ||
            (await sha256Hex(data)) !== record.hashes![String(index)])
        )
          data = null;
        if (!data) {
          const response =
            index === 0 ? first : await this.#deps.transport.call('read', { ...scope, refId, index }, guard);
          this.#deps.access.assert(scope, grant, version);
          requireMedia(
            object(response) && response.index === index && hashId(response.sha256),
            'answer',
            'Media read envelope changed between chunks',
          );
          const manifest = readMediaRef(response.manifest);
          requireMedia(
            sameImage(manifest),
            'answer',
            'Media identity or its operation binding changed between chunks',
          );
          ref = manifest;
          record.ref = structuredClone(ref);
          data = decodeChunk(response.data, chunkLength(ref.bytes, index, chunkBytes));
          requireMedia(
            (await sha256Hex(data)) === response.sha256,
            'hash',
            'Downloaded media chunk hash mismatch',
          );
          await this.#deps.checkpoints.putChunk(record, index, data);
          if (!record.done.includes(index)) record.done.push(index);
          record.hashes![String(index)] = response.sha256;
          await this.#save(record, grant, version);
        }
        this.#deps.access.assert(scope, grant, version);
        parts.push(data);
        state = { ...state, doneBytes: parts.reduce((sum, part) => sum + part.byteLength, 0) };
        this.states.set(state);
      }
      const bytes = new Uint8Array(ref.bytes);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.byteLength;
      }
      requireMedia((await sha256Hex(bytes)) === ref.sha256, 'hash', 'Downloaded original SHA-256 mismatch');
      const checked = validateImageHeaders(bytes, `${ref.sha256}.${extensionOf(ref.mime)}`, ref.mime);
      if (!checked.ok) throw new MediaError(checked.code, checked.detail);
      requireMedia(
        checked.metadata.width === ref.width &&
          checked.metadata.height === ref.height &&
          checked.metadata.frames === ref.frames,
        'answer',
        'Downloaded headers disagree with manifest',
      );
      await guard.prepare();
      if (staged) {
        const prepared = this.#prepared(
          scope,
          ref,
          record,
          grant,
          version,
          guard,
          state,
          staged.oid,
          () => acceptsSlot(ref),
          expected?.slot ?? ref.slot,
        );
        return { ok: true, ref: structuredClone(ref), prepared };
      }
      const materialized = await this.#deps.files.materialize(
        this.#deps.destination.directory(scope),
        ref,
        bytes,
        () => {
          this.#deps.access.assert(scope, grant, version);
          requireMedia(
            this.#deps.destination.current(scope),
            'source',
            'The target row changed before materialization',
          );
        },
      );
      this.#deps.access.assert(scope, grant, version);
      await this.#deps.checkpoints.drop(record);
      this.#deps.access.assert(scope, grant, version);
      this.states.set({ ...state, file: materialized.path, phase: 'ready', doneBytes: ref.bytes, ref });
      return { ok: true, ref, path: materialized.path };
    } catch (error) {
      return this.#failure(state, error);
    } finally {
      leave?.();
    }
  }
  #prepared(
    scope: MediaScope,
    ref: MediaRef,
    record: MediaCheckpoint,
    grant: MediaGrant,
    version: number,
    guard: MediaSendGuard,
    state: FileTransferState,
    oid: string,
    slotCurrent: () => boolean,
    operationSlot: string,
  ): PreparedMedia {
    scope = { base: scope.base, row: scope.row };
    ref = structuredClone(ref);
    requireMedia(slotCurrent(), 'scope', 'The operation comment binding is no longer current');
    const operationRef = { ...ref, slot: operationSlot };
    const directory = relativeMediaPath(this.#deps.destination.directory(scope));
    const planned = relativeMediaPath(`${directory}/${ref.sha256}.${extensionOf(ref.mime)}`);
    let rolledBack = false;
    let publishedValid = true;
    const publishedConflict = (): never => {
      publishedValid = false;
      const error = new MediaError(
        'conflict',
        'The published image is missing or changed; no file was replaced',
      );
      this.#failure({ ...state, file: planned }, error);
      throw error;
    };
    let committing: Promise<{ path: string; ref: MediaRef; created: boolean }> | undefined;
    const current = (): boolean => {
      try {
        this.#deps.access.assert(scope, grant, version);
        return (
          !this.#closed &&
          !rolledBack &&
          publishedValid &&
          this.#deps.destination.current(scope) &&
          this.#deps.destination.directory(scope) === directory &&
          slotCurrent()
        );
      } catch {
        return false;
      }
    };
    const fence = (externalCheck: () => void): void => {
      requireMedia(current(), 'stopped', 'The staged image lost its operation authorization');
      externalCheck();
      requireMedia(current(), 'stopped', 'The staged image lost its operation authorization');
    };
    const readVerified = async (externalCheck: () => void): Promise<VerifiedMedia> => {
      fence(externalCheck);
      let bytes: Uint8Array;
      try {
        bytes = await (this.#deps.verificationReader ?? this.#deps.files).read(planned, ref.bytes);
      } catch {
        fence(externalCheck);
        return publishedConflict();
      }
      fence(externalCheck);
      const digest = await sha256Hex(bytes);
      fence(externalCheck);
      if (bytes.byteLength !== ref.bytes || digest !== ref.sha256) return publishedConflict();
      return { path: planned, ref: structuredClone(operationRef), sha256: digest };
    };
    const verify = async (externalCheck: () => void): Promise<VerifiedMedia> => {
      await guard.prepare();
      fence(externalCheck);
      const prior = committing;
      requireMedia(prior, 'cache', 'The staged image has not been published');
      await prior;
      fence(externalCheck);
      return readVerified(externalCheck);
    };
    return {
      oid,
      ref: structuredClone(operationRef),
      path: planned,
      current,
      commit: (externalCheck) => {
        const prior = committing;
        if (prior)
          return (async () => {
            await verify(externalCheck);
            return prior;
          })();
        committing = (async () => {
          const check = (): void => fence(externalCheck);
          const leave = this.#enter(grant, scope, false);
          try {
            await guard.prepare();
            check();
            const saved = await this.#deps.checkpoints.get(record);
            requireMedia(
              saved?.operationId === oid && saved.ref && sameRef({ ...saved.ref, slot: ref.slot }, ref),
              'cache',
              'The operation staging checkpoint is missing or changed',
            );
            const bytes = new Uint8Array(ref.bytes);
            for (let index = 0; index < chunkCount(ref.bytes, record.chunkBytes); index++) {
              const chunk = await this.#deps.checkpoints.chunk(record, index);
              requireMedia(
                chunk &&
                  chunk.byteLength === chunkLength(ref.bytes, index, record.chunkBytes) &&
                  (await sha256Hex(chunk)) === saved.hashes?.[String(index)],
                'hash',
                'Staged image chunk changed',
              );
              bytes.set(chunk, index * record.chunkBytes);
            }
            requireMedia((await sha256Hex(bytes)) === ref.sha256, 'hash', 'Staged original digest changed');
            const header = validateImageHeaders(bytes, `${ref.sha256}.${extensionOf(ref.mime)}`, ref.mime);
            requireMedia(
              header.ok &&
                header.metadata.width === ref.width &&
                header.metadata.height === ref.height &&
                header.metadata.frames === ref.frames,
              'hash',
              'Staged headers changed',
            );
            await guard.prepare();
            check();
            const file = await this.#deps.files.materialize(directory, ref, bytes, check);
            check();
            if (file.path !== planned) return publishedConflict();
            await this.#deps.checkpoints.drop(record);
            check();
            await readVerified(externalCheck);
            this.states.set({ ...state, file: file.path, phase: 'ready', doneBytes: ref.bytes, ref });
            return { ...file, ref: structuredClone(operationRef) };
          } finally {
            leave();
          }
        })().catch((error) => {
          committing = undefined;
          throw error;
        });
        return committing;
      },
      verify,
      verifyExisting: async (externalCheck) => {
        await guard.prepare();
        fence(externalCheck);
        return readVerified(externalCheck);
      },
      rollback: async () => {
        rolledBack = true;
        await this.#deps.checkpoints.drop(record);
      },
    };
  }
  /** Immediate local deny; server purge/ack is the existing configuration sync's responsibility. */
  dispose(): void {
    this.#closed = true;
  }

  async revoke(base: string): Promise<void> {
    this.#deps.access.stop(base);
    const states = this.states.list(base),
      scope = states[0] ?? { base, row: '' };
    this.states.stop(base, this.#deps.access.revocationPending(scope));
    for (const record of await this.#deps.checkpoints.list(base)) await this.#deps.checkpoints.drop(record);
  }
  async reconcile(): Promise<void> {
    for (const record of await this.#deps.checkpoints.list()) {
      let keep = false;
      try {
        const now = this.#deps.access.current(record);
        keep =
          now.pair === record.grant.pair &&
          now.space === record.space &&
          now.epoch === record.epoch &&
          now.consentAt === record.grant.consentAt &&
          now.digest === record.grant.digest;
      } catch {
        /* Explicit deny/newer/unknown policy cannot reuse old checkpoints. */
      }
      if (!keep) {
        this.#deps.access.stop(record.base);
        this.states.stop(record.base, this.#deps.access.revocationPending(record));
        await this.#deps.checkpoints.drop(record);
      }
    }
  }
}
