// Complete linked rows remain a virtual native list; viewing never invokes the relation editor.
import { Platform, type TFile } from 'obsidian';
import { ItemHeights } from '../../../core/bases/virtual.ts';
import { t } from '../../../core/i18n/dict/bases-relations.ts';
import { textButton } from '../../ui/text-button.ts';
import type { Db } from './db.ts';
import { linkedColumns, renderLinkedRow, type LinkedRow } from './linked-rows.ts';
import { popHeader, Popover } from './popover.ts';
import { VirtualList } from './virtual-list.ts';
import '../../../bases/screens.css';
import './linked-list.css';

export interface LinkedHeading {
  key: string;
  label: string;
  heading: true;
}
export type LinkedListItem = LinkedRow | LinkedHeading;
const isHeading = (item: LinkedListItem): item is LinkedHeading => 'heading' in item;

export function linkedViewport(
  host: HTMLElement,
  db: Db,
  title: string,
  open: (file: TFile) => void,
  options?: { statusEditable: boolean; decorate?(el: HTMLElement, row: LinkedRow): void },
) {
  const body = host.createDiv({
    cls: 'buba-linked-list buba-linked-scroll buba-base-list',
    attr: { tabindex: '0', 'aria-label': title },
  });
  const empty = body.createDiv({ cls: 'buba-base-pop-hint', text: t('empty') });
  const list = new VirtualList(body.createDiv({ attr: { role: 'list' } }));
  const height = Platform.isPhone ? 44 : 32;
  let rows: readonly LinkedListItem[] = [];
  const emptyLabel = t('empty');
  let invalidate = '';
  let active = -1;
  const update = (): void => {
    const box = body.getBoundingClientRect();
    list.update(box.top, box.bottom);
    // A retained virtual item can move or stay while the collection shrinks. Refresh list semantics without
    // replacing its native row or an editor anchored in it.
    for (const item of list.content.querySelectorAll<HTMLElement>('.buba-base-vitem')) {
      item.setAttr('aria-posinset', String(Number(item.dataset.index) + 1));
      item.setAttr('aria-setsize', String(rows.length));
    }
  };
  const draw = (snapshot: readonly LinkedListItem[] | null, emptyText = emptyLabel, version = ''): void => {
    invalidate = version;
    const focused = body.ownerDocument.activeElement;
    const focusedStatus = focused?.closest('.mod-status[tabindex]');
    const item = focused?.closest<HTMLElement>('.buba-base-vitem');
    const focusedItem = item && list.content.contains(item) ? rows[Number(item.dataset.index)] : undefined;
    const focusedFile = focusedItem && !isHeading(focusedItem) ? focusedItem.file?.path : undefined;
    rows = snapshot ?? [];
    empty.setText(snapshot ? emptyText : t('unavailable'));
    active = Math.min(active, rows.length - 1);
    empty.hidden = !!rows.length;
    linkedColumns(
      body,
      db,
      rows.filter((r): r is LinkedRow => !isHeading(r)),
    );
    list.set({
      heights: new ItemHeights(rows.map(() => height)),
      key: (i) => rows[i]!.key,
      version: (i) => {
        const row = rows[i]!;
        if (isHeading(row)) return row.label;
        return JSON.stringify([
          invalidate,
          row.label,
          row.taskCount,
          row.archived,
          row.file ? db.store.rowVersion(row.file.path) : null,
        ]);
      },
      render: (i) => {
        const item = list.content.createDiv({
          attr: {
            role: 'listitem',
            tabindex: '-1',
            'aria-posinset': String(i + 1),
            'aria-setsize': String(rows.length),
          },
        });
        const row = rows[i]!;
        if (isHeading(row)) {
          item.createDiv({ cls: 'buba-base-pop-section buba-base-rel-group', text: row.label });
        } else {
          const element = renderLinkedRow(
            item,
            db,
            row,
            open,
            options?.statusEditable ?? true,
            options?.statusEditable === true,
          );
          options?.decorate?.(element, row);
        }
        return item;
      },
    });
    update();
    if (
      focusedItem &&
      !focused?.isConnected &&
      body.ownerDocument.activeElement === body.ownerDocument.body
    ) {
      let moved = rows.findIndex((row) => row.key === focusedItem.key);
      // Multi-valued groups can repeat a file. Keep its original occurrence, then follow the file
      // if it changed groups. Never transfer an actionable status to an unrelated row.
      if (moved < 0 && focusedFile)
        moved = rows.findIndex((row) => !isHeading(row) && row.file?.path === focusedFile);
      if (moved < 0 || !focusRow(moved, 1, !!focusedStatus)) body.focus({ preventScroll: true });
    }
  };
  body.addEventListener('scroll', update, { passive: true });
  const focusRow = (start: number, direction: number, status = false): boolean => {
    let i = start;
    while (i >= 0 && i < rows.length && isHeading(rows[i]!)) i += direction;
    if (i < 0 || i >= rows.length) return false;
    active = i;
    const top = list.offsetOf(active);
    if (top < body.scrollTop) body.scrollTop = top;
    else if (top + height > body.scrollTop + body.clientHeight)
      body.scrollTop = top + height - body.clientHeight;
    update();
    const item = list.element(rows[active]!.key);
    const target = status
      ? item?.querySelector<HTMLElement>('.mod-status[tabindex]')
      : (item?.querySelector<HTMLElement>('.buba-linked-row[tabindex]') ?? item);
    if (!target) return false;
    target.focus({ preventScroll: true });
    return true;
  };
  body.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !rows.length) return;
    const at = (event.target as Element).closest<HTMLElement>('.buba-base-vitem')?.dataset.index;
    if (at !== undefined) active = Number(at);
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Home') focusRow(0, 1);
    else if (event.key === 'End') focusRow(rows.length - 1, -1);
    else if (event.key === 'ArrowDown') focusRow(active + 1, 1);
    else focusRow(Math.max(0, active - 1), -1);
  });
  const resize = new (body.win as Window & typeof window).ResizeObserver(() => {
    linkedColumns(
      body,
      db,
      rows.filter((r): r is LinkedRow => !isHeading(r)),
    );
    update();
  });
  resize.observe(body);
  return {
    body,
    draw,
    focusFirst: () => focusRow(0, 1),
    focusLast: () => focusRow(rows.length - 1, -1),
    invalidate: () => list.invalidate(),
    dispose: () => {
      resize.disconnect();
      list.clear();
    },
  };
}

