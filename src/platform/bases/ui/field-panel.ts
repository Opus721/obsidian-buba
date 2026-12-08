import type { Db } from './db.ts';
import { standaloneDb } from './foreign.ts';
import { fieldPage } from './menus.ts';
import { menuRow, Popover } from './popover.ts';
import { rollupMenuState } from './field-extra.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { rule } from '../../ui/rule.ts';

/** The value opens the same relation/property/calculation controls as the schema panel. */
export function openRollupPanel(db: Db, anchor: HTMLElement, prop: string, done: () => void): void {
  openPropertyPanel(db, anchor, prop, { rollupValueClosed: done });
}

/** Embedded views use their own Db. A row window may survive a change of its originating view. */
function propertyView(db: Db, anchor: HTMLElement) {
  const root = anchor.closest<HTMLElement>('.buba-base, .buba-base-page');
  const view = db.view?.fieldHost?.(root?.hasClass('buba-base') ? root : undefined);
  if (!view) return undefined;
  if (
    root?.hasClass('buba-base-page') &&
    root.dataset.fieldViewScope !== String(db.view.valuePickerScope?.())
  )
    return undefined;
  return view;
}

/** A schema lock can still allow sorting and grouping in an unlocked originating view. */
export function canOpenPropertyPanel(db: Db, anchor: HTMLElement): boolean {
  return !db.structureLocked() || propertyView(db, anchor)?.locked() === false;
}

/** Open the same field page used by the view settings and table header. */
export function openPropertyPanel(
  db: Db,
  anchor: HTMLElement,
  prop: string,
  opts: {
    focusName?: boolean;
    back?: () => void;
    over?: DOMRect;
    rollupValueClosed?: () => void;
  } = {},
): void {
  const view = propertyView(db, anchor);
  if (db.view.gone?.()) return opts.rollupValueClosed?.();
  if (db.view.fieldHost && !view) {
    // A peek can outlive its source view. Its own record still identifies the schema.
    const root = anchor.closest<HTMLElement>('.buba-base, .buba-base-page');
    const path = root?.dataset.rowPath;
    if (
      !root?.hasClass('buba-base-page') ||
      !path ||
      db.store.baseIdOf(path) !== db.baseId ||
      !db.app.vault.getFileByPath(path)
    )
      return opts.rollupValueClosed?.();
  }
  if (db.view.schemaPreviewOnly || (db.view.fieldHost && !view))
    db = standaloneDb(db.app, db.store, db.baseId, db.openRow, undefined, db.view.gone?.bind(db.view));
  const host = view ?? { db };
  const css = 'buba-base-menu buba-base-settings' + (opts.over ? ' buba-base-pop-replacement' : '');
  const pop = new Popover(db.app, anchor, css, 280);
  if (opts.over) pop.cover(opts.over);
  pop.backTo = anchor;
  const close = () => pop.close();
  const back =
    opts.back &&
    (() => {
      close();
      opts.back?.();
    });
  const scope = db.view.valuePickerScope?.();
  const draw = () => {
    if (scope !== db.view.valuePickerScope?.()) return close();
    fieldPage(host, pop.el, prop, back, close, () => pop.place(anchor, true), opts.focusName);
  };
  if (opts.rollupValueClosed) {
    const field = db.schema(prop);
    let shown = rollupMenuState(db, field);
    const off = db.store.onChange(() => {
      const live = db.store.fields(db.baseId).find((item) => item.id === field.id);
      if (!live || live.type !== 'rollup') return close();
      prop = live.prop;
      const next = rollupMenuState(db, live);
      if (next === shown) return;
      shown = next;
      draw();
    });
    pop.onClose = () => {
      off();
      opts.rollupValueClosed?.();
    };
  }
  draw();
}

/** «Edit property» at the foot of a value picker (as Notion's option list ends with it): the picker gives way. */
export function editPropertyRow(
  db: Db,
  pop: Popover,
  anchor: HTMLElement,
  prop: string,
  /** Opens the picker again at the live value of its original source context. */
  reopen?: (anchor: HTMLElement) => void,
  /** Resolves the same value in the same source context after closing/redrawing its original cell. */
  currentAnchor: () => HTMLElement | null = () => (anchor.isConnected ? anchor : null),
): void {
  if (!canOpenPropertyPanel(db, anchor)) return;
  rule(pop.el);
  menuRow(pop.el, { icon: 'settings-2', label: t('editProperty') }, () => {
    //                                                                
    const at = pop.el.getBoundingClientRect();
    pop.close();
    const current = currentAnchor();
    if (!current) return;
    openPropertyPanel(db, current, prop, {
      back:
        reopen &&
        (() => {
          const target = currentAnchor();
          if (target) reopen(target);
        }),
      over: at,
    });
  });
}
