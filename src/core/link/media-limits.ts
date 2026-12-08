// Existing media descriptor limits, shared by paired exchange and fixed media route envelopes.
// Knowing limits never grants image consent, file access or operation capability.
export interface MediaLimits {
  imageBytes: number;
  chunkBytes: number;
  spaceBytes: number;
  baseBytes: number;
  incompleteBytes: number;
  concurrent: number;
  signerConcurrent: number;
  rowRefs: number;
  hourBytes: number;
}
export const MEDIA_CHUNK_BYTES = 180 * 1024;
const KEYS = [
  'imageBytes',
  'chunkBytes',
  'spaceBytes',
  'baseBytes',
  'incompleteBytes',
  'concurrent',
  'signerConcurrent',
  'rowRefs',
  'hourBytes',
] as const;
/** Same bounds as the original media protocol reader; copies only the nine public configured numbers. */
export function readMediaLimits(raw: unknown): MediaLimits | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (
    KEYS.some(
      (key) => typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]) || value[key] <= 0,
    ) ||
    (value.chunkBytes as number) > MEDIA_CHUNK_BYTES
  )
    return null;
  return Object.fromEntries(KEYS.map((key) => [key, value[key]])) as unknown as MediaLimits;
}
