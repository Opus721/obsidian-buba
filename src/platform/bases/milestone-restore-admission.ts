// Backup restore may use only a live native owner and actual, unchanged schema/row evidence.
import { TFile, TFolder, stringifyYaml, type App, type EventRef, type TAbstractFile } from 'obsidian';
import type { BasesStore } from './store.ts';
import { baseData, newerBaseVersion, parseBase } from '../../core/bases/base.ts';
import { fieldData, newerField, noteKey, parseField } from '../../core/bases/fields.ts';
import { basePaths, locateAny } from '../../core/bases/paths.ts';
import { sameValue } from '../../core/bases/backup.ts';
import { splitNote } from '../../core/bases/page-text.ts';
import { rowFormat, unsupportedRowFormat } from '../../core/bases/row-format.ts';
import { ID_KEY } from '../../core/bases/row.ts';
import { MILESTONE_KEY, readMilestoneMarker } from '../../core/bases/milestone.ts';
import {
  admitMilestoneEdit,
  milestoneRowSemanticsHeld,
  readNativeMilestoneValue,
} from './milestone-native.ts';
import {
  MilestoneRestoreAppliedError,
  type MilestoneRestoreWriter,
  type MilestoneRestoreResult,
} from './milestone-restore-writer.ts';
import { MilestoneRead, type MilestoneReadProof } from './milestone-read.ts';
import type { MilestoneToken } from './milestone-contract.ts';
import { rowProperties } from './row-receipt-restore.ts';
import { StatusReceiptWriteRefused } from '../../core/bases/status-receipt-write.ts';

interface Owner {
  store: BasesStore;
  live: boolean;
  ready: () => boolean;
  writer?: MilestoneRestoreWriter;
}
const owners = new WeakMap<App, Map<string, Set<Owner>>>();

/** Revoked with the ordinary native source; an old disposer never removes a replacement owner. */
export function registerMilestoneRestore(
  store: BasesStore,
  ready: () => boolean = () => true,
  writer?: MilestoneRestoreWriter,
): () => void {
  if (!store.rowWritesActive) return () => {};
  let roots = owners.get(store.app);
  if (!roots) owners.set(store.app, (roots = new Map<string, Set<Owner>>()));
  let group = roots.get(store.root);
  if (!group) roots.set(store.root, (group = new Set<Owner>()));
  for (const previous of group) previous.live = false;
  group.clear();
  const owner = { store, live: true, ready, writer };
  group.add(owner);
  const stop = () => {
    owner.live = false;
    group.delete(owner);
    if (!group.size && roots.get(store.root) === group) roots.delete(store.root);
  };
  void store.released.then(stop);
  return stop;
}

export interface MilestoneRestoreAdmission {
  current(): boolean;
  propertiesCurrent(actual: Readonly<Record<string, unknown>>): boolean;
  close(): void;
  apply(actual: Record<string, unknown>, target: Record<string, unknown>): Record<string, unknown>;
  text(actual: string, target: string): string;
  /** The same native instance performs semantic changes; raw saved claims are never writer inputs. */
  restore(observed: (result: MilestoneRestoreResult) => void): Promise<MilestoneRestoreResult | null>;
  targetAfter(result: MilestoneRestoreResult): string;
  readonly semanticKeys: readonly string[];
}

export function noteWithProperties(text: string, fm: Record<string, unknown>): string {
  if (sameValue(rowProperties(text), fm)) return text;
  const note = splitNote(text.replace(/^\uFEFF/, '')),
    nl = note.front.includes('\r\n') ? '\r\n' : '\n';
  const yaml = stringifyYaml(fm).replace(/\r?\n/g, nl);
  return `${text.startsWith('\uFEFF') ? '\uFEFF' : ''}---${nl}${yaml.endsWith(nl) ? yaml : yaml + nl}---${nl}${note.body}`;
}

