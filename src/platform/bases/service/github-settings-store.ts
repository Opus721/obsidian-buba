// Device-local recoverable intent + Obsidian's guarded process for the two canonical vault files. No settings
// entrypoint enables format3 until compatible G0 readers are installed. An uncertain recovery stops, never rolls
// a policy back or publishes a grant after a binding/schema change. The intent is in IndexedDB, outside Sync.
import { openDB } from 'idb';
import { type App, TFile } from 'obsidian';
import { BASES_FORMAT, parseBase } from '../../../core/bases/base.ts';
import { baseRefusal } from '../../../core/bases/access.ts';
import { basePaths } from '../../../core/bases/paths.ts';
import { evaluateGithubConfig, githubNeedsFormat3 } from '../../../core/bases/github-config.ts';
import {
  GithubSettingsConflict,
  changeFeaturePolicy,
  latestFeaturePolicy,
  readFeaturePolicy,
  readImagesConsent,
  settingsSourceKey as settingsSnapshotKey,
} from '../../../core/link/features.ts';
import { sha256Hex, newNonce } from '../../../core/link/sign.ts';
import { stableJson } from '../../../core/link/wire.ts';
import { JOURNAL_DIR } from '../../../core/storage/types.ts';
import type {
  FeatureSettingsRuntime,
  GithubSettingsPort,
  GithubSettingsSnapshot,
  GithubSettingsWrite,
  SettingsScope,
} from '../../../bases/github-base-settings.ts';
import type { BasesStore } from '../store.ts';
import { openRecordPath } from './opened.ts';

const DB_KEY = 'buba-github-settings-db';
const DRAFTS = `${JOURNAL_DIR}/.github-settings-drafts`;
const queues = new WeakMap<object, Promise<unknown>>();
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const validBase = (base: string) => /^[A-Za-z0-9_-]{1,64}$/.test(base);
type Source = {
  snapshot: GithubSettingsSnapshot;
  baseText: string;
  policyText: string | null;
  schemaText: string;
};
interface Intent {
  v: 1;
  base: string;
  before: Source;
  afterBase: string;
  afterPolicy: string | null;
  cause: GithubSettingsWrite['cause'];
  mode?: 'configuration' | 'images-revoke';
}
/** Injected only in tests. The production store below uses durable IndexedDB puts. */
export interface GithubSettingsLocal {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  close?(): void;
}
export interface GithubSettingsDiskOptions {
  store: BasesStore;
  device: string;
  scope(): SettingsScope | null;
  runtime(base: string): FeatureSettingsRuntime;
  stopImages(base: string): void;
  beginImagesChoice?(base: string, previousPolicy: unknown): object | null;
  finishImagesChoice?(base: string, token: object, committedPolicy: unknown): void;
  onChange?(base: string, listener: () => void): () => void;
  now(): string;
  /** G7 sets this only after the compatible base/row guards and readers have passed their gate. Default false. */
  compatibleReaders?: () => boolean;
  local?: GithubSettingsLocal;
}
export class GithubSettingsRecovery extends Error {
  constructor(base: string, why: string) {
    super(`GitHub settings for ${base} need recovery: ${why}`);
  }
}
export interface GithubSettingsDisk extends GithubSettingsPort {
  dispose(): void;
}

async function localStore(app: App, device: string): Promise<GithubSettingsLocal> {
  let id: unknown = app.loadLocalStorage(DB_KEY);
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(id)) {
    id = newNonce();
    app.saveLocalStorage(DB_KEY, id);
    if (app.loadLocalStorage(DB_KEY) !== id)
      throw new Error('GitHub settings database identity was not saved');
  }
  const db = await openDB(`${DB_KEY}-${String(id)}-${device}`, 1, {
    upgrade(database) {
      database.createObjectStore('state');
    },
  });
  return {
    get: (key) => db.get('state', key),
    put: async (key, value) => {
      await db.put('state', value, key);
    },
    remove: (key) => db.delete('state', key),
    close: () => db.close(),
  };
}

