//                                                                                                              
//                                                                                                                
//                                                                                                            
//                                                                                                            
//                                               
import { Notice, Platform, setIcon, type TFile } from 'obsidian';
import { pickerTools, type PickerOptions } from './picker-tools.ts';
import { pickable, orderedPickerRows, pickerGroups, renderPickerProperty } from './picker-rows.ts';
export { pickable } from './picker-rows.ts';
import { noteKey, TITLE_PROP, type FieldSchema, type PickCondition } from '../../../core/bases/fields.ts';
import { parseLink } from '../../../core/bases/links.ts';
import { descendantsOf } from '../../../core/bases/subitems.ts';
import { asList } from '../../../core/bases/values.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { baseItems, renderBaseList } from './base-picker.ts';
import { missingRelationLabel } from './relation-page.ts';
import type { Db } from './db.ts';
import { renderIcon } from './icon.ts';
import { focusSearch, menuRow, pickerKeys, popHeader, Popover } from './popover.ts';
import { confirm } from './confirm.ts';
import './relation-picker.css';
import { evenColumns } from './columns.ts';
import { rule } from '../../ui/rule.ts';
import { renderRelationChip } from '../../ui/chip.ts';
import { showTruncatedMenuText } from '../../ui/menu-row.ts';
import { pressByKeys } from '../../ui/press-by-keys.ts';

/** Rows listed at most: the search narrows a large base. */
const ROWS_MAX = 200;

const pickerProperties = (field: PickerOptions): string[] =>
  (field.pickerProps ?? []).filter((p) => p !== TITLE_PROP);

/** Values a row created from the picker gets, so the filter takes it: "is" conditions on stored values. */
function filterValues(other: Db, filter: readonly PickCondition[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of filter ?? []) {
    const key = noteKey(c.prop);
    const type = other.schema(c.prop).type;
    if (c.op !== 'is' || c.value === undefined || !key || key === 'title') continue;
    if (type === 'select' || type === 'status' || type === 'priority' || type === 'text') out[key] = c.value;
  }
  return out;
}

