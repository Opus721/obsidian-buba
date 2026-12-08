//                                                                                                                
// color names (`green`) in their schema files; the name stays, the tone is the bright row's: red, orange, yellow,
// green, blue, purple and pink as their own, brown takes the free cyan (shown as «Light blue»). Default and Gray
// stay neutral and follow the theme. Names of earlier builds still read (`cyan` is Blue, `magenta` Purple), and a
// custom `#rrggbb` — the two unnamed tones of the row among them — is used as is. A pill is the tone's text on a
// light tint of the tone (popover.css). No `obsidian` import.

/** The palette in Notion's order. */
export const OPTION_COLORS = [
  'default',
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
] as const;
export type OptionColor = (typeof OPTION_COLORS)[number];

/** The bright row's tone of each name; `null` — neutral, the theme grey. The numbers are FIXED_COLORS' own. */
const TONES: Readonly<Record<OptionColor, string | null>> = {
  default: null,
  gray: null,
  brown: '#00deff',
  orange: '#ff9c00',
  yellow: '#bfd300',
  green: '#00ff8f',
  blue: '#4ea7fc',
  purple: '#b18cff',
  pink: '#ff00f8',
  red: '#ff007e',
};

/* 
                                                                                                              
                                                                                     
 */
export const PICKER_COLORS: readonly string[] = [
  'default',
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'brown',
  'blue',
  'purple',
  'pink',
  '#ff00a5',
  '#ff7ab9',
];

/** Names of earlier builds (the bright Buba palette had them) and the palette color each reads as. */
const LEGACY: Readonly<Record<string, OptionColor>> = { cyan: 'blue', magenta: 'purple' };

/** Strong tone of each named option color (the names that have one). */
export const OPTION_HEX: Readonly<Record<string, string>> = Object.fromEntries(
  [...OPTION_COLORS, ...Object.keys(LEGACY)].flatMap((name) => {
    const hex = TONES[canonical(name)!];
    return hex ? [[name, hex]] : [];
  }),
);

const HEX = /^#[0-9a-f]{6}$/i;

/** The palette color a stored name stands for: itself, or the color an old name reads as; `null` otherwise. */
export function optionColorName(color: unknown): OptionColor | null {
  return canonical(color);
}

function canonical(color: unknown): OptionColor | null {
  if (typeof color !== 'string') return null;
  if (Object.hasOwn(TONES, color)) return color as OptionColor;
  return Object.hasOwn(LEGACY, color) ? LEGACY[color]! : null;
}

/**
 * CSS color of an option color: the strong tone for a known name, the value itself for `#rrggbb`, `null` for
 * Default, Gray and anything else (then the theme grey is used). Only these two forms reach a style.
 */
export function optionColorCss(color: unknown): string | null {
  if (typeof color !== 'string') return null;
  if (HEX.test(color)) return color.toLowerCase();
  const name = canonical(color);
  return name ? TONES[name] : null;
}
