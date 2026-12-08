/** A fold triangle extends just over 4px from its centre. Keep the previous guide clear of its ink. */
export const PHONE_MIN_INDENT = 8;

/** Spend the trailing inset and then the file icon before shortening a deep title. */
export function phoneIndentPlan(
  room: number,
  depth: number,
  icon: number,
): { step: number; room: number; icon: number } {
  const full = depth ? Math.floor(room / depth) : 20;
  return { step: Math.max(PHONE_MIN_INDENT, Math.min(20, full)), room, icon };
}

export function phoneDepthSpace(plan: ReturnType<typeof phoneIndentPlan>, depth: number) {
  const needed = depth > 0 ? Math.max(0, depth * plan.step - plan.room) : 0;
  return { end: Math.min(8, needed), iconRoom: needed > 8 ? Math.max(0, plan.icon - (needed - 8)) : null };
}

/** Keep whole property previews in their configured order. Reserve the menu whenever a value is hidden. */
export function fitPhoneProperties(
  widths: readonly number[],
  room: number,
  gap: number,
  more: number,
  twoLines: boolean,
  hasEmpty = false,
  menuGap = gap,
): number {
  const limit = twoLines ? widths.length : Math.min(1, widths.length);
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  if (!hasEmpty && limit === widths.length && total <= room) return limit;
  let remaining = room - more - menuGap;
  for (let i = 0; i < limit; i++) {
    if (widths[i]! > remaining) return i;
    remaining -= widths[i]! + gap;
  }
  return limit;
}
