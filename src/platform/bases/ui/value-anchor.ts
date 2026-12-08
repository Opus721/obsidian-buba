// A picker's «Back» follows the same property after its row is redrawn, never another row/view/document.
import type { TFile, WorkspaceLeaf } from 'obsidian';
import type { Db } from './db.ts';

const ROOT = '.buba-base, .buba-base-page';
const PLACES = [
  'buba-base-cell',
  'buba-base-list-prop',
  'buba-base-card-prop',
  'buba-base-page-value',
  'buba-base-page-hvalue',
];

/** A linked status belongs to the child's schema, displayed in a separate parent view. */
const linkedStatusOwners = new WeakMap<HTMLElement, { parent: Db; key: string }>();
export function markLinkedStatus(cell: HTMLElement, prop: string, parent: Db, key: string): void {
  cell.setAttr('data-prop', prop);
  linkedStatusOwners.set(cell, { parent, key });
}

/** Capture before the picker closes: closing can synchronously replace the cell and even its whole row. */
export function captureValueAnchor(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  /** A row command resolves its selection bar or row after its temporary editor box is removed. */
  commandAnchor?: () => HTMLElement | null,
): () => HTMLElement | null {
  const linked = linkedStatusOwners.get(anchor);
  const owner = linked?.parent ?? db;
  const roots = linked ? ROOT + ', .buba-base-pop' : ROOT;
  const root = anchor.closest<HTMLElement>(roots);
  const doc = anchor.ownerDocument;
  const base = db.baseId;
  const path = file.path;
  const { id: fieldId, type: fieldType } = db.schema(prop);
  const scope = owner.view.valuePickerScope?.();
  const row = anchor.closest<HTMLElement>('[data-buba-open]');
  const key = row?.dataset.vkey;
  const place = anchor.closest<HTMLElement>('[data-prop]') ?? anchor;
  const stampedProp = place.dataset.prop;
  const kind = PLACES.find((c) => place.classList.contains(c));
  const mode = root?.dataset.mode;
  const ownerRow = root?.dataset.rowPath;
  const parentField = (at: HTMLElement | null) =>
    at?.parentElement?.closest<HTMLElement>('[data-prop]')?.dataset.prop;
  const relation = linked ? parentField(row) : undefined;
  let leaf: WorkspaceLeaf | null = null;
  db.app.workspace.iterateAllLeaves((l) => {
    if (!leaf && l.view.containerEl.contains(anchor)) leaf = l;
  });
  const originLeaf =
    leaf ?? (linked && root?.classList.contains('buba-base-pop') ? db.app.workspace.activeLeaf : null);
  const originView = originLeaf?.view;
  const originFile = (originView as { file?: TFile | null } | undefined)?.file;
  const wasActive = !!originLeaf && db.app.workspace.activeLeaf === originLeaf;
  const belongs = (el: HTMLElement): boolean => {
    if (!el.isConnected || el.ownerDocument !== doc || (root && el.closest(roots) !== root)) return false;
    const value = el.closest<HTMLElement>('[data-prop]') ?? el;
    if (value.dataset.prop !== prop && !(el === anchor && stampedProp === undefined)) return false;
    if (row) {
      const at = el.closest<HTMLElement>('[data-buba-open]');
      if (linked) {
        const source = linkedStatusOwners.get(el);
        if (source?.parent !== owner || source.key !== linked.key || el.inert || parentField(at) !== relation)
          return false;
      }
      return !!at && at.dataset.bubaOpen === file.path && (key === undefined || at.dataset.vkey === key);
    }
    return !root?.classList.contains('buba-base-page') || root.dataset.rowPath === file.path;
  };
  return () => {
    if (
      (linked && db.baseLocked()) ||
      owner.view.gone?.() ||
      db.baseId !== base ||
      owner.view.valuePickerScope?.() !== scope ||
      db.app.vault.getFileByPath(path) !== file ||
      db.schema(prop).id !== fieldId ||
      !fieldId ||
      db.schema(prop).type !== fieldType ||
      (typeof activeDocument !== 'undefined' && activeDocument !== doc) ||
      (originLeaf &&
        (originLeaf.view !== originView ||
          (originLeaf.view as { file?: TFile | null }).file !== originFile)) ||
      (wasActive && db.app.workspace.activeLeaf !== originLeaf) ||
      (root &&
        (!root.isConnected ||
          root.ownerDocument !== doc ||
          root.dataset.mode !== mode ||
          root.dataset.rowPath !== ownerRow ||
          (root.dataset.bubaBase !== undefined && root.dataset.bubaBase !== owner.baseId)))
    )
      return null;
    if (commandAnchor) {
      const live = commandAnchor();
      return live?.isConnected && live.ownerDocument === doc && root && live.closest(roots) === root
        ? live
        : null;
    }
    if (belongs(anchor)) return anchor;
    // Without a view identity, a detached cell cannot safely be found elsewhere in an arbitrary base view.
    if (!root || (root.classList.contains('buba-base') && !owner.view.valuePickerScope)) return null;
    const found = [...root.querySelectorAll<HTMLElement>('[data-prop]')].filter(
      (el) => (!kind || el.classList.contains(kind)) && belongs(el),
    );
    if (found.length !== 1) return null;
    const field = found[0]!;
    // Individual header labels flow on separate lines. Their property wrapper has no box of its own.
    const labels = [...field.querySelectorAll<HTMLElement>('.buba-pinned-individual')];
    return (
      labels.find((el) => el.textContent === anchor.textContent) ??
      field.querySelector<HTMLElement>('.buba-pinned-value') ??
      field
    );
  };
}
