import { Platform, type TFile } from 'obsidian';
import { TITLE_PROP, type FieldSchema } from '../../../core/bases/fields.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { Db } from './db.ts';
import { linkedViewport, type LinkedListItem } from './linked-list.ts';
import { linkedStatus } from './linked-rows.ts';
import { popHeader, Popover } from './popover.ts';
import { pickerTools, type PickerOptions } from './picker-tools.ts';
import { orderedPickerRows, pickable, pickerGroups, renderPickerProperty } from './picker-rows.ts';
import './relation-picker.css';

interface ChildSource {
  field?: FieldSchema;
  /** The board survives replacement of its virtual card and counter. */
  owner?: HTMLElement;
  rows(): readonly TFile[];
  observe?(refresh: () => void): () => void;
  statusEditable: boolean;
  closed(panel: HTMLElement): void;
}

/** The owner of the count supplies exactly its direct children, in their initial order. */
export function openChildRows(db: Db, anchor: HTMLElement, parent: TFile, source: ChildSource) {
  const title = t('subItems');
  const pop = new Popover(
    db.app,
    anchor,
    'buba-subitems-pop buba-linked-pop buba-base-rel-picker',
    560,
    source.owner,
  );
  pop.backTo = anchor;
  const body = pop.el.createDiv({ cls: 'buba-base-rel-body' });
  popHeader(body, title, () => pop.close());
  const status = linkedStatus(db, db.baseId)?.prop;
  const number = db.store.fields(db.baseId).find((field) => field.type === 'uid')?.prop;
  const initial = source.field;
  // Clone only the picker's settings. Browsing works even in a legacy base without a reverse field.
  const options: PickerOptions = {
    pickerProps: [
      ...new Set(
        [status, number, ...(initial?.pickerProps ?? [])].filter((p): p is string => !!p && p !== TITLE_PROP),
      ),
    ],
    pickerGroup: initial?.pickerGroup,
    pickerSort: initial?.pickerSort,
    pickerDescending: initial?.pickerDescending,
    pickerFilter: initial?.pickerFilter?.map((c) => ({ ...c })),
  };
  const tools = pickerTools(
    pop,
    () => anchor,
    body,
    db,
    title,
    () => options,
    (change) => change(options),
    () => draw(),
    [status, number].filter((p): p is string => !!p),
  );
  tools.input.setAttribute('aria-label', tools.input.placeholder);
  const summary = body.createDiv({ cls: 'buba-subitems-summary' });
  const count = summary.createSpan({ attr: { 'aria-live': 'polite' } });
  const reset = summary.createEl('button', {
    cls: 'buba-base-link-btn',
    type: 'button',
    text: t('subitemsReset'),
  });
  const viewport = linkedViewport(
    body,
    db,
    title,
    (file) => {
      pop.close();
      db.openRow(file);
    },
    {
      statusEditable: source.statusEditable,
      decorate(el, item) {
        if (!item.file) return;
        el.dataset.path = item.file.path;
        const extra = (options.pickerProps ?? []).filter((p) => p !== status && p !== number);
        for (const prop of extra) {
          const cell = el.createSpan({
            cls: 'buba-base-rel-prop',
            attr: { 'aria-label': db.displayName(prop) },
          });
          cell.inert = true;
          renderPickerProperty(db, cell, item.file, prop);
        }
      },
    },
  );
  function draw(): void {
    if (pop.isClosed || tools.onSettings()) return;
    const all = source.rows();
    const query = tools.input.value.trim().toLocaleLowerCase();
    const filtered = !!options.pickerFilter?.length;
    const narrowing = filtered || !!query;
    const matches = narrowing
      ? all.filter(
          (f) =>
            (!query || db.title(f).toLocaleLowerCase().includes(query)) &&
            pickable(db, db, options.pickerFilter, f),
        )
      : all;
    const sorted = orderedPickerRows(db, db, matches, options);
    const items: LinkedListItem[] = [];
    for (const group of pickerGroups(db, db, sorted, options.pickerGroup)) {
      if (group.label !== null)
        items.push({ heading: true, key: JSON.stringify([group.key]), label: group.label });
      for (const f of group.rows)
        items.push({
          key: JSON.stringify([group.key, f.path]),
          file: f,
          label: db.title(f),
          baseId: db.baseId,
        });
    }
    count.setText(
      narrowing
        ? t('subitemsFiltered', { shown: matches.length, total: all.length })
        : t('subItemsCount', { count: all.length }),
    );
    reset.hidden = !narrowing;
    tools.active(filtered);
    const props = options.pickerProps ?? [];
    const extra = props.filter((p) => p !== status && p !== number);
    viewport.body.toggleClass('hide-child-status', !status || !props.includes(status));
    viewport.body.toggleClass('hide-child-number', !number || !props.includes(number));
    pop.el.setCssProps({ '--buba-base-pop-width': 560 + 100 * Math.min(3, extra.length) + 'px' });
    viewport.draw(items, t('nothingFound'), JSON.stringify(props));
  }
  reset.addEventListener('click', () => {
    tools.input.value = '';
    delete options.pickerFilter;
    viewport.body.scrollTop = 0;
    draw();
    if (!Platform.isPhone) tools.input.focus({ preventScroll: true });
    else viewport.body.focus({ preventScroll: true });
  });
  tools.input.addEventListener('input', () => {
    viewport.body.scrollTop = 0;
    draw();
  });
  tools.input.addEventListener('keydown', (event) => {
    if (event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'ArrowUp') viewport.focusLast();
    else if (viewport.focusFirst() && event.key === 'Enter') {
      viewport.body.ownerDocument.activeElement?.closest<HTMLElement>('.buba-linked-row')?.click();
    }
  });
  const win = body.win;
  let frame: number | null = null;
  const schedule = () => {
    if (frame !== null || pop.isClosed) return;
    frame = win.requestAnimationFrame(() => {
      frame = null;
      draw();
    });
  };
  const relevant = (f: TFile) => {
    if (f.path === parent.path || db.store.baseIdOf(f.path) === db.baseId) schedule();
  };
  const cache = db.app.metadataCache;
  const ref = cache.on('changed', relevant);
  const off = [
    source.observe?.(schedule),
    db.store.onRowWrite(relevant),
    db.store.onChange(() => {
      viewport.invalidate();
      schedule();
    }),
    db.store.relations?.onChange(schedule),
    db.store.onGone((path) => {
      if (path === parent.path) {
        pop.backTo = source.owner?.closest<HTMLElement>('.buba-base') ?? null;
        pop.close();
      } else schedule();
    }),
  ];
  pop.onClose = () => {
    for (const remove of off) remove?.();
    cache.offref(ref);
    if (frame !== null) win.cancelAnimationFrame(frame);
    viewport.dispose();
    source.closed(pop.el);
  };
  draw();
  if (!Platform.isPhone) tools.input.focus({ preventScroll: true });
  return {
    close: () => pop.close(false),
    move(next: HTMLElement, focus: HTMLElement) {
      if (pop.isClosed || (next === anchor && focus === pop.backTo)) return;
      anchor = next;
      pop.backTo = focus;
      pop.place(next);
      pop.repositionWithChildren();
    },
  };
}
