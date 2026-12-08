import { LIST_PREVIEW_MAX, moreChipWidth } from '../../../core/bases/chip-fit.ts';

/** One leading grid per desktop view. Empty cells keep its axis; when the chosen columns exceed the available
 * width, a whole column moves to the row's existing metadata overflow, identically for every rendered row. */
export function fitLeadingColumns(body: HTMLElement, configuredRight?: boolean): boolean {
  const width = body.clientWidth;
  if (!width) return false;
  const rows = [
    ...body.querySelectorAll<HTMLElement>(':scope > .buba-base-list-row.is-aligned:not(.buba-base-add)'),
  ];
  if (!rows.length) return false;
  const style = body.win.getComputedStyle(rows[0]!);
  const gap = parseFloat(style.columnGap) || 0;
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const cells = rows.flatMap((row) => [
    ...row.querySelectorAll<HTMLElement>(':scope > .mod-left > .buba-base-list-prop'),
  ]);
  const widths = new Map<string, number>();
  const relationFloors = new Map<string, number>();
  for (const cell of cells) {
    const prop = cell.dataset.column ?? cell.dataset.prop;
    if (!prop) continue;
    const own = parseFloat(cell.style.getPropertyValue('--buba-base-list-w')) || 20;
    if (cell.hasClass('is-leading-relation')) {
      const count = Number(cell.dataset.leadingLinks ?? 0);
      const floor = count > 1 ? moreChipWidth(count) : 36;
      relationFloors.set(prop, Math.max(relationFloors.get(prop) ?? 0, floor));
    }
    widths.set(prop, Math.max(widths.get(prop) ?? 0, own));
  }
  const hasRight =
    configuredRight ??
    rows.some((row) => row.querySelector('.mod-right > .buba-base-list-prop:not(.buba-base-empty-action)'));
  // Reserve a readable title, a modest right-hand strip if it exists, the inter-strip gaps and the overflow.
  // Ordinary status + priority + ID stay intact at normal desktop widths; no column is partially clipped.
  const title = Math.min(240, Math.max(120, width * 0.45));
  const right = hasRight ? Math.min(160, width * 0.2) : 0;
  const budget = Math.max(0, width - padding - title - right - gap * 2 - 24);
  // An entire column keeps one width across rows. Adjustable links first consume their own spare
  // width, down to the complete-list counter, before a column moves to the row overflow.
  for (const [prop, floor] of relationFloors)
    widths.set(prop, Math.max(floor, Math.min(widths.get(prop)!, LIST_PREVIEW_MAX, budget)));
  const leadingGap = relationFloors.size ? 4 : 2;
  body.toggleClass('has-leading-relations', relationFloors.size > 0);
  let deficit =
    [...widths.values()].reduce((a, b) => a + b, Math.max(0, widths.size - 1) * leadingGap) - budget;
  for (const [prop, floor] of relationFloors) {
    const width = widths.get(prop)!;
    const shrink = Math.min(Math.max(0, deficit), Math.max(0, width - floor));
    widths.set(prop, width - shrink);
    deficit -= shrink;
  }
  const hidden = new Set<string>();
  let used = 0;
  for (const [prop, own] of widths) {
    const next = used + (used ? leadingGap : 0) + own;
    if (next > budget) hidden.add(prop);
    else used = next;
  }
  let changed = false;
  for (const cell of cells) {
    const prop = cell.dataset.column ?? cell.dataset.prop ?? '';
    if (relationFloors.has(prop)) {
      const fitted = widths.get(prop)! + 'px';
      if (cell.style.getPropertyValue('--buba-leading-fit') !== fitted) {
        cell.setCssProps({ '--buba-leading-fit': fitted });
        changed = true;
      }
    }
    const hide = hidden.has(prop);
    if (cell.hasClass('is-metadata-hidden') !== hide) {
      cell.toggleClass('is-metadata-hidden', hide);
      changed = true;
    }
  }
  return changed;
}