/** Normal production adapter. G7 owns registration/lifetime and feeds the verified runtime/scope. */
export function githubSettingsStore(options: GithubSettingsDiskOptions): GithubSettingsDisk {
  const { store } = options,
    { app } = store,
    { adapter } = app.vault;
  let local: Promise<GithubSettingsLocal> | null = null;
  let disposed = false;
  const state = () =>
    (local ??= options.local ? Promise.resolve(options.local) : localStore(app, options.device));
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = (queues.get(adapter) ?? Promise.resolve()).then(work, work);
    queues.set(
      adapter,
      next.catch(() => undefined),
    );
    return next;
  };
  const readText = async (path: string): Promise<string | null> => {
    if (!(await adapter.exists(path))) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(await adapter.readBinary(path));
  };
  const source = async (base: string, denyView = false): Promise<Source> => {
    if (disposed) throw new Error('GitHub settings store is closed');
    if (!validBase(base)) throw new RangeError('base ID');
    const scope = structuredClone(options.scope());
    const paths = basePaths(base, store.root);
    const baseText = await readText(paths.json),
      policyText = await readText(openRecordPath(base));
    if (baseText === null) throw new Error('Missing base');
    const raw: unknown = JSON.parse(baseText);
    if (!object(raw) || raw.id !== base) throw new Error('Invalid base');
    const schemas: unknown[] = [],
      texts: [string, string][] = [];
    if (await adapter.exists(paths.schema)) {
      const listed = await adapter.list(paths.schema);
      for (const path of [...listed.files].filter((path) => path.endsWith('.json')).sort()) {
        const text = await readText(path);
        if (text === null) throw new GithubSettingsConflict();
        try {
          schemas.push(JSON.parse(text));
        } catch {
          // Unknown source evidence never authorizes automation; a policy-only revoke can still proceed.
          schemas.push(null);
        }
        texts.push([path, text]);
      }
    }
    if (!denyView && stableJson(scope) !== stableJson(options.scope())) throw new GithubSettingsConflict();
    const schemaText = stableJson(texts);
    const generation = await sha256Hex(stableJson({ baseText, policyText, schemaText, scope }));
    if (!denyView && stableJson(scope) !== stableJson(options.scope())) throw new GithubSettingsConflict();
    if (
      (!denyView && (await readText(paths.json)) !== baseText) ||
      (await readText(openRecordPath(base))) !== policyText
    )
      throw new GithubSettingsConflict();
    for (const [path, text] of denyView ? [] : texts)
      if ((await readText(path)) !== text) throw new GithubSettingsConflict();
    if (!denyView && (await adapter.exists(paths.schema))) {
      const after = (await adapter.list(paths.schema)).files.filter((path) => path.endsWith('.json')).sort();
      if (stableJson(after) !== stableJson(texts.map(([path]) => path))) throw new GithubSettingsConflict();
    } else if (!denyView && texts.length) throw new GithubSettingsConflict();
    return {
      baseText,
      policyText,
      schemaText,
      snapshot: {
        base: raw,
        schemas,
        policy: policyText === null ? null : JSON.parse(policyText),
        generation,
        scope,
      },
    };
  };
  const checkWritable = (base: string, raw: Record<string, unknown>, next: Record<string, unknown>) => {
    const info = parseBase(raw);
    if (!info || info.id !== base || info.migrating)
      throw new GithubSettingsRecovery(base, 'base unavailable');
    if (
      (Number(raw.version ?? 1) >= 3 || Number(next.version ?? 1) >= 3) &&
      (BASES_FORMAT < 3 || !options.compatibleReaders?.())
    )
      throw new GithubSettingsRecovery(base, 'compatible format3 readers are not enabled');
    const refusal = baseRefusal(info, 'structure-write', store.newer(base));
    if (refusal) throw new GithubSettingsRecovery(base, refusal);
  };
  const scopeStill = (expected: Source) =>
    !disposed && stableJson(expected.snapshot.scope) === stableJson(options.scope());
  const writeCanonical = async (
    base: string,
    path: string,
    before: string | null,
    after: string,
    expected: Source,
    denyOnly = false,
  ) => {
    if (!denyOnly && !scopeStill(expected)) throw new GithubSettingsConflict();
    const file = app.vault.getFileByPath(path);
    if (before !== null) {
      if (!(file instanceof TFile)) throw new GithubSettingsRecovery(base, 'file index is not ready');
      await app.vault.process(file, (current) => {
        if ((!denyOnly && !scopeStill(expected)) || current !== before) throw new GithubSettingsConflict();
        return after;
      });
    } else {
      // copy is the existing exclusive-create primitive (the pairing writer uses the same contract).
      for (const dir of [JOURNAL_DIR, `${JOURNAL_DIR}/agents-open`, DRAFTS]) {
        if (!(await adapter.exists(dir))) {
          try {
            await adapter.mkdir(dir);
          } catch (error) {
            if (!(await adapter.exists(dir))) throw error;
          }
        }
      }
      const draft = `${DRAFTS}/${base}-${newNonce()}.json`;
      await adapter.write(draft, after);
      if ((await readText(draft)) !== after || (!denyOnly && !scopeStill(expected)))
        throw new GithubSettingsConflict();
      try {
        await adapter.copy(draft, path);
      } finally {
        if ((await readText(draft)) === after) await adapter.remove(draft);
      }
    }
    if ((await readText(path)) !== after) throw new GithubSettingsRecovery(base, 'write readback mismatch');
  };
  const floor = async (base: string, policy: unknown, update: boolean) => {
    const db = await state(),
      known = readFeaturePolicy(policy),
      saved = await db.get(`policy:${base}`);
    if (saved !== undefined) {
      const old = readFeaturePolicy(saved);
      if (!old || !known) throw new GithubSettingsRecovery(base, 'policy was removed or is unknown');
      const latest = latestFeaturePolicy(old, known);
      if (!latest || stableJson(latest) !== stableJson(known))
        throw new GithubSettingsRecovery(base, 'older or conflicting policy cannot restore permission');
    }
    if (known && update) await db.put(`policy:${base}`, known);
  };
  const settle = async (intent: Intent, journalKey: string) => {
    const base = intent.base;
    if (
      intent.v !== 1 ||
      !validBase(base) ||
      !object(intent.before) ||
      typeof intent.afterBase !== 'string' ||
      (intent.afterPolicy !== null && typeof intent.afterPolicy !== 'string')
    )
      throw new GithubSettingsRecovery(base, 'unknown intent');
    const revoke = intent.mode === 'images-revoke';
    if (!revoke && !scopeStill(intent.before))
      throw new GithubSettingsRecovery(base, 'service binding changed');
    if (intent.mode !== undefined && intent.mode !== 'configuration' && !revoke)
      throw new GithubSettingsRecovery(base, 'unknown intent mode');
    const current = await source(base, revoke);
    if (!revoke && current.schemaText !== intent.before.schemaText)
      throw new GithubSettingsRecovery(base, 'schema changed during the operation');
    const nextBase: unknown = JSON.parse(intent.afterBase);
    if (!object(nextBase)) throw new GithubSettingsRecovery(base, 'invalid intended base');
    const original: unknown = JSON.parse(intent.before.baseText);
    if (!object(original) || original.id !== base || nextBase.id !== base)
      throw new GithubSettingsRecovery(base, 'invalid intent identity');
    const beforeRest = { ...original },
      afterRest = { ...nextBase };
    delete beforeRest.github;
    delete beforeRest.version;
    delete afterRest.github;
    delete afterRest.version;
    if (
      stableJson(beforeRest) !== stableJson(afterRest) ||
      Number(nextBase.version ?? 1) < Number(original.version ?? 1)
    )
      throw new GithubSettingsRecovery(base, 'intent changes unrelated base metadata or lowers its version');
    const priorPolicy =
      intent.before.policyText === null ? null : readFeaturePolicy(JSON.parse(intent.before.policyText));
    const intendedPolicy =
      intent.afterPolicy === null ? null : readFeaturePolicy(JSON.parse(intent.afterPolicy));
    if (
      !intendedPolicy ||
      intendedPolicy.base !== base ||
      (intendedPolicy.on !== (priorPolicy?.on ?? false) && !(revoke && intendedPolicy.on === false)) ||
      (priorPolicy && intendedPolicy.at <= priorPolicy.at)
    )
      throw new GithubSettingsRecovery(base, 'invalid intended control version');
    if (revoke) {
      if (intent.afterBase !== intent.before.baseText)
        throw new GithubSettingsRecovery(base, 'revoke intent changes base');
      const expectedDeny = changeFeaturePolicy(
        priorPolicy ?? undefined,
        { kind: 'images', on: false },
        {
          base,
          dev: intendedPolicy.dev,
          at: intendedPolicy.at,
          ...intent.before.snapshot.scope,
        },
      );
      if (!intendedPolicy.on) expectedDeny.on = false;
      // A stale restored policy can be narrowed without renewing an older GitHub control grant.
      if (stableJson(intendedPolicy.github) === stableJson(priorPolicy?.github))
        expectedDeny.github = priorPolicy?.github;
      if (stableJson(expectedDeny) !== stableJson(intendedPolicy))
        throw new GithubSettingsRecovery(base, 'revoke intent is not deny-only');
    } else checkWritable(base, current.snapshot.base, nextBase);
    const paths = basePaths(base, store.root);
    // Policy first: during an interrupted map update the old schema/config cannot match this new digest.
    if (current.policyText !== intent.afterPolicy) {
      if (current.policyText !== intent.before.policyText || intent.afterPolicy === null)
        throw new GithubSettingsRecovery(base, 'policy changed during the operation');
      await writeCanonical(
        base,
        openRecordPath(base),
        current.policyText,
        intent.afterPolicy,
        intent.before,
        revoke,
      );
    }
    const latest = await source(base, revoke);
    if (
      latest.policyText !== intent.afterPolicy ||
      (!revoke && latest.schemaText !== intent.before.schemaText) ||
      (!revoke && !scopeStill(intent.before))
    )
      throw new GithubSettingsRecovery(base, 'source changed after policy write');
    if (!revoke && latest.baseText !== intent.afterBase) {
      if (latest.baseText !== intent.before.baseText)
        throw new GithubSettingsRecovery(base, 'base changed during the operation');
      await writeCanonical(base, paths.json, latest.baseText, intent.afterBase, intent.before);
    }
    const verified = await source(base, revoke);
    if (
      (!revoke && verified.baseText !== intent.afterBase) ||
      verified.policyText !== intent.afterPolicy ||
      (!revoke && verified.schemaText !== intent.before.schemaText)
    )
      throw new GithubSettingsRecovery(base, 'commit verification failed');
    await floor(base, verified.snapshot.policy, true);
    await (await state()).remove(journalKey);
    if (!revoke) await store.reloadBase(base);
  };
  const recoverKey = async (base: string, key: string) => {
    const raw = await (await state()).get(key);
    if (raw === undefined) return false;
    if (!object(raw) || raw.base !== base) throw new GithubSettingsRecovery(base, 'unknown local intent');
    await settle(raw as unknown as Intent, key);
    return true;
  };
  const recover = async (base: string) => {
    const denied = await recoverKey(base, `revoke:${base}`);
    const config = await recoverKey(base, `intent:${base}`);
    return denied || config;
  };
  const pendingDenyPolicy = (raw: unknown, base: string) => {
    if (
      !object(raw) ||
      raw.v !== 1 ||
      raw.base !== base ||
      raw.mode !== 'images-revoke' ||
      typeof raw.afterPolicy !== 'string'
    )
      return null;
    try {
      return readFeaturePolicy(JSON.parse(raw.afterPolicy));
    } catch {
      return null;
    }
  };
  return {
    device: options.device,
    dispose: () => {
      disposed = true;
      void local?.then((db) => db.close?.());
    },
    now: options.now.bind(options),
    runtime: options.runtime.bind(options),
    stopImages: options.stopImages.bind(options),
    ...(options.beginImagesChoice ? { beginImagesChoice: options.beginImagesChoice.bind(options) } : {}),
    ...(options.finishImagesChoice ? { finishImagesChoice: options.finishImagesChoice.bind(options) } : {}),
    ...(options.onChange ? { onChange: options.onChange.bind(options) } : {}),
    read: (base) =>
      serial(async () => {
        await recover(base);
        const current = await source(base);
        await floor(base, current.snapshot.policy, true);
        return current.snapshot;
      }),
    readImages: (base) =>
      serial(async () => {
        // A failed configuration transaction is deliberately not recovered on this lane.
        try {
          await recoverKey(base, `revoke:${base}`);
        } catch {
          /* checked negative may supersede its own older deny */
        }
        const db = await state(),
          legacy = await db.get(`intent:${base}`);
        if (object(legacy) && legacy.mode === 'images-revoke') {
          try {
            await recoverKey(base, `intent:${base}`);
          } catch {
            /* a new negative still remains available */
          }
        }
        const current = await source(base, true);
        const saved = readFeaturePolicy(await db.get(`policy:${base}`));
        const config = await db.get(`intent:${base}`),
          pending = await db.get(`revoke:${base}`);
        const times = [saved?.at, pendingDenyPolicy(config, base)?.at, pendingDenyPolicy(pending, base)?.at]
          .filter((at): at is string => at !== undefined)
          .sort();
        return {
          ...current.snapshot,
          ...(config !== undefined || pending !== undefined ? { configurationBlocked: true } : {}),
          ...(times.length ? { revokeAfter: times.at(-1)! } : {}),
        };
      }),
    commit: (base, change) =>
      serial(async () => {
        const revoke = change.mode === 'images-revoke';
        if (!revoke && (await recover(base))) throw new GithubSettingsConflict();
        const before = await source(base, revoke);
        if (!revoke) await floor(base, before.snapshot.policy, false);
        const expectedMatches = revoke
          ? stableJson(before.snapshot.policy) === stableJson(change.expected.policy) &&
            change.expected.base.id === base
          : settingsSnapshotKey(before.snapshot) === settingsSnapshotKey(change.expected);
        if (!expectedMatches) throw new GithubSettingsConflict();
        const candidate: Record<string, unknown> = {
          ...before.snapshot.base,
          ...(revoke ? {} : { github: structuredClone(change.github) }),
        };
        const evaluated = revoke ? null : await evaluateGithubConfig(candidate, before.snapshot.schemas);
        if (!revoke && evaluated?.kind !== 'known')
          throw new GithubSettingsRecovery(base, 'configuration is unknown');
        const needs = !revoke && evaluated?.kind === 'known' && githubNeedsFormat3(evaluated.config) ? 3 : 1;
        const next = {
          ...candidate,
          ...(Math.max(Number(candidate.version ?? 1), needs) > 1
            ? { version: Math.max(Number(candidate.version ?? 1), needs) }
            : {}),
        };
        if (!revoke) checkWritable(base, before.snapshot.base, next);
        let policy = change.policy
          ? readFeaturePolicy(change.policy)
          : readFeaturePolicy(before.snapshot.policy);
        const previous = readFeaturePolicy(before.snapshot.policy);
        if (revoke) {
          if (!policy || readImagesConsent(policy.images)?.on !== false)
            throw new GithubSettingsRecovery(base, 'revoke is not denied');
          policy = changeFeaturePolicy(
            previous ?? undefined,
            { kind: 'images', on: false },
            { base, dev: options.device, at: policy.at, ...before.snapshot.scope },
          );
          const db = await state(),
            saved = readFeaturePolicy(await db.get(`policy:${base}`));
          const times = [
            saved?.at,
            pendingDenyPolicy(await db.get(`intent:${base}`), base)?.at,
            pendingDenyPolicy(await db.get(`revoke:${base}`), base)?.at,
          ]
            .filter((at): at is string => at !== undefined)
            .sort();
          const after = times.at(-1);
          if (after && policy.at <= after) {
            policy = changeFeaturePolicy(
              previous ?? undefined,
              { kind: 'images', on: false },
              {
                base,
                dev: options.device,
                at: new Date(Date.parse(after) + 1).toISOString(),
                ...before.snapshot.scope,
              },
            );
            policy.github = previous?.github;
            if (saved && !saved.on) policy.on = false;
          }
          if (saved && (!previous || saved.at > previous.at)) {
            // Revoking an older restored file cannot renew its old GitHub grant or reopen a newer closure.
            policy.github = previous?.github;
            if (!saved.on) policy.on = false;
          }
        }
        if (!policy || policy.base !== base || (previous && policy.at <= previous.at))
          throw new GithubSettingsRecovery(base, 'policy version did not advance');
        const intent: Intent = {
          v: 1,
          base,
          before,
          afterBase: revoke ? before.baseText : JSON.stringify(next, null, 2) + '\n',
          afterPolicy: JSON.stringify(policy) + '\n',
          cause: change.cause,
          ...(revoke ? { mode: 'images-revoke' as const } : {}),
        };
        const run = async () => {
          const check = await source(base, revoke);
          if (
            revoke
              ? check.policyText !== before.policyText
              : settingsSnapshotKey(check.snapshot) !== settingsSnapshotKey(before.snapshot)
          )
            throw new GithubSettingsConflict();
          const key = revoke ? `revoke:${base}` : `intent:${base}`;
          await (await state()).put(key, intent);
          await settle(intent, key);
        };
        if (Number(before.snapshot.base.version ?? 1) < needs) {
          if (!store.backups) throw new GithubSettingsRecovery(base, 'backup service is unavailable');
          await store.backups.around('github-config', 'GitHub status configuration', [], async (backup) => {
            await backup.keep([basePaths(base, store.root).json, openRecordPath(base)]);
            await run();
          });
        } else await run();
      }),
  };
}
