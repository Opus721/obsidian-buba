//                                                                                                            
//                                                                                                           
//                                                                                                           
//                              
import { fullProp, TITLE_PROP, type FieldType } from './fields.ts';

/** Shown properties of a view in order, the title always among them (first when the order lacks it). */
export function shownProps(order: readonly string[], isUser: (prop: string) => boolean): string[] {
  const list = order.map(fullProp).filter(isUser);
  if (!list.includes(TITLE_PROP)) list.unshift(TITLE_PROP);
  return [...new Set(list)];
}

/** The order with a property shown (added at the end) or hidden; the title cannot be hidden. */
export function withVisibility(order: readonly string[], prop: string, shown: boolean): string[] {
  const full = fullProp(prop);
  const has = order.some((p) => fullProp(p) === full);
  if (shown) return has ? [...order] : [...order, full];
  if (full === TITLE_PROP) return [...order];
  return order.filter((p) => fullProp(p) !== full);
}

/** A list with the item at `from` moved to index `to` (the index in the list without it). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item!);
  return out;
}

/** Properties of a list row around the title: `before` stand on its left, `after` at the right edge. */
export function aroundTitle(shown: readonly string[]): { before: string[]; after: string[] } {
  const at = shown.indexOf(TITLE_PROP);
  if (at < 0) return { before: [], after: [...shown] };
  return { before: shown.slice(0, at), after: shown.slice(at + 1) };
}

/** Phones reserve the leading strip for task marks. Desktops also allow row IDs. */
export function canLeadList(type: FieldType, phone = false): boolean {
  return type === 'status' || type === 'priority' || (!phone && type === 'uid');
}

/** Interpret legacy orders without changing their file. Displaced values keep their relative order on the right. */
export function listPropertyOrder(
  order: readonly string[],
  typeOf: (prop: string) => FieldType,
  phone = false,
): string[] {
  const { before, after } = aroundTitle(order);
  const leading: string[] = [];
  const movedIds: string[] = [];
  const displaced: string[] = [];
  for (const prop of before) {
    const type = typeOf(prop);
    if (canLeadList(type, phone)) leading.push(prop);
    else if (phone && type === 'uid') movedIds.push(prop);
    else displaced.push(prop);
  }
  return [...leading, TITLE_PROP, ...movedIds, ...displaced, ...after];
}

/** Old phone overrides had no divider. Preserve their first leading status; all other values stay visible
 * on the right, including standalone checkboxes. Reading either format never rewrites the saved view. */
export function phoneListPropertyOrder(order: readonly string[], typeOf: (p: string) => FieldType): string[] {
  if (order.includes(TITLE_PROP)) return listPropertyOrder(order, typeOf, true);
  const [first, ...rest] = order;
  return first && typeOf(first) === 'status' ? [first, TITLE_PROP, ...rest] : [TITLE_PROP, ...order];
}

/** Bound the drag marker and keyboard move to the same legal gap. Only movable marks can cross the title. */
export function listDropIndex(
  order: readonly string[],
  from: number,
  to: number,
  typeOf: (p: string) => FieldType,
  phone = false,
): number {
  const prop = order[from];
  if (!prop) return from;
  const title = order.indexOf(TITLE_PROP);
  const target = Math.max(0, Math.min(order.length - 1, to));
  if (prop === TITLE_PROP) {
    const firstOrdinary = order.findIndex((p) => p !== TITLE_PROP && !canLeadList(typeOf(p), phone));
    return firstOrdinary < 0 ? target : Math.min(target, firstOrdinary - 1);
  }
  return canLeadList(typeOf(prop), phone) ? target : Math.max(title + 1, target);
}

/* 
                                                                                                                   
                                                                                        
 */
export function titleFirst(shown: readonly string[]): string[] {
  return shown.includes(TITLE_PROP) ? [TITLE_PROP, ...shown.filter((p) => p !== TITLE_PROP)] : [...shown];
}

/**
 * The view's order after the columns other than the title were moved on a phone's table (`titleFirst`): `others` in
 * their new order, the title back at its stored place.
 */
export function withTitleKept(stored: readonly string[], others: readonly string[]): string[] {
  const at = stored.indexOf(TITLE_PROP);
  const out = others.filter((p) => p !== TITLE_PROP);
  if (at > -1) out.splice(Math.min(at, out.length), 0, TITLE_PROP);
  return out;
}

/**
 * Index where a dragged item lands: `mids` are the middles of the other items along the drag axis, in order,
 * and `pos` is the pointer. The item goes before the first item whose middle is past the pointer.
 */
export function dropIndex(mids: readonly number[], pos: number): number {
  const i = mids.findIndex((m) => pos < m);
  return i < 0 ? mids.length : i;
}