export async function prepareMilestoneRestore(
  app: App,
  path: string,
  before: string | null,
  target: string,
  kind: 'write' | 'move' | 'trash' = 'write',
  from = path,
  savedTarget = target,
): Promise<MilestoneRestoreAdmission | null> {
  const at = locateAny(path);
  if (at?.kind !== 'row' || !at.rowId) return null;
  const was = before === null ? {} : rowProperties(before),
    next = rowProperties(target);
  const saved = rowProperties(savedTarget);
  const owner = [...(owners.get(app)?.get(at.root) ?? [])]
    .reverse()
    .find((value) => value.live && value.ready() && value.store.rowWritesActive);
  // Current marker absence cannot erase the owning store's observed native-stage history.
  if (owner && was && milestoneRowSemanticsHeld(owner.store, at.baseId, was, at.rowId))
    throw new StatusReceiptWriteRefused();
  const protectedRow = [was, next].some(
    (fm) => fm && typeof rowFormat(fm) === 'number' && Number(rowFormat(fm)) >= 4,
  );
  if (!protectedRow) return null;
  if (
    !owner ||
    !was ||
    !next ||
    before === null ||
    rowFormat(was) !== 4 ||
    was[ID_KEY] !== at.rowId ||
    next[ID_KEY] !== was[ID_KEY] ||
    unsupportedRowFormat(rowFormat(next)) ||
    from !== path ||
    kind !== 'write'
  )
    throw new StatusReceiptWriteRefused();
  const store = owner.store;
  await store.formatReady();
  if (
    !owner.live ||
    !owner.ready() ||
    !store.rowWritesActive ||
    !store.history ||
    !store.relations ||
    store.newer(at.baseId) ||
    milestoneRowSemanticsHeld(store, at.baseId, was, at.rowId)
  )
    throw new StatusReceiptWriteRefused();
  const file = app.vault.getFileByPath(path);
  if (!file) throw new StatusReceiptWriteRefused();
  await store.refuseFreshRow(file);
  const refs: EventRef[] = [],
    touched = new Set<string>();
  const metadata = (p: string) => {
    const location = locateAny(p);
    return location?.root === at.root && ['json', 'schema', 'dir'].includes(location.kind);
  };
  const notice = (value: TAbstractFile, old?: string) => {
    if (locateAny(value.path)?.root === at.root || (old && locateAny(old)?.root === at.root)) {
      touched.add(value.path);
      if (old) touched.add(old);
    }
  };
  refs.push(
    app.vault.on('create', notice),
    app.vault.on('modify', notice),
    app.vault.on('delete', notice),
    app.vault.on('rename', notice),
  );
  const proofs: MilestoneReadProof[] = [];
  const reader = new MilestoneRead(
    store,
    (proof) => {
      proofs.push(proof);
      return {} as MilestoneToken; // A private read witness, never a token of the writing Milestones instance.
    },
    () => owner.live && owner.ready() && store.rowWritesActive,
  );
  const close = () => {
    reader.dispose();
    for (const ref of refs.splice(0)) app.vault.offref(ref);
  };
  const snapshots: { file: TFile; path: string; size: number; mtime: number }[] = [];
  const schemaNames: { path: string; names: string[] }[] = [];
  const names = (p: string) => {
    const folder = app.vault.getAbstractFileByPath(p);
    return folder instanceof TFolder
      ? folder.children
          .filter((f) => f instanceof TFile && f.extension === 'json')
          .map((f) => f.path)
          .sort()
      : [];
  };
  const read = async (p: string) => {
    const f = app.vault.getFileByPath(p);
    if (!f) throw new StatusReceiptWriteRefused();
    snapshots.push({ file: f, path: p, size: f.stat.size, mtime: f.stat.mtime });
    return app.vault.read(f);
  };
  try {
    const ref = { baseId: at.baseId, rowId: at.rowId };
    const stage = reader.describeMilestone(ref);
    const isStage = !!store.base(at.baseId)?.milestoneCatalog;
    let pair: string[] = [];
    let targetPair: {
      project: import('../../core/bases/milestone.ts').MilestoneRef | null;
      stage: import('../../core/bases/milestone.ts').MilestoneRef | null;
    } | null = null;
    if (isStage) {
      if (
        stage.kind !== 'ready' ||
        stage.readonly ||
        !readMilestoneMarker(was[MILESTONE_KEY])?.revision ||
        !readMilestoneMarker(next[MILESTONE_KEY])?.revision ||
        !saved ||
        (rowFormat(saved) === 4 && !readMilestoneMarker(saved[MILESTONE_KEY])?.revision)
      )
        throw new StatusReceiptWriteRefused();
      const ownerField = store.fieldById(at.baseId, stage.binding.ownerField);
      const ownerKey = ownerField && noteKey(ownerField.prop);
      if (!ownerKey) throw new StatusReceiptWriteRefused();
      pair = [ownerKey];
      if (!sameValue(was[ownerKey], next[ownerKey])) throw new StatusReceiptWriteRefused();
    } else {
      const task = reader.currentForTask(ref);
      if ((task.kind !== 'value' && task.kind !== 'empty') || task.readonly)
        throw new StatusReceiptWriteRefused();
      const context = store
        .fields(at.baseId)
        .find((field) => field.id === store.base(at.baseId)?.role?.fields.project);
      pair = [context && noteKey(context.prop), noteKey(task.binding.field.prop)].filter(
        (key): key is string => !!key,
      );
      if (pair.length !== 2) throw new StatusReceiptWriteRefused();
      const project = readNativeMilestoneValue(store, next[pair[0]!], task.binding.projectsBase, file);
      const selected = readNativeMilestoneValue(store, next[pair[1]!], task.binding.catalogBase, file);
      if (project.kind === 'invalid' || selected.kind === 'invalid') throw new StatusReceiptWriteRefused();
      targetPair = {
        project: project.kind === 'value' ? project.ref : null,
        stage: selected.kind === 'value' ? selected.ref : null,
      };
      if (targetPair.stage) {
        const target = reader.describeMilestone(targetPair.stage);
        if (target.kind !== 'ready' || !sameValue(target.value.project, targetPair.project))
          throw new StatusReceiptWriteRefused();
      }
    }
    if (!proofs.length) throw new StatusReceiptWriteRefused();
    // Compare actual metadata with the native owner's snapshot. A cache miss/pending reload is never authority.
    for (const base of store.bases()) {
      const paths = basePaths(base.id, store.root);
      const raw = parseBase(JSON.parse(await read(paths.json)));
      if (!raw || raw.id !== base.id || !sameValue(baseData(raw), baseData(base)))
        throw new StatusReceiptWriteRefused();
      const relevant =
        proofs.some((proof) => proof.rows.some((row) => row.ref.baseId === base.id)) || base.id === at.baseId;
      if (!relevant) continue;
      if (newerBaseVersion(raw)) throw new StatusReceiptWriteRefused();
      const files = names(paths.schema);
      schemaNames.push({ path: paths.schema, names: files });
      const fields = store
        .rawFields()
        .filter((entry) => entry.baseId === base.id)
        .map((entry) => entry.field);
      if (files.length !== new Set(fields.map((field) => field.id)).size)
        throw new StatusReceiptWriteRefused();
      for (const p of files) {
        const id = p.slice(p.lastIndexOf('/') + 1, -5),
          current = fields.find((field) => field.id === id);
        const field = parseField(JSON.parse(await read(p)));
        if (
          !current ||
          !field ||
          field.id !== id ||
          newerField(field) ||
          field.rawType ||
          !sameValue(fieldData(field), fieldData(current))
        )
          throw new StatusReceiptWriteRefused();
      }
    }
    const rows = new Map(proofs.flatMap((proof) => proof.rows.map((row) => [row.file.path, row] as const)));
    for (const [p, row] of rows) {
      if (
        milestoneRowSemanticsHeld(store, row.ref.baseId, row.fm, row.ref.rowId) ||
        (rowFormat(row.fm) === 4 &&
          store.base(row.ref.baseId)?.milestoneCatalog &&
          !readMilestoneMarker(row.fm[MILESTONE_KEY])?.revision)
      )
        throw new StatusReceiptWriteRefused();
      const actual = rowProperties(await read(p));
      if (!actual || !sameValue(actual, row.fm)) throw new StatusReceiptWriteRefused();
    }
    const metadataCurrent = (independentProps = false) =>
      owner.live &&
      owner.ready() &&
      store.rowWritesActive &&
      !store.newer(at.baseId) &&
      ![...touched].some(metadata) &&
      snapshots.every(
        (s) =>
          (independentProps && s.path === path) ||
          (app.vault.getFileByPath(s.path) === s.file &&
            s.file.stat.size === s.size &&
            s.file.stat.mtime === s.mtime),
      ) &&
      schemaNames.every((s) => sameValue(s.names, names(s.path)));
    const current = () =>
      metadataCurrent() && app.vault.getFileByPath(path) === file && proofs.every((proof) => proof.current());
    const propertiesCurrent = (actual: Readonly<Record<string, unknown>>) =>
      metadataCurrent(true) &&
      app.vault.getFileByPath(path) === file &&
      sameValue(actual[ID_KEY], was[ID_KEY]) &&
      sameValue(rowFormat(actual), rowFormat(was)) &&
      (!isStage || sameValue(actual[MILESTONE_KEY], was[MILESTONE_KEY])) &&
      pair.every((key) => sameValue(actual[key], was[key]));
    if (!current()) throw new StatusReceiptWriteRefused();
    const oldMarker = isStage ? readMilestoneMarker(was[MILESTONE_KEY]) : null;
    const targetMarker = isStage ? readMilestoneMarker(next[MILESTONE_KEY]) : null;
    const semanticChange = isStage
      ? oldMarker?.archived !== targetMarker?.archived
      : pair.some((key) => !sameValue(was[key], next[key]));
    const apply = (actual: Record<string, unknown>, proposed: Record<string, unknown>) => {
      if (!propertiesCurrent(actual) || milestoneRowSemanticsHeld(store, at.baseId, actual, at.rowId))
        throw new StatusReceiptWriteRefused();
      store.refuseRowProperties(file, actual);
      if (!sameValue(actual[ID_KEY], was[ID_KEY]) || !sameValue(proposed[ID_KEY], actual[ID_KEY]))
        throw new StatusReceiptWriteRefused();
      if (
        isStage &&
        readMilestoneMarker(actual[MILESTONE_KEY])?.archived ===
          readMilestoneMarker(proposed[MILESTONE_KEY])?.archived
      )
        proposed = { ...proposed, [MILESTONE_KEY]: actual[MILESTONE_KEY] };
      if (
        isStage &&
        (!sameValue(actual[MILESTONE_KEY], proposed[MILESTONE_KEY]) ||
          !sameValue(actual[MILESTONE_KEY], was[MILESTONE_KEY]))
      )
        throw new StatusReceiptWriteRefused();
      // Pair/lifecycle changes require the typed semantic writer and a fresh causal record, not a raw backup token.
      if (pair.some((key) => !sameValue(actual[key], proposed[key]) || !sameValue(actual[key], was[key])))
        throw new StatusReceiptWriteRefused();
      try {
        return admitMilestoneEdit(
          store,
          file,
          actual,
          proposed,
          new Set(Object.keys({ ...actual, ...proposed })),
          'ordinary',
          'auto',
        );
      } catch {
        throw new StatusReceiptWriteRefused();
      }
    };
    return {
      current,
      propertiesCurrent,
      close,
      apply,
      semanticKeys: isStage ? [MILESTONE_KEY] : pair,
      async restore(observed) {
        if (!semanticChange) return null;
        if (!current() || !owner.writer) throw new StatusReceiptWriteRefused();
        const control = { expected: structuredClone(was), current, observed };
        try {
          if (isStage)
            return await owner.writer.restoreArchive(ref, {
              ...control,
              archived: targetMarker?.archived === true,
            });
          if (!targetPair) throw new StatusReceiptWriteRefused();
          return await owner.writer.restorePair(ref, { ...control, target: targetPair });
        } catch (error) {
          if (error instanceof MilestoneRestoreAppliedError) throw error;
          throw new StatusReceiptWriteRefused();
        }
      },
      targetAfter(result) {
        const fm = { ...next };
        for (const key of isStage ? [MILESTONE_KEY] : pair)
          if (Object.hasOwn(result.after, key)) fm[key] = structuredClone(result.after[key]);
          else delete fm[key];
        return noteWithProperties(target, fm);
      },
      text(actual, proposed) {
        const a = rowProperties(actual),
          b = rowProperties(proposed);
        if (!a || !b) throw new StatusReceiptWriteRefused();
        const restored = apply(a, b);
        if (sameValue(restored, b)) return proposed;
        return noteWithProperties(proposed, restored);
      },
    };
  } catch {
    close();
    throw new StatusReceiptWriteRefused();
  }
}
