// Property types of base fields in Obsidian's own list of property types (`.obsidian/types.json`, the internal
// `metadataTypeManager`, guarded: absent in a version — nothing is told). A field made as a date, number or
// checkbox tells Obsidian its type at once, so the views' sorts by it work in the session it is made (review 6B,
// R6-1); without it Obsidian learns the type from the values only at its next start.
import type { App } from 'obsidian';
import { noteKey, obsidianType, type FieldSchema } from '../../core/bases/fields.ts';

interface TypeManager {
  getAssignedWidget?: (name: string) => string | null | undefined;
  setType?: (name: string, type: string) => void;
}

const typesOf = (app: App): TypeManager | undefined =>
  (app as App & { metadataTypeManager?: TypeManager }).metadataTypeManager;

/**
 * Tells Obsidian the types of `fields`. A property with a type already assigned keeps it — the person chose it,
 * and the list is one for the whole vault — unless `replace`: the person has just changed the field's type here.
 */
export function tellPropertyTypes(app: App, fields: readonly FieldSchema[], replace = false): void {
  const types = typesOf(app);
  if (typeof types?.setType !== 'function') return;
  for (const field of fields) {
    const type = obsidianType(field);
    const key = noteKey(field.prop);
    if (!type || !key) continue;
    const assigned = types.getAssignedWidget?.(key);
    if (assigned === type || (assigned && !replace)) continue;
    try {
      types.setType(key, type);
    } catch (error) {
      console.warn(`Buba: property type of ${key} not set`, error);
    }
  }
}
