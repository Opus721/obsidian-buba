//                                                                                                                  
// «letter» (the name's first letter). The drawing is an optional key of the person's file (`glyph`): while it is not
// chosen it is counted from the name, the same at every opening, and no old file is written to give it one. A new
// person or agent gets a random drawing among those nobody has yet. No `obsidian` import.

/*                                                                                                                      
                                   */
/** One shape of a drawing: its SVG tag and attributes. */
export type GlyphShape = readonly [
  tag: 'path' | 'circle' | 'rect' | 'polygon',
  attrs: Readonly<Record<string, string>>,
];

/** A filled outline with a round-joined stroke of `w` in the drawing's colour: corners soft, thin parts thicker. */
const solid = (d: string, w = '1'): GlyphShape => [
  'path',
  { d, stroke: 'currentColor', 'stroke-width': w, 'stroke-linejoin': 'round' },
];
const dot = (cx: number, cy: number, r: number): GlyphShape => [
  'circle',
  { cx: String(cx), cy: String(cy), r: String(r) },
];

export const GLYPHS = {
  clover: [
    dot(7, 7, 5),
    dot(17, 7, 5),
    dot(7, 17, 5),
    dot(17, 17, 5),
    ['rect', { x: '7', y: '7', width: '10', height: '10' }],
  ],
  cross: [solid('M8.5 2h7v6.5H22v7h-6.5V22h-7v-6.5H2v-7h6.5z')],
  steps: [solid('M2 22v-6.67h6.67V8.67h6.66V2H22v20z')],
  // A crescent: a circle r 8 less a circle r 7; the round-joined stroke 4 makes its horns round and 2 px thick at 12.
  moon: [solid('M10.06 4.14A8 8 0 1 0 19.86 13.94A7 7 0 0 1 10.06 4.14Z', '4')],
  dots: [5, 12, 19].flatMap((y) => [5, 12, 19].map((x) => dot(x, y, 2.6))),
  hourglass: [solid('M4 2h16v4.5L14.5 12l5.5 5.5V22H4v-4.5L9.5 12 4 6.5z')],
  bridge: [solid('M2 3h6.5v6h7V3H22v18h-6.5v-6h-7v6H2z')],
  diamond: [solid('M12 1.5 22.5 12 12 22.5 1.5 12z')],
  ring: [
    [
      'path',
      {
        'fill-rule': 'evenodd',
        d: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20zm0 5.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 1 1 0-9z',
      },
    ],
  ],
  wave: [['path', { d: 'M2 8.5c3.33-4 6.67-4 10 0s6.67 4 10 0v7c-3.33 4-6.67 4-10 0s-6.67-4-10 0z' }]],
  drop: [['path', { d: 'M12 2c-1.6 1.9-7 8.1-7 13a7 7 0 0 0 14 0c0-4.9-5.4-11.1-7-13z' }]],
  star: [
    [
      'polygon',
      { points: starPoints(), stroke: 'currentColor', 'stroke-width': '4', 'stroke-linejoin': 'round' },
    ],
  ],
} satisfies Record<string, readonly GlyphShape[]>;

export type GlyphId = keyof typeof GLYPHS;
/** A drawing or the name's first letter. */
export type PersonGlyph = GlyphId | 'letter';

export const GLYPH_IDS = Object.keys(GLYPHS) as GlyphId[];
/** The «Icon» window's grid: «letter» first, then the drawings (6 × 2 shows the first eleven and «letter»). */
export const GLYPH_CHOICES: readonly PersonGlyph[] = ['letter', ...GLYPH_IDS];

/** A five-point star whose box is centred on the 24 grid. */
function starPoints(): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 4.2 : 8.4;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    // The centre lowered so the drawing's box is centred: (8.4 − 8.4·cos 36°) / 2.
    pts.push(`${(12 + r * Math.cos(a)).toFixed(3)} ${(12.802 + r * Math.sin(a)).toFixed(3)}`);
  }
  return pts.join(' ');
}

export function isPersonGlyph(v: unknown): v is PersonGlyph {
  return typeof v === 'string' && (v === 'letter' || v in GLYPHS);
}

/** A drawing counted from the name: the same name gives the same drawing on every device and at every opening. */
export function nameGlyph(name: string): GlyphId {
  let h = 2166136261;
  for (const ch of name.trim().toLocaleLowerCase()) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return GLYPH_IDS[h % GLYPH_IDS.length]!;
}

/** The drawing a person shows: the chosen one, else the one counted from the name. */
export function glyphOf(person: { name: string; glyph?: PersonGlyph }): PersonGlyph {
  return person.glyph ?? nameGlyph(person.name);
}

/**
 * A random drawing nobody among `people` shows yet (chosen or counted from the name); when all are taken, any
 * drawing. `random` — a number in [0, 1).
 */
export function freeGlyph(
  people: readonly { name: string; glyph?: PersonGlyph }[],
  random: () => number = Math.random,
): GlyphId {
  const taken = new Set(people.map(glyphOf));
  const free = GLYPH_IDS.filter((g) => !taken.has(g));
  const from = free.length ? free : GLYPH_IDS;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
}

/*                                                                             */
export const PERSON_TONES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'brown'] as const;

/** A random tone nobody among `people` has yet; when all are taken, any. `random` — a number in [0, 1). */
export function freeTone(people: readonly { color: string }[], random: () => number = Math.random): string {
  const taken = new Set(people.map((p) => p.color));
  const free = PERSON_TONES.filter((c) => !taken.has(c));
  const from: readonly string[] = free.length ? free : PERSON_TONES;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
}

/**
 * A repeatable «random» from a text: the same text gives the same numbers in [0, 1) every time. For a run that must
 * write the same files when repeated (the Notion transfer with `--add-missing`), in place of `Math.random`.
 */
export function seededRandom(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
