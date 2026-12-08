import type { PersonGlyph } from '../core/bases/person-glyph.ts';

//                                                                                                              
//                                                                                                              
//                                                                                                   
//                                                                         

/** A person's avatar color (an option color id or `#rrggbb`); `null` — the owner («Me»). `undefined` — unknown. */
type Lookup = (name: string | null) => string | undefined;

let lookup: Lookup | null = null;

/** Sets where avatar colors come from; returns the undo for the plugin's unload. */
export function setPersonColors(fn: Lookup): () => void {
  lookup = fn;
  return () => {
    if (lookup === fn) lookup = null;
  };
}

/** Whether a name of the people list is a person or an agent; `undefined` — not in the list. */
type KindLookup = (name: string) => 'person' | 'agent' | undefined;

let kinds: KindLookup | null = null;

/**
 * Sets where an avatar's shape comes from (engine.md E15: a person a circle, an agent a rounded square); returns the
 * undo for the plugin's unload.
 */
export function setPersonKinds(fn: KindLookup): () => void {
  kinds = fn;
  return () => {
    if (kinds === fn) kinds = null;
  };
}

/** Whether `name` is a person or an agent (`null` — the owner, a person); `undefined` — the list does not know it. */
export function personKind(name: string | null): 'person' | 'agent' | undefined {
  if (name === null) return 'person';
  try {
    return kinds?.(name);
  } catch {
    return undefined;
  }
}

/** The avatar color of `name` (`null` — the owner), when the people list knows the person. */
export function personColor(name: string | null): string | undefined {
  try {
    return lookup?.(name);
  } catch {
    return undefined;
  }
}

/*                                                                                                         */
type GlyphLookup = (name: string | null) => { glyph: PersonGlyph; me: boolean } | undefined;

let glyphs: GlyphLookup | null = null;

/** Sets where an icon's drawing comes from; returns the undo for the plugin's unload. */
export function setPersonGlyphs(fn: GlyphLookup): () => void {
  glyphs = fn;
  return () => {
    if (glyphs === fn) glyphs = null;
  };
}

/** The drawing of `name` (`null` — the owner) and whether it is the owner; unknown — counted from the name. */
export function personGlyph(name: string | null): { glyph: PersonGlyph; me: boolean } | undefined {
  try {
    return glyphs?.(name);
  } catch {
    return undefined;
  }
}
