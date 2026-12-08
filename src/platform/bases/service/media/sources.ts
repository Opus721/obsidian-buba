// Read direct references of this row only. Never follow a note embed or fetch a URL.
import type { App, TFile } from 'obsidian';
import type { BubaStorage } from '../../../../core/storage/types.ts';
import { parseLink } from '../../../../core/bases/links.ts';
import { asList } from '../../../../core/bases/values.ts';
import { noteKey } from '../../../../core/bases/fields.ts';
import { locateIn } from '../../../../core/bases/paths.ts';
import { sha256Hex } from '../../../../core/link/sign.ts';
import { IMAGE_HEADER_LIMITS, type ImageMime } from '../../../../core/media/image-headers.ts';
import type { BasesStore } from '../../store.ts';
import { VaultRows } from '../snapshot.ts';
import { splitNote } from '../../../../core/bases/page-text.ts';
import { nativeInlineImageTargets, type MediaInlineCache } from './inline-native.ts';
import type { MediaBinaryFiles } from './filesystem.ts';
import { mediaScopeId, mimeOfName, requireMedia, type MediaScope } from './protocol.ts';

export interface MediaUploadSource extends MediaScope {
  requestId?: string;
  path: string;
  slot: string;
  name: string;
  mime: ImageMime;
  revision: string;
}
export interface MediaSources {
  confirm(source: MediaUploadSource): Promise<void>;
  current(source: MediaUploadSource): boolean;
  read(source: MediaUploadSource, maxBytes: number): Promise<Uint8Array>;
}
export interface HeldMediaSource extends MediaScope {
  path: string;
  slot: string;
  name: string;
  reason: 'unsupported' | 'access';
}
export interface MediaDiscovery {
  sources: MediaUploadSource[];
  held: HeldMediaSource[];
}
/** Trusted local provenance, supplied by the normal snapshot/applier owner. A raw current Markdown link is not proof.
 * The revision binds the complete row version; confirmations must use a prior established local binding, own
 * attachment or authorized stable ref, never the agent's requested path alone. No remote lookup is performed here.
 */
export interface MediaSourceLinks {
  confirm(source: MediaUploadSource): Promise<boolean>;
  current(source: MediaUploadSource): boolean;
}

export class VaultMediaSources implements MediaSources {
  readonly #app: App;
  readonly #store: BasesStore;
  readonly #rows: VaultRows;
  readonly #files: MediaBinaryFiles;
  readonly #links?: MediaSourceLinks;
  readonly #inline?: MediaInlineCache;
  readonly #confirmed = new WeakMap<MediaUploadSource, string>();
  constructor(
    app: App,
    store: BasesStore,
    comments: () => BubaStorage | undefined,
    files: MediaBinaryFiles,
    links?: MediaSourceLinks,
    inline?: MediaInlineCache,
  ) {
    this.#app = app;
    this.#store = store;
    this.#rows = new VaultRows(app, store, comments);
    this.#files = files;
    this.#links = links;
    this.#inline = inline;
  }
  #stamp(scope: MediaScope): string {
    const file = this.#rows.file(scope.base, scope.row);
    return JSON.stringify([
      file?.path,
      file?.stat.mtime,
      file?.stat.size,
      file && this.#store.rowVersion(file.path),
      this.#store.fields(scope.base),
      file && this.#rows.comments(file).map((c) => [c.id, c.first, c.edited, c.files]),
    ]);
  }
  async list(scope: MediaScope): Promise<MediaUploadSource[]> {
    return (await this.discover(scope)).sources;
  }
  async discover(scope: MediaScope): Promise<MediaDiscovery> {
    requireMedia(mediaScopeId(scope.base) && mediaScopeId(scope.row), 'scope', 'Invalid image source scope');
    const row = await this.#rows.read(scope.base, scope.row),
      file = this.#rows.file(scope.base, scope.row);
    if (!row || !file || this.#store.base(scope.base)?.agents !== true) return { sources: [], held: [] };
    const fields = this.#store
      .fields(scope.base)
      .filter((field) => field.type === 'files' && !field.archived);
    const revision = await sha256Hex(
      JSON.stringify([
        fields.map((f) => [f.id, f.prop]),
        row.fm,
        row.body,
        row.comments.map((c) => [c.id, c.first, c.files]),
      ]),
    );
    const found: MediaUploadSource[] = [];
    const held: HeldMediaSource[] = [];
    const put = (path: string, slot: string, direct = false): void => {
      if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) return;
      const target = direct
        ? this.#app.vault.getFileByPath(path)
        : this.#app.metadataCache.getFirstLinkpathDest(path, file.path);
      if (!target) return;
      const owner = locateIn(this.#store.root, target.path);
      if (owner?.baseId && owner.baseId !== scope.base) {
        held.push({
          base: scope.base,
          row: scope.row,
          path: target.path,
          slot,
          name: target.name,
          reason: 'access',
        });
        return;
      }
      const mime = mimeOfName(target.name);
      if (!mime) {
        if (!held.some((item) => item.path === target.path && item.slot === slot))
          held.push({
            base: scope.base,
            row: scope.row,
            path: target.path,
            slot,
            name: target.name,
            reason: 'unsupported',
          });
        return;
      }
      if (found.some((source) => source.path === target.path && source.slot === slot)) return;
      const source = {
        base: scope.base,
        row: scope.row,
        path: target.path,
        slot,
        name: target.name,
        mime,
        revision,
      };
      this.#confirmed.set(source, this.#stamp(scope));
      found.push(source);
    };
    for (const field of fields) {
      const key = noteKey(field.prop);
      if (key)
        for (const value of asList(row.fm[key])) {
          const link = parseLink(value);
          if (link) put(link.path, `field:${field.id}`);
        }
    }
    if (this.#inline && row.body.includes('![')) {
      const raw = await this.#app.vault.read(file);
      if (splitNote(raw).body === row.body)
        for (const target of nativeInlineImageTargets(file.path, raw, row.body, this.#inline.read(file)))
          put(target, 'inline');
    }
    for (const comment of row.comments)
      for (const path of comment.files ?? []) put(path, `comment:${comment.first ?? comment.id}`, true);
    const accepted: MediaUploadSource[] = [];
    for (const source of found) {
      // Files fields and comment.files are native attachment relations. Inline text is freely writable by an
      // agent, so it needs independently established local provenance, including for a path in this row's folder.
      if (source.slot === 'inline' && !(await this.#links?.confirm(source))) {
        held.push({ ...source, reason: 'access' });
        continue;
      }
      accepted.push(source);
    }
    return { sources: accepted, held };
  }
  async confirm(source: MediaUploadSource): Promise<void> {
    const found = (await this.list(source)).some(
      (now) =>
        now.path === source.path &&
        now.slot === source.slot &&
        now.revision === source.revision &&
        now.mime === source.mime,
    );
    requireMedia(found, 'source', 'The image is no longer a direct attachment of this row');
    this.#confirmed.set(source, this.#stamp(source));
  }
  current(source: MediaUploadSource): boolean {
    return (
      this.#confirmed.get(source) === this.#stamp(source) &&
      (source.slot !== 'inline' || this.#links?.current(source) === true)
    );
  }
  async read(source: MediaUploadSource, maxBytes: number): Promise<Uint8Array> {
    await this.confirm(source);
    const bytes = await this.#files.read(source.path, Math.min(maxBytes, IMAGE_HEADER_LIMITS.bytes));
    requireMedia(this.current(source), 'source', 'The row changed while reading its image');
    return bytes;
  }
}
