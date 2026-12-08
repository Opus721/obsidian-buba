// Hue, saturation and value of a color, for Buba's own color field (src/platform/color/spectrum.ts): the
// square is saturation across and value down, the bar under it the hue. Pure, without the DOM.
import type { HexColor } from './value.ts';

/** `h` 0–360, `s` and `v` 0–1. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** `#rrggbb` → hue, saturation, value. A grey has hue 0. */
export function hexToHsv(hex: HexColor): Hsv {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

/** Hue, saturation, value → `#rrggbb`; out-of-range values are clamped. */
export function hsvToHex({ h, s, v }: Hsv): HexColor {
  const hue = (((h % 360) + 360) % 360) / 60;
  const sat = clamp01(s);
  const val = clamp01(v);
  const c = val * sat;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const [r, g, b] =
    hue < 1
      ? [c, x, 0]
      : hue < 2
        ? [x, c, 0]
        : hue < 3
          ? [0, c, x]
          : hue < 4
            ? [0, x, c]
            : hue < 5
              ? [x, 0, c]
              : [c, 0, x];
  const m = val - c;
  const part = (p: number) =>
    Math.round((p + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}` as HexColor;
}
