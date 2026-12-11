// The inbox watcher: agents without the Obsidian command line drop `<name>.json` into the inbox folder and
// the plugin takes it. One watcher serves all kinds; a module registers the handler of its kind, so modules
// stay independent. A taken request is removed; one waiting for files that sync has not brought yet is
// retried when files appear and refused after a week; a bad one goes to `rejected/` with a reason file next
// to it. A kind no handler knows is left in place for the version that knows it. The request is Buba's own
// service file, so it is read, moved and removed through the adapter.
import type { App, Plugin, TAbstractFile } from 'obsidian';
import {
  expired,
  INBOX_DIR,
  isInboxRequest,
  isInboxDraft,
  readInboxRequest,
  REJECTED_DIR,
  rejectedPaths,
  REQUEST_MAX_BYTES,
  requestName,
} from '../core/inbox/request.ts';
import { inDataDir } from '../core/storage/types.ts';

/** What a handler made of a request: taken, waiting for files (with the reason), or refused. */
export type InboxOutcome = { done: true } | { wait: string } | { refused: string };
export type InboxHandler = (request: Record<string, unknown>, path: string) => Promise<InboxOutcome>;

/** A request is taken this long after its last change: sync and editors write a file in several steps, ms. */
const SETTLE_MS = 2000;
/** Waiting requests are retried this long after the last file appeared, ms. */
const RETRY_MS = 2000;
// An acknowledgement first takes the current directory entry under a private, unique name. If another
// writer replaced it in the meantime, the replacement remains a recoverable request, including after a restart.
const PENDING_DIR = `${INBOX_DIR}/pending`;
function pendingSource(path: string): string | null {
  if (!path.startsWith(PENDING_DIR + '/')) return null;
  const name = path.slice(PENDING_DIR.length + 1);
  const match = /^[0-9a-f-]{36}_(.+)$/i.exec(name);
  if (!match) return null;
  const source = `${INBOX_DIR}/${match[1]}`;
  return isInboxRequest(source) ? source : null;
}

interface Inbox {
  kinds: Map<string, InboxHandler>;
  waiting: Set<string>;
  timers: Map<string, number>;
  retry: number | null;
}

const inboxes = new WeakMap<App, Inbox>();
/** Requests being handled right now, by the watcher or by a command reading the same file. */
const claimed = new Set<string>();

/** Takes `path` for handling; `false` if someone already has it. */
export function claimRequest(path: string): boolean {
  const key = path.toLowerCase();
  if (claimed.has(key)) return false;
  claimed.add(key);
  return true;
}

export function releaseRequest(path: string): void {
  claimed.delete(path.toLowerCase());
}

/** Registers the handler of `kind`; the first call starts the watcher once the layout is ready. */
export function registerInboxKind(plugin: Plugin, kind: string, handler: InboxHandler): void {
  const { app } = plugin;
  let inbox = inboxes.get(app);
  if (!inbox) {
    inbox = { kinds: new Map(), waiting: new Set(), timers: new Map(), retry: null };
    inboxes.set(app, inbox);
    const own = inbox;
    plugin.register(() => {
      for (const timer of own.timers.values()) window.clearTimeout(timer);
      if (own.retry !== null) window.clearTimeout(own.retry);
      inboxes.delete(app);
    });
    app.workspace.onLayoutReady(() => watch(plugin, own));
  }
  inbox.kinds.set(kind, handler);
}

function watch(plugin: Plugin, inbox: Inbox): void {
  const { vault } = plugin.app;
  const touched = (item: TAbstractFile): void => {
    if (isInboxRequest(item.path) || pendingSource(item.path)) later(plugin, inbox, item.path);
    else if (!inDataDir(item.path) && inbox.waiting.size) retryWaiting(plugin, inbox);
  };
  plugin.registerEvent(vault.on('create', touched));
  plugin.registerEvent(vault.on('modify', touched));
  plugin.registerEvent(vault.on('rename', touched));
  void scan(plugin, inbox);
}

/** Every request already in the inbox, as at startup. */
async function scan(plugin: Plugin, inbox: Inbox): Promise<void> {
  const { adapter } = plugin.app.vault;
  try {
    if (!(await adapter.exists(INBOX_DIR))) return;
    const { files } = await adapter.list(INBOX_DIR);
    const pending = (await adapter.exists(PENDING_DIR)) ? (await adapter.list(PENDING_DIR)).files : [];
    for (const path of files) if (isInboxRequest(path)) await take(plugin, inbox, path);
    for (const path of pending) if (pendingSource(path)) await take(plugin, inbox, path);
  } catch (error) {
    console.error("Buba: the inbox couldn't be read", error);
  }
}

function later(plugin: Plugin, inbox: Inbox, path: string): void {
  if (inboxes.get(plugin.app) !== inbox) return;
  const old = inbox.timers.get(path);
  if (old !== undefined) window.clearTimeout(old);
  inbox.timers.set(
    path,
    window.setTimeout(() => {
      inbox.timers.delete(path);
      void take(plugin, inbox, path);
    }, SETTLE_MS),
  );
}

