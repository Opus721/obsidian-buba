// Canonical wire identifiers. Importing a scalar guard must not load operation authorizers or UI dictionaries.
export const WIRE_ID_MAX = 200;
/** An id: short, one line, never a path (no slash, no backslash). */
export function isWireId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > WIRE_ID_MAX) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x2f || code === 0x5c) return false;
  }
  return true;
}
