import { TFile, TFolder, type App } from 'obsidian';
import {
  AGENT_BACKUP_DIR,
  MAX_TEXT_LINKS,
  agentBackupId,
  agentDevice,
  agentId,
  agentManifest,
  encodeText,
  parseAgentManifest,
  parseTextBlob,
  spliceText,
  textDigest,
  verifyText,
  type AgentManifest,
  type AgentTextBefore,
  type AgentTextRef,
  type TextBlob,
} from '../../core/bases/agent-backup.ts';
import { KEEP_DAYS, KEEP_NEWEST } from '../../core/bases/backup.ts';
import { deviceId } from '../device.ts';

export interface AgentHead {
  file: TFile;
  device: string;
  manifest: AgentManifest;
}

interface Resolved {
  text: string;
  depth: number;
  blob: TextBlob;
}

type CacheEntry = {
  raw: string;
  baseText?: string;
  result: Resolved;
  size: number;
};

const CACHE_BYTES = 4 * 1024 * 1024;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;
const folderPath = (device: string, name: 'entries' | 'texts'): string =>
  AGENT_BACKUP_DIR + '/' + device + '/' + name;
const blobPath = (device: string, id: string): string => folderPath(device, 'texts') + '/' + id + '.json';

/** Only the writing device collects its blobs. Sync can deliver a remote blob before any manifest that uses it. */
export class AgentBackups {
  static readonly #byVault = new WeakMap<App['vault'], AgentBackups>();

  static of(app: App): AgentBackups {
    let known = this.#byVault.get(app.vault);
    if (!known) {
      known = new AgentBackups(app);
      this.#byVault.set(app.vault, known);
    }
    return known;
  }

  readonly #app: App;
  #queue: Promise<unknown> = Promise.resolve();
  #localLoaded = false;
  readonly #previous = new Map<string, AgentTextRef>();
  readonly #dedup = new Map<string, AgentTextRef>();
  readonly #bodies = new Map<string, CacheEntry>();
  #bodyBytes = 0;
  #prunedAt = -Infinity;

  constructor(app: App) {
    this.#app = app;
  }