export function openLinkedRows(
  db: Db,
  anchor: HTMLElement,
  title: string,
  read: () => readonly LinkedRow[] | null,
  closed?: (panel: HTMLElement) => void,
): () => void {
  const pop = new Popover(db.app, anchor, 'buba-linked-pop', 560);
  pop.backTo = anchor;
  popHeader(pop.el, title, () => pop.close());
  const viewport = linkedViewport(pop.el, db, title, (file) => {
    pop.close();
    db.openRow(file);
  });
  const draw = () => viewport.draw(read());
  const off = db.store.onChange(() => {
    viewport.invalidate();
    draw();
  });
  const offRows = db.store.onRowWrite(draw);
  const offRelations = db.store.relations?.onChange(draw);
  pop.onClose = () => {
    off();
    offRows();
    offRelations?.();
    viewport.dispose();
    closed?.(pop.el);
  };
  draw();
  viewport.body.focus({ preventScroll: true });
  return () => pop.close(false);
}

export function allLinkedButton(
  host: HTMLElement,
  db: Db,
  title: string,
  read: () => readonly LinkedRow[] | null,
  count = read()?.length ?? 0,
  open?: (anchor: HTMLElement) => void,
): HTMLButtonElement {
  const button = textButton(
    host,
    t('all', { count }),
    'quiet',
    {
      onClick: (e) => {
        e.stopPropagation();
        if (open) open(button);
        else openLinkedRows(db, button, title, read);
      },
    },
    'buba-linked-all',
  );
  button.setAttr('aria-label', t('openAll', { count }));
  return button;
}