/** Panel of a relation: rows of the related base, search, "Create". */
export function openRelationPicker(
  db: Db,
  anchor: HTMLElement,
  file: TFile,
  prop: string,
  done: () => void,
  /** Only the related page tab offers this add-existing operation and discloses the values it applies. */
  viewLink?: {
    hint: string;
    changes: readonly string[];
    valid(): boolean;
    add(rows: TFile[]): Promise<boolean>;
  },
  revealPath?: string,
): () => void {
  const s = db.schema(prop);
  const target = db.relatedBase(s);
  const openingProps = target ? pickerProperties(s) : [];
  // The configured columns size the picker on open. Keep that width across its settings pages and Back.
  const pop = new Popover(
    db.app,
    anchor,
    'buba-base-picker buba-base-rel-picker',
    pickerWidth(openingProps.length),
  );
  let replacement: (() => void) | undefined;
  const close = () => (replacement ? replacement() : pop.close(false));
  pop.onClose = done;
  // A metadata value anchors the picker, but its adjacent edit button takes keyboard focus.
  const editButton =
    !Platform.isPhone && anchor.hasClass('buba-base-metadata-value')
      ? anchor.parentElement?.querySelector<HTMLElement>(':scope > .buba-base-metadata-edit')
      : null;
  pop.backTo = editButton ?? anchor;
  if (!target) {
    if (db.structureLocked()) {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: db.lockedNotice() });
      return close;
    }
    if (s.reverseOf) {
      pop.el.createDiv({ cls: 'buba-base-pop-hint', text: t('reverseBroken') });
      return close;
    }
    // As in Notion: a new relation first asks which base it relates to.
    popHeader(pop.el, t('relatedBase'));
    // Each base with its own icon, where it sits and a search (E1, C83).
    renderBaseList(pop.el, baseItems(db.store), {
      onPick: (b) => {
        if (db.structureRefused()) return;
        db.saveSchema(prop, { ...db.schema(prop), target: b.id });
        pop.onClose = undefined;
        pop.close();
        replacement = openRelationPicker(db, anchor, file, prop, done, viewLink, revealPath);
      },
    });
    return close;
  }
  const other = db.other(target);
  const targetName = db.store.baseName(target);
  const one = s.limit === 'one';
  const sameField = () => {
    const current = db.schema(prop);
    return (
      current.type === 'relation' &&
      current.id === s.id &&
      current.reverseOf === s.reverseOf &&
      current.limit === s.limit &&
      db.relatedBase(current) === target
    );
  };
  const browseOnly = () =>
    (!!viewLink && !viewLink.valid()) || db.baseLocked() || (!!s.reverseOf && other.baseLocked());
  // Browsing under a lock allows a temporary filter/order without writing the field settings.
  let localSettings: FieldSchema | undefined;
  const settings = () => (db.structureLocked() && localSettings) || db.schema(prop);
  // The properties beside each row and the filter of the rows are set right here, in the window (E2, C22, C71,
  // C86); they are kept on the field, for every row of this base.
  let shownProps = openingProps;
  let filter = s.pickerFilter;
  const refresh = (): void => {
    const now = settings();
    shownProps = pickerProperties(now);
    filter = now.pickerFilter;
  };
  let everything = false;
  let creating = false;
  const resolve = (value: unknown): TFile | null => {
    const link = parseLink(value);
    return link ? db.resolve(link.path, file.path, s) : null;
  };
  /**
   * A relation of a base to itself (the parent of sub-items): the rows under this one through it are left out —
   * a pick among them would make a loop (review 4, NEW-8).
   */
  // The rows the pick goes to: every chosen row in «Edit property» of several; none of them is offered, nor a row
  // under any of them — the first row alone was checked, and a parent changed for several could make a loop.
  const edited = db.editedWith(file);
  const selfBelow = (): Set<TFile> => {
    if (target !== db.baseId || s.reverseOf) return new Set();
    const parents = new Map<TFile, TFile | null>();
    for (const f of db.rowsOf(target)) {
      const l = parseLink(asList(db.raw(f, prop))[0]);
      parents.set(f, l ? db.resolve(l.path, f.path, s) : null);
    }
    return new Set(edited.flatMap((r) => [...descendantsOf(r, parents)]));
  };
  const body = pop.el.createDiv({ cls: 'buba-base-rel-body' });
  if (viewLink) {
    const details = body.createDiv({ cls: 'buba-base-pop-hint', text: viewLink.hint });
    for (const change of viewLink.changes) details.createDiv({ text: change });
  }
  const saveField = (patch: (field: PickerOptions) => void): void => {
    const field = { ...settings() };
    patch(field);
    if (db.structureLocked()) localSettings = field;
    else db.saveSchema(prop, field);
  };
  const tools = pickerTools(
    pop,
    () => anchor,
    body,
    other,
    targetName,
    settings,
    saveField,
    () => {
      refresh();
      render();
    },
  );
  const { input } = tools;
  const note = body.createDiv({ cls: 'buba-base-pop-hint buba-base-rel-filter-note' });
  const list = body.createDiv({ cls: 'buba-base-picker-list' });
  const win = list.ownerDocument.defaultView ?? window;
  const sheet = pop.el.hasClass('mod-sheet');
  const markScrollEdges = (strip: HTMLElement): void => {
    const offset = Math.abs(strip.scrollLeft);
    strip.toggleClass('can-scroll-start', offset > 1);
    strip.toggleClass('can-scroll-end', strip.scrollWidth - strip.clientWidth - offset > 1);
  };
  const Resize = win.ResizeObserver;
  const stripResize = Resize
    ? new Resize((entries) => {
        for (const { target } of entries) markScrollEdges(target as HTMLElement);
      })
    : null;
  // The choice is kept here: Obsidian's metadata cache catches up with the write later.
  let values = asList(db.raw(file, prop));
  let lastRead = JSON.stringify(values);
  const selected = () => values.map(resolve).filter((f): f is TFile => !!f);
  let chosen = selected();
  if (revealPath && filter?.length) {
    const entry = chosen.find((row) => row.path === revealPath);
    // Disclose the temporary filter override. Reapplying the field filter works normally.
    if (entry && !pickable(db, other, filter, entry)) everything = true;
  }
  let stored = values;
  let pending = 0;
  let failed = false;
  let tail = Promise.resolve();
  const readStored = () => {
    const raw = asList(db.raw(file, prop));
    const signature = JSON.stringify(raw);
    if (signature !== lastRead) {
      lastRead = signature;
      stored = raw;
    }
    return stored;
  };
  /** Titles of rows made from this picker, while the metadata cache catches up. */
  const made = new Map<TFile, string>();
  const write = (files: TFile[], missing?: { value: unknown }): Promise<void> => {
    if (failed || browseOnly() || db.rowRefused() || (s.reverseOf && other.rowRefused())) return tail;
    const before = chosen;
    chosen = one ? files.slice(-1) : files;
    const added = chosen.filter((f) => !before.includes(f));
    const removed = new Set(before.filter((f) => !chosen.includes(f)));
    const desired = chosen;
    // Apply only this explicit change to the latest stored links. Keep hidden values, aliases and order.
    const apply = (raw: unknown[]) => {
      if (one) return desired.map((f) => db.rowLink(f, made.get(f)));
      const missingAt = missing ? raw.indexOf(missing.value) : -1;
      const kept = raw.filter((v, i) => {
        const f = resolve(v);
        return i !== missingAt && (!f || !removed.has(f));
      });
      const existing = new Set(kept.map(resolve));
      return [...kept, ...added.filter((f) => !existing.has(f)).map((f) => db.rowLink(f, made.get(f)))];
    };
    values = apply(values);
    pending++;
    if (!pop.isClosed) {
      input.value = '';
      if (one && files.length) pop.close();
      else {
        render();
        if (!Platform.isPhone) input.focus();
      }
    }
    tail = tail.then(async () => {
      try {
        if (failed) return;
        if (!sameField() || browseOnly() || db.rowRefused() || (s.reverseOf && other.rowRefused())) {
          failed = true;
          pop.close();
          return;
        }
        const current = readStored();
        const alreadyLinked = viewLink ? new Set(current.map(resolve)) : null;
        const newlyLinked = alreadyLinked ? added.filter((row) => !alreadyLinked.has(row)) : [];
        if (viewLink && !newlyLinked.length) return;
        const v = apply(current);
        if (viewLink) {
          if (!(await viewLink.add(newlyLinked))) {
            failed = true;
            pop.close();
            return;
          }
        } else await db.write(file, prop, one || v.length === 1 ? (v[0] ?? null) : v);
        stored = v;
        lastRead = JSON.stringify(asList(db.raw(file, prop)));
      } catch {
        if (viewLink) new Notice(t('pageTabLinkFailed'));
        failed = true;
        pop.close();
      } finally {
        pending--;
        if (!pending && !failed && !pop.isClosed) update();
      }
    });
    return tail;
  };
  // The reverse side of a relation limited to one link: a row picked here leaves the row it links to now.
  const fwd = s.reverseOf ? db.forwardOf(s) : null;
  const movesRows = fwd?.field.limit === 'one';
  /** The row `f` links to now through the forward field, when it is not this one (only when picking moves it). */
  const elsewhere = (f: TFile): TFile | null => {
    if (!movesRows || !fwd) return null;
    const l = parseLink(asList(other.raw(f, fwd.field.prop))[0]);
    const to = l ? other.resolve(l.path, f.path, fwd.field) : null;
    return to && to !== file ? to : null;
  };
  /** A related row: icon, title and the chosen properties of its base in a row beside it. */
  const relRow = (row: HTMLElement, f: TFile) => {
    row.dataset.path = f.path;
    const link = renderRelationChip(row, {
      attr: { role: 'link', tabindex: '0', 'data-buba-open': f.path },
      label: other.title(f) || t('untitled'),
      labelClass: 'buba-base-rel-title',
      icon: (slot) => renderIcon(slot, other.rowIcon(f), 'file-text'),
    });
    pressByKeys(link);
    link.addEventListener('click', (event) => {
      event.stopPropagation();
      pop.close();
      db.openRow(f);
    });
    row.addEventListener('click', () => {
      if (browseOnly() || chosen.includes(f)) link.click();
      else void write([...chosen, f]);
    });
    const away = chosen.includes(f) ? null : elsewhere(f);
    if (away) {
      const from = db.title(away) || t('untitled');
      const warning = row.createSpan({
        cls: 'buba-base-rel-away',
        text: t('relNowIn', { title: from }),
        attr: { role: 'button', tabindex: '0', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
      });
      showTruncatedMenuText(row, '.buba-base-rel-title, .buba-base-rel-away');
      pressByKeys(warning);
      warning.addEventListener('click', (event) => {
        event.stopPropagation();
        const details = new Popover(db.app, warning, 'buba-base-rel-move-details', 320);
        details.backTo = warning;
        details.el.setAttrs({ role: 'dialog', 'aria-label': t('relMoveDetails'), tabindex: '-1' });
        warning.setAttribute('aria-expanded', 'true');
        details.onClose = () => warning.setAttribute('aria-expanded', 'false');
        popHeader(details.el, t('relMoveDetails'), () => details.close());
        details.el.createDiv({
          cls: 'buba-base-pop-hint',
          text: t('relMoveText', { from, to: db.title(file) || t('untitled') }),
        });
        details.el.focus({ preventScroll: true });
      });
    }
    if (!shownProps.length) return;
    const props = row.createSpan({ cls: 'buba-base-rel-props' });
    // Only the cells are inert, so the strip can scroll while the desktop row still receives clicks.
    if (!sheet) props.setAttr('tabindex', '-1');
    props.addEventListener('scroll', () => markScrollEdges(props), { passive: true });
    if (sheet) {
      props.addEventListener('click', (event) => event.stopPropagation());
    }
    shownProps.forEach((p, i) => {
      const cell = props.createSpan({
        cls: 'buba-base-rel-prop',
        attr: { 'aria-label': other.displayName(p), 'data-col': String(i) },
      });
      cell.inert = true;
      //                                                                          
      if (!renderPickerProperty(other, cell, f, p)) {
        if (sheet) cell.remove();
        else cell.empty();
      }
    });
    if (props.children.length) stripResize?.observe(props);
    else props.remove();
  };
  const arranged = (rows: readonly TFile[]) => orderedPickerRows(db, other, rows, settings());
  const sections = (files: readonly TFile[], picked: boolean): void => {
    for (const { label, rows } of pickerGroups(db, other, files, settings().pickerGroup)) {
      if (label !== null) list.createDiv({ cls: 'buba-base-pop-section buba-base-rel-group', text: label });
      for (const f of rows) {
        const row = list.createDiv({
          cls: 'buba-base-picker-row buba-base-picker-choice ' + (picked ? 'is-chosen' : 'is-option'),
        });
        relRow(row, f);
        if (browseOnly() || (viewLink && picked)) continue;
        const action = row.createEl('button', {
          cls: 'buba-base-pop-btn buba-base-more buba-base-menu-action',
          type: 'button',
          attr: { 'aria-label': t(picked ? 'unlink' : 'linkRow') },
        });
        setIcon(action, picked ? 'minus' : 'plus');
        action.addEventListener('click', (event) => {
          event.stopPropagation();
          void write(picked ? chosen.filter((c) => c !== f) : [...chosen, f]);
        });
      }
    }
  };
  const render = () => {
    stripResize?.disconnect();
    list.empty();
    note.empty();
    const q = input.value.trim().toLocaleLowerCase();
    const filtered = filter?.length && !everything;
    const matches = (f: TFile) => other.title(f).toLocaleLowerCase().includes(q);
    const accepts = (f: TFile) => !filtered || pickable(db, other, filter, f);
    const cur = chosen;
    const picked = arranged(cur.filter((f) => matches(f) && accepts(f)));
    const unavailable = filtered
      ? []
      : values.filter((v) => !resolve(v) && missingRelationLabel(v).toLocaleLowerCase().includes(q));
    if (picked.length || unavailable.length) {
      list.createDiv({
        cls: 'buba-base-pop-section',
        text: t('chosen'),
      });
      sections(picked, true);
      if (settings().pickerGroup && unavailable.length)
        list.createDiv({ cls: 'buba-base-pop-section', text: t('noValue') });
      for (const value of unavailable) {
        const row = list.createDiv({ cls: 'buba-base-picker-row buba-base-picker-choice is-unavailable' });
        renderRelationChip(row, {
          label: missingRelationLabel(value),
          labelClass: 'buba-base-rel-title',
          icon: (slot) => setIcon(slot, 'file-question'),
        });
        if (!browseOnly() && !viewLink) {
          const unlink = row.createEl('button', {
            cls: 'buba-base-pop-btn buba-base-more buba-base-menu-action',
            type: 'button',
            attr: { 'aria-label': t('unlink') },
          });
          setIcon(unlink, 'minus');
          unlink.addEventListener('click', () => void write(chosen, { value }));
        }
      }
    }
    const all = browseOnly() ? [] : db.rowsOf(target);
    const below = browseOnly() ? new Set<TFile>() : selfBelow();
    const selectedSet = new Set(cur);
    const rows = arranged(
      all.filter(
        (f) => !edited.includes(f) && !below.has(f) && !selectedSet.has(f) && matches(f) && accepts(f),
      ),
    );
    if (filter?.length) {
      setIcon(note.createSpan({ cls: 'buba-base-pop-icon' }), 'list-filter');
      note.createSpan({ text: everything ? t('relFilterOff') : t('relFilterOn') });
      const toggle = note.createSpan({
        cls: 'buba-base-link-btn',
        text: everything ? t('relFilterApply') : t('relFilterShowAll'),
      });
      toggle.setAttrs({ role: 'button', tabindex: '0' });
      pressByKeys(toggle);
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        everything = !everything;
        render();
      });
    }
    note.toggle(!!filter?.length);
    tools.active(!!filter?.length && !everything);
    if (!browseOnly()) {
      list.createDiv({
        cls: 'buba-base-pop-section',
        text: one && cur.length ? t('replaceWith') : cur.length ? t('addMore') : t('baseRows'),
      });
      sections(rows.slice(0, ROWS_MAX), false);
    }
    if (rows.length > ROWS_MAX)
      list.createDiv({
        cls: 'buba-base-pop-hint',
        text: t('moreRowsHint', { count: rows.length - ROWS_MAX }),
      });
    if (!rows.length && !picked.length && !unavailable.length)
      list.createDiv({ cls: 'buba-base-pop-hint', text: t('nothingFound') });
    // Several at once: every row the search and filter show (at most what is listed).
    if (!one && rows.length > 1 && (q || filtered)) {
      const shown = rows.slice(0, ROWS_MAX);
      menuRow(list, { icon: 'list-plus', label: t('linkAllShown', { count: shown.length }) }, () => {
        const moving = shown.filter((f) => elsewhere(f));
        if (!moving.length || !fwd) {
          void write([...chosen, ...shown]);
          return;
        }
        // One click would take rows away from the rows they link to now: asked first (review 4, NEW-5).
        pop.close();
        confirm(
          db.app,
          t('moveRowsTitle', { count: moving.length, base: targetName }),
          [
            t('moveRowsText', {
              count: moving.length,
              field: other.displayName(fwd.field.prop),
              title: db.title(file) || t('untitled'),
            }),
          ],
          t('moveRowsButton'),
          () => void write([...chosen, ...shown]),
        );
      });
    }
    const typed = input.value.trim();
    if (
      !viewLink &&
      !browseOnly() &&
      typed &&
      !other.baseLocked() &&
      !all.some((f) => other.title(f) === typed)
    ) {
      if (list.childElementCount) rule(list);
      const row = list.createDiv({ cls: 'buba-base-picker-row is-create buba-menu-option-lines' });
      setIcon(row.createSpan({ cls: 'buba-base-pop-icon buba-menu-option-icon' }), 'plus');
      row.createSpan({
        cls: 'buba-menu-option-title',
        text: t('createIn', { title: typed, base: targetName }),
      });
      row.addEventListener('click', () => {
        if (creating || failed || !sameField() || browseOnly() || db.rowRefused() || other.rowRefused())
          return;
        creating = true;
        const original = one ? JSON.stringify(db.raw(file, prop)) : undefined;
        void db
          .createRow(typed, filterValues(other, filter), target, { showOnCreate: true })
          .then((nf) => {
            // A later single choice closes this picker and owns the link even if creation finishes last.
            if (one && (pop.isClosed || original !== JSON.stringify(db.raw(file, prop)))) return;
            if (!sameField() || db.app.vault.getFileByPath(file.path) !== file) return;
            // Defaults cannot satisfy every filter (e.g. a title exclusion). Disclose the temporary override.
            if (!pickable(db, other, filter, nf)) everything = true;
            made.set(nf, typed);
            return write([...chosen, nf]);
          })
          .catch(() => {
            new Notice(t('writeFailed', { name: db.displayName(prop), row: typed }));
          })
          .finally(() => {
            creating = false;
          });
      });
    }
    keys();
    // Each phone row scrolls independently and keeps the intrinsic widths of its own values.
    if (!sheet) evenColumns(list, shownProps.length);
  };
  input.addEventListener('input', render);
  // Enter from search selects, as in the other property editors. Tab reaches each link and its action.
  const keys = pickerKeys(input, list, '.is-chosen, .is-option, .is-create', {
    first: '.is-option, .is-create',
    pick: (row) => (row.querySelector<HTMLElement>(':scope > button') ?? row).click(),
  });
  const update = (): void => {
    if (!sameField()) return pop.close();
    const focus = list.ownerDocument.activeElement;
    const path = focus?.closest<HTMLElement>('.buba-base-picker-row')?.dataset.path;
    const action = focus?.closest('button') ? 'button' : '[role="link"]';
    if (!pending) {
      values = readStored();
      chosen = selected();
    }
    refresh();
    if (tools.onSettings()) return;
    const scroll = list.scrollTop;
    render();
    list.scrollTop = scroll;
    if (path && !focus?.isConnected) {
      const row = [...list.querySelectorAll<HTMLElement>('.buba-base-picker-row')].find(
        (r) => r.dataset.path === path,
      );
      (row?.querySelector<HTMLElement>(action) ?? input).focus({ preventScroll: true });
    }
  };
  let frame = 0;
  const schedule = () => {
    if (!frame)
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        if (!pop.isClosed) update();
      });
  };
  const relevant = (f: TFile) => {
    if (f === file || db.store.baseIdOf(f.path) === target) schedule();
  };
  const changes = [
    db.store.onChange(schedule),
    db.store.onRowWrite(relevant),
    db.store.relations?.onChange(schedule),
    db.store.onGone((path) => {
      if (path === file.path) pop.close();
      else schedule();
    }),
  ];
  const cache = db.app.metadataCache;
  const ref = cache.on('changed', relevant);
  pop.onClose = () => {
    stripResize?.disconnect();
    for (const off of changes) off?.();
    cache.offref(ref);
    if (frame) win.cancelAnimationFrame(frame);
    done();
  };
  render();
  if (revealPath) {
    const row = [...list.querySelectorAll<HTMLElement>('.is-chosen')].find(
      (item) => item.dataset.path === revealPath,
    );
    if (row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }
  focusSearch(input);
  return close;
}

/** The picker's width: 340 px, and 100 more for each column of values beside the rows, up to three. */
export const pickerWidth = (columns: number): number => 340 + 100 * Math.min(3, columns);

/** Label of a relation field's limit. */
export function limitLabel(s: FieldSchema): string {
  return s.limit === 'one' ? t('limitOne') : t('limitNone');
}