  #exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run, run);
    this.#queue = next;
    return next;
  }

  #files(path: string): TFile[] {
    const folder = this.#app.vault.getAbstractFileByPath(path);
    return folder instanceof TFolder
      ? folder.children.filter(
          (f): f is TFile => f instanceof TFile && f.extension === 'json' && agentId(f.basename),
        )
      : [];
  }

  async #readHead(file: TFile, device: string): Promise<AgentHead> {
    const raw: unknown = JSON.parse(await this.#app.vault.read(file));
    const manifest = parseAgentManifest(raw);
    if (!manifest) throw new Error('Invalid agent backup manifest: ' + file.path);
    return { file, device, manifest };
  }

  async heads(): Promise<AgentHead[]> {
    const root = this.#app.vault.getAbstractFileByPath(AGENT_BACKUP_DIR);
    if (!(root instanceof TFolder)) return [];
    const out: AgentHead[] = [];
    for (const device of root.children) {
      if (!(device instanceof TFolder) || !agentDevice(device.name)) continue;
      for (const file of this.#files(folderPath(device.name, 'entries'))) {
        const head = await this.#readHead(file, device.name).catch(() => null);
        if (head) out.push(head);
      }
    }
    return out.sort(
      (a, b) => b.manifest.made.localeCompare(a.manifest.made) || b.file.path.localeCompare(a.file.path),
    );
  }

  async reread(head: AgentHead): Promise<AgentHead> {
    const file = this.#app.vault.getFileByPath(head.file.path);
    if (!file || !file.path.startsWith(folderPath(head.device, 'entries') + '/'))
      throw new Error('Agent backup manifest unavailable');
    return this.#readHead(file, head.device);
  }

  async #raw(device: string, id: string): Promise<{ raw: string; blob: TextBlob }> {
    const file = this.#app.vault.getFileByPath(blobPath(device, id));
    if (!file) throw new Error('Missing agent backup text: ' + id);
    const raw = await this.#app.vault.read(file);
    const blob = parseTextBlob(JSON.parse(raw));
    if (!blob) throw new Error('Invalid agent backup text: ' + id);
    return { raw, blob };
  }

  async #resolve(device: string, id: string, seen = new Set<string>()): Promise<Resolved> {
    if (seen.has(id) || seen.size > MAX_TEXT_LINKS) throw new Error('Invalid agent backup chain: ' + id);
    seen.add(id);
    const { raw, blob } = await this.#raw(device, id);
    const base = 'base' in blob ? await this.#resolve(device, blob.base, seen) : undefined;
    const key = blobPath(device, id);
    const cached = this.#bodies.get(key);
    if (cached) {
      this.#bodies.delete(key);
      this.#bodyBytes -= cached.size;
      if (cached.raw === raw && cached.baseText === base?.text) {
        this.#bodies.set(key, cached);
        this.#bodyBytes += cached.size;
        return cached.result;
      }
    }
    const text = 'text' in blob ? blob.text : spliceText(base!.text, blob.splice);
    if (text === null || !(await verifyText(text, blob)))
      throw new Error('Agent backup text failed verification: ' + id);
    const result = { text, blob, depth: base ? base.depth + 1 : 0 };
    // Count UTF-16 storage of the cached JSON, decoded text, and the exact parent used to verify it.
    const size = 2 * (text.length + raw.length + (base?.text.length ?? 0));
    if (size <= CACHE_BYTES) {
      const concurrent = this.#bodies.get(key);
      if (concurrent) this.#bodyBytes -= concurrent.size;
      this.#bodies.delete(key);
      for (const [old, entry] of this.#bodies) {
        if (this.#bodyBytes + size <= CACHE_BYTES) break;
        this.#bodies.delete(old);
        this.#bodyBytes -= entry.size;
      }
      this.#bodies.set(key, { raw, baseText: base?.text, result, size });
      this.#bodyBytes += size;
    }
    return result;
  }

  async text(device: string, ref: AgentTextRef): Promise<string> {
    return (await this.#verified(device, ref)).text;
  }

  async #verified(device: string, ref: AgentTextRef): Promise<Resolved> {
    const found = await this.#resolve(device, ref.blob);
    if (found.blob.sha256 !== ref.sha256 || found.blob.bytes !== ref.bytes)
      throw new Error('Agent backup manifest and text disagree: ' + ref.path);
    return found;
  }

  #remember(ref: AgentTextRef): void {
    this.#previous.set(ref.path, ref);
    this.#dedup.set(ref.path + '\n' + ref.sha256, ref);
  }

  async #loadLocal(device: string): Promise<void> {
    if (this.#localLoaded) return;
    const out: AgentHead[] = [];
    for (const f of this.#files(folderPath(device, 'entries'))) {
      const head = await this.#readHead(f, device).catch(() => null);
      if (head) out.push(head);
    }
    out.sort(
      (a, b) => a.manifest.made.localeCompare(b.manifest.made) || a.file.path.localeCompare(b.file.path),
    );
    for (const head of out) for (const ref of head.manifest.kept) this.#remember(ref);
    this.#localLoaded = true;
  }

  async #create(dir: string, id: string, data: string): Promise<TFile> {
    const { vault } = this.#app;
    let path = '';
    for (const part of dir.split('/')) {
      path = path ? path + '/' + part : part;
      if (vault.getAbstractFileByPath(path) instanceof TFolder) continue;
      try {
        await vault.createFolder(path);
      } catch (error) {
        if (!(vault.getAbstractFileByPath(path) instanceof TFolder)) throw error;
      }
    }
    const file = await vault.create(dir + '/' + id + '.json', data);
    if ((await vault.read(file)) !== data) throw new Error('Agent backup failed readback: ' + file.path);
    return file;
  }

  keep(
    meta: Pick<AgentManifest, 'build' | 'label' | 'made'>,
    texts: readonly AgentTextBefore[],
  ): Promise<string> {
    return this.#exclusive(async () => {
      const device = deviceId(this.#app);
      await this.#loadLocal(device);
      const refs: AgentTextRef[] = [];
      const latest = new Map<string, AgentTextRef>();
      const hashes = new Map<string, AgentTextRef>();
      for (const item of texts) {
        const digest = await textDigest(item.before);
        const hashKey = item.path + '\n' + digest.sha256;
        const known = hashes.get(hashKey) ?? this.#dedup.get(hashKey);
        const verified = known && (await this.#verified(device, known).catch(() => null));
        let blob: string;
        if (known && verified && verified.text === item.before) blob = known.blob;
        else {
          const previous = latest.get(item.path) ?? this.#previous.get(item.path);
          const base = previous && (await this.#verified(device, previous).catch(() => null));
          blob = agentBackupId();
          await this.#create(
            folderPath(device, 'texts'),
            blob,
            encodeText(item.before, digest, previous && base ? { id: previous.blob, ...base } : undefined),
          );
          const read = await this.#resolve(device, blob);
          if (read.text !== item.before) throw new Error('Agent backup preimage changed on disk');
        }
        const { path, oid, targetBodyHash } = item;
        const ref = {
          path,
          oid,
          ...digest,
          blob,
          ...(targetBodyHash === undefined ? {} : { targetBodyHash }),
        };
        latest.set(path, ref);
        hashes.set(hashKey, ref);
        refs.push(ref);
      }
      const manifest = agentManifest(meta, refs);
      if (!parseAgentManifest(manifest)) throw new Error('Invalid agent backup preimages');
      const file = await this.#create(
        folderPath(device, 'entries'),
        agentBackupId(),
        JSON.stringify(manifest),
      );
      for (const ref of refs) this.#remember(ref);
      return file.path;
    });
  }

  pruneAfterWrite(allowed: () => boolean): void {
    const now = new Date();
    if (now.getTime() - this.#prunedAt < KEEP_MS / KEEP_DAYS / 24) return;
    this.#prunedAt = now.getTime();
    void this.prune(now, allowed).catch((error: unknown) =>
      console.error('Buba: old agent backups not removed', error),
    );
  }

  prune(now: Date, allowed: () => boolean): Promise<string[]> {
    return this.#exclusive(async () => {
      if (!allowed()) return [];
      const device = deviceId(this.#app);
      const files = this.#files(folderPath(device, 'entries'));
      const heads: AgentHead[] = [];
      for (const file of files) {
        const head = await this.#readHead(file, device).catch(() => null);
        // Unknown or damaged manifests might name any blob under this device.
        if (!head) return [];
        heads.push(head);
      }
      heads.sort(
        (a, b) => b.manifest.made.localeCompare(a.manifest.made) || b.file.path.localeCompare(a.file.path),
      );
      const since = now.getTime() - KEEP_MS;
      const blobs = this.#files(folderPath(device, 'texts'));
      const remove = heads.filter((head, i) => i >= KEEP_NEWEST && Date.parse(head.manifest.made) < since);
      const doomed = new Set(remove.map((head) => head.file.path));
      const refs = new Set(heads.flatMap((head) => head.manifest.kept.map((ref) => ref.blob)));
      // No expired heads and no potential unreferenced blobs: no reason to open a text file at startup.
      if (!remove.length && blobs.every((blob) => refs.has(blob.basename))) return [];
      const keep = new Set<string>();
      const trace = async (id: string, depth: number, chain: Set<string>): Promise<void> => {
        if (depth > MAX_TEXT_LINKS || chain.has(id)) throw new Error('Invalid retained agent backup chain');
        if (keep.has(id)) return;
        const { blob } = await this.#raw(device, id);
        chain.add(id);
        if ('base' in blob) await trace(blob.base, depth + 1, chain);
        chain.delete(id);
        keep.add(id);
      };
      for (const head of heads) {
        if (doomed.has(head.file.path)) continue;
        for (const ref of head.manifest.kept) await trace(ref.blob, 0, new Set());
      }
      const out: string[] = [];
      for (const { file: f } of remove) {
        if (!allowed()) return out;
        await this.#app.fileManager.trashFile(f);
        out.push(f.path);
      }
      for (const f of blobs) {
        if (!allowed()) return out;
        if (keep.has(f.basename)) continue;
        await this.#app.fileManager.trashFile(f);
        out.push(f.path);
      }
      if (out.length) {
        this.#previous.clear();
        this.#dedup.clear();
        this.#localLoaded = false;
      }
      return out;
    });
  }
}
