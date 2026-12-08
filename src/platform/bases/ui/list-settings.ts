import type { PinColumn } from '../../../core/bases/list-plan.ts';
import { autoPin } from '../../../core/bases/list-plan.ts';
import { OPEN_MODES, type OpenMode } from '../../../core/bases/page.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { ListDensity } from './ctx.ts';
import { menuRow } from './popover.ts';

export const OPEN_ICONS: Record<OpenMode, string> = {
  center: 'app-window',
  page: 'maximize-2',
};
export const openLabel = (m: OpenMode): string => (m === 'page' ? t('openPage') : t('openCenter'));
const DENSITIES: readonly ListDensity[] = ['compact', 'medium', 'spacious'];
export const densityLabel = (d: ListDensity): string =>
  t(d === 'compact' ? 'densityCompact' : d === 'spacious' ? 'densitySpacious' : 'densityMedium');

export function listDensityRows(
  el: HTMLElement,
  current: ListDensity,
  pick: (density: ListDensity) => void,
): void {
  for (const density of DENSITIES)
    menuRow(el, { label: densityLabel(density), checked: current === density }, () => pick(density));
}

export function listPinRows(
  el: HTMLElement,
  columns: readonly PinColumn[],
  current: string | false | null,
  label: (property: string) => string,
  pick: (property: string | false | null) => void,
): void {
  el.createDiv({ cls: 'buba-base-pop-hint', text: t('pinnedColumnHint') });
  const auto = autoPin(columns);
  menuRow(el, { label: t('pinAuto'), value: auto ? label(auto) : undefined, checked: current === null }, () =>
    pick(null),
  );
  for (const { prop } of columns)
    menuRow(el, { label: label(prop), checked: current === prop }, () => pick(prop));
  menuRow(el, { label: t('none'), checked: current === false }, () => pick(false));
}

export function listOpenRows(el: HTMLElement, current: OpenMode, pick: (mode: OpenMode) => void): void {
  for (const mode of OPEN_MODES)
    menuRow(el, { icon: OPEN_ICONS[mode], label: openLabel(mode), checked: current === mode }, () =>
      pick(mode),
    );
}
