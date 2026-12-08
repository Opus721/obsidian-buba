import type { TFile } from 'obsidian';
import { noteKey } from '../../../../core/bases/fields.ts';
import { locateIn } from '../../../../core/bases/paths.ts';
import { LINE_MAX } from '../../../../core/bases/log/value.ts';
import { STATUS_RECEIPT_KEY } from '../../../../core/bases/row-format.ts';
import { exactCanonicalJson } from '../../../../core/link/canonical.ts';
import type { Frontmatter } from '../../../../core/bases/row.ts';
import type { BasesStore } from '../../store.ts';
import type { GitHubObservationController } from './controller.ts';
import { OBSERVATION_LIMITS } from './store.ts';
import {
  unboundScope,
  type AppliedObservationPermit,
  type ObservationPreparation,
  type ObservationScope,
  type ObservationStorageScope,
} from './types.ts';
import type { GitHubStatusPayload } from '../../../../core/link/github-proof.ts';

export type ProtectedStatus =
  { field: string; kind: 'pending' } | { field: string; kind: 'handled'; value: unknown };
/** pending protects a row3/receipt before pairing supplies a truthful origin/space. Null means truly untracked. */
export type GitHubRowTracking = ObservationScope | { kind: 'pending'; field: string } | null;
export interface RowHistoryGitHub {
  capture(
    store: BasesStore,
    file: TFile,
    fm: Frontmatter,
    authored?: boolean,
    before?: Frontmatter,
  ): Promise<void> | null;
  beforeCheck(store: BasesStore, file: TFile): Promise<ProtectedStatus | null>;
  flush(): Promise<void>;
  beforeApplied(
    store: BasesStore,
    file: TFile,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<AppliedObservationPermit>;
  applied(
    store: BasesStore,
    file: TFile,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<ObservationPreparation>;
}
/** resolve returns the tracked scope even while its pair/proof/context is unavailable; null means not tracked. */
export class GitHubRowHistoryBridge implements RowHistoryGitHub {
  readonly #controller: GitHubObservationController;
  readonly #resolve: (store: BasesStore, file: TFile) => GitHubRowTracking;
  readonly #jobs = new Set<Promise<void>>();
  readonly #failed = new Set<string>();
  readonly #last = new Map<string, string>();
  constructor(
    controller: GitHubObservationController,
    resolve: (store: BasesStore, file: TFile) => GitHubRowTracking,
  ) {
    this.#controller = controller;
    this.#resolve = resolve;
  }
  #scope(store: BasesStore, file: TFile): { scope: ObservationStorageScope; key: string } | null {
    const resolved = this.#resolve(store, file);
    if (!resolved) return null;
    const at = locateIn(store.root, file.path);
    if ('kind' in resolved && (at?.kind !== 'row' || !at.rowId)) return null;
    const scope =
      'kind' in resolved
        ? unboundScope({ base: at!.baseId, row: at!.rowId!, field: resolved.field })
        : resolved;
    if (!scope || store.base(scope.base)?.role?.fields.status !== scope.field) return null;
    const field = store.fields(scope.base).find((value) => value.id === scope.field);
    const key = field ? noteKey(field.prop) : null;
    return key ? { scope, key } : null;
  }
  capture(
    store: BasesStore,
    file: TFile,
    fm: Frontmatter,
    authored = false,
    before?: Frontmatter,
  ): Promise<void> | null {
    const found = this.#scope(store, file);
    if (!found) return null;
    const { scope, key } = found,
      value = fm[key] ?? null,
      receipt = fm[STATUS_RECEIPT_KEY] ?? null;
    const beforeText = before ? exactCanonicalJson(before[key] ?? null, OBSERVATION_LIMITS.rowBytes) : null;
    const nowText = exactCanonicalJson(value, OBSERVATION_LIMITS.rowBytes);
    if (authored && (!before || (beforeText !== null && beforeText === nowText))) return null;
    const id = JSON.stringify(scope),
      print = exactCanonicalJson([value, receipt], OBSERVATION_LIMITS.rowBytes);
    if (!authored && print !== null && this.#last.get(id) === print) return null;
    if (print !== null && print.length <= LINE_MAX) {
      if (this.#last.size >= 256 && !this.#last.has(id)) this.#last.delete(this.#last.keys().next().value!);
      this.#last.set(id, print);
    }
    // controller.capture freezes synchronously before IndexedDB's first await, so quiet-time never coalesces ABA.
    const job =
      'kind' in scope
        ? this.#controller.store.capture(scope, {
            now: value,
            receipt,
            authored,
            confirmed: authored,
            ...(authored ? { was: before?.[key] ?? null } : {}),
          })
        : this.#controller.capture(scope, value, receipt, authored, before?.[key] ?? null, authored);
    this.#jobs.add(job);
    void job.catch(() => this.#failed.add(id)).finally(() => this.#jobs.delete(job));
    return job;
  }
  async beforeCheck(store: BasesStore, file: TFile): Promise<ProtectedStatus | null> {
    const found = this.#scope(store, file);
    if (!found) return null;
    const { scope } = found;
    await this.flush();
    if ('kind' in scope) return { field: scope.field, kind: 'pending' };
    if (this.#failed.has(JSON.stringify(scope))) return { field: scope.field, kind: 'pending' };
    const result: ObservationPreparation = await this.#controller.prepare(scope);
    if (result.kind === 'pending') return { field: scope.field, kind: 'pending' };
    let record;
    try {
      record = await this.#controller.store.read(scope);
    } catch {
      return { field: scope.field, kind: 'pending' };
    }
    if (
      !record.baseline ||
      record.pending.length ||
      record.generation !== result.token.observationGeneration ||
      !this.#controller.current(result.token)
    )
      return { field: scope.field, kind: 'pending' };
    return { field: scope.field, kind: 'handled', value: record.baseline.value };
  }
  async applied(
    store: BasesStore,
    file: TFile,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<ObservationPreparation> {
    const found = this.#scope(store, file);
    if (!found) return { kind: 'pending', why: 'github-observation-not-tracked' };
    if ('kind' in found.scope) return { kind: 'pending', why: 'github-observation-unbound-scope' };
    await this.flush();
    if (this.#failed.has(JSON.stringify(found.scope)))
      return { kind: 'pending', why: 'github-observation-persistence' };
    return this.#controller.applied(found.scope, expected, proof);
  }
  async beforeApplied(
    store: BasesStore,
    file: TFile,
    expected: GitHubStatusPayload,
    proof: unknown,
  ): Promise<AppliedObservationPermit> {
    const found = this.#scope(store, file);
    if (!found) return { kind: 'pending', why: 'github-observation-not-tracked' };
    if ('kind' in found.scope) return { kind: 'pending', why: 'github-observation-unbound-scope' };
    await this.flush();
    if (this.#failed.has(JSON.stringify(found.scope)))
      return { kind: 'pending', why: 'github-observation-persistence' };
    return this.#controller.beforeApplied(found.scope, expected, proof);
  }
  async flush(): Promise<void> {
    await Promise.allSettled([...this.#jobs]);
  }
}