function retryWaiting(plugin: Plugin, inbox: Inbox): void {
  if (inbox.retry !== null) window.clearTimeout(inbox.retry);
  inbox.retry = window.setTimeout(() => {
    inbox.retry = null;
    void (async () => {
      for (const path of [...inbox.waiting]) await take(plugin, inbox, path);
    })();
  }, RETRY_MS);
}

type RequestVersion = { size: number; mtime: number };
async function matches(
  app: App,
  path: string,
  original: RequestVersion,
  text: string | null,
): Promise<boolean> {
  const { adapter } = app.vault;
  const current = await adapter.stat(path);
  return (
    current?.type === 'file' &&
    current.size === original.size &&
    current.mtime === original.mtime &&
    (text === null || (await adapter.read(path)) === text)
  );
}

/** Detach before acknowledging, so checking bytes and then removing a reused public name cannot erase its successor. */
async function detach(app: App, path: string): Promise<string> {
  if (pendingSource(path)) return path;
  const { adapter } = app.vault;
  let held: string;
  if (isInboxDraft(path)) held = `${INBOX_DIR}/${crypto.randomUUID()}.json.tmp`;
  else {
    if (!(await adapter.exists(PENDING_DIR))) {
      try {
        await adapter.mkdir(PENDING_DIR);
      } catch (error) {
        if (!(await adapter.exists(PENDING_DIR))) throw error;
      }
    }
    held = `${PENDING_DIR}/${crypto.randomUUID()}_${requestName(path)}`;
  }
  await adapter.rename(path, held);
  return held;
}

/** Complete an explicit passport command. A concurrently replaced draft remains a valid file= argument. */
export async function finishPassportFile(
  plugin: Plugin,
  file: string,
  original: RequestVersion,
  text: string,
): Promise<string | null> {
  const { app } = plugin;
  const held = (await matches(app, file, original, text)) ? await detach(app, file) : file;
  if (held !== file && (await matches(app, held, original, text))) {
    await app.vault.adapter.remove(held);
    return null;
  }
  const inbox = inboxes.get(app);
  if (inbox && !isInboxDraft(held)) later(plugin, inbox, held);
  return held;
}

/** Handles one request; an unexpected failure leaves its bytes available for the next scan. */
async function take(plugin: Plugin, inbox: Inbox, path: string): Promise<void> {
  const source = pendingSource(path) ?? path;
  let held = path;
  if (!claimRequest(source)) return later(plugin, inbox, path);
  const { adapter } = plugin.app.vault;
  try {
    const original = await adapter.stat(path);
    if (!original || original.type !== 'file') {
      inbox.waiting.delete(path);
      return;
    }
    const text = original.size > REQUEST_MAX_BYTES ? null : await adapter.read(path);
    let outcome: InboxOutcome;
    if (text === null)
      outcome = { refused: `The request is larger than ${REQUEST_MAX_BYTES / 1024} KB, not read` };
    else {
      const reading = readInboxRequest(text);
      if (!reading.ok) outcome = { refused: `The request is ${reading.reason}` };
      else {
        const handler = inbox.kinds.get(reading.kind);
        if (!handler) return;
        outcome = await handler(reading.request, source);
      }
    }
    inbox.waiting.delete(path);
    if (!(await matches(plugin.app, path, original, text))) return later(plugin, inbox, path);
    if ('wait' in outcome) {
      if (!expired(Math.min(original.ctime, original.mtime), Date.now())) {
        inbox.waiting.add(path);
        return;
      }
      outcome = { refused: `Waited a week: ${outcome.wait}` };
    }

    held = await detach(plugin.app, path);
    if (held !== path && !(await matches(plugin.app, held, original, text)))
      return later(plugin, inbox, held);
    if ('done' in outcome) await adapter.remove(held);
    else await reject(plugin, held, source, outcome.refused);
  } catch (error) {
    console.error(
      `Buba: the inbox request ${source} could not be completed (source ${path}, acknowledgement ${held})`,
      error,
    );
  } finally {
    releaseRequest(source);
  }
}

/** Moves the request to `rejected/` and writes the reason next to it. */
async function reject(plugin: Plugin, path: string, source: string, reason: string): Promise<void> {
  const { adapter } = plugin.app.vault;
  if (!(await adapter.exists(REJECTED_DIR))) await adapter.mkdir(REJECTED_DIR);
  const { files } = await adapter.list(REJECTED_DIR);
  const taken = new Set(files.map((file) => file.toLowerCase()));
  const target = rejectedPaths(source, (each) => taken.has(each.toLowerCase()));
  await adapter.write(target.reason, `${reason}\n`);
  await adapter.rename(path, target.file);
}
