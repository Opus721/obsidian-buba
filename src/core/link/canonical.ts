// The existing wire canonical JSON, shared with durable proofs and status anchors. Its output is unchanged.
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with the keys of every object sorted: one text for one value, whatever order its keys came in. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v ?? null)).join(',')}]`;
  if (isObj(value)) {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Admit bounded JSON before hashing untrusted proof/event objects. Unlike stableJson's historical permissive
 * API, this refuses cycles, sparse arrays, undefined/non-finite values, custom objects and excessive depth/work;
 * no normalization, clipping or omission can accidentally turn malformed values into trusted JSON.
 */
export function exactCanonicalJson(value: unknown, maxBytes: number): string | null {
  let nodes = 0;
  let bytes = 0;
  let fields = 0;
  const parents = new Set<object>();
  const add = (count: number): boolean => {
    bytes += count;
    return bytes <= maxBytes;
  };
  // Count JSON.stringify's exact string spelling, including lone-surrogate escapes, without building it.
  const string = (text: string): boolean => {
    if (text.length > maxBytes || !add(2)) return false;
    for (let at = 0; at < text.length; at++) {
      const c = text.charCodeAt(at);
      let count: number;
      if (c === 34 || c === 92) count = 2;
      else if (c < 32) count = [8, 9, 10, 12, 13].includes(c) ? 2 : 6;
      else if (c < 128) count = 1;
      else if (c < 2048) count = 2;
      else if (c >= 0xd800 && c <= 0xdbff) {
        const next = text.charCodeAt(at + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          count = 4;
          at++;
        } else count = 6;
      } else if (c >= 0xdc00 && c <= 0xdfff) count = 6;
      else count = 3;
      if (!add(count)) return false;
    }
    return true;
  };
  const valid = (v: unknown, depth: number): boolean => {
    if (++nodes > maxBytes || depth > 16) return false;
    if (v === null) return add(4);
    if (typeof v === 'boolean') return add(v ? 4 : 5);
    if (typeof v === 'number') return Number.isFinite(v) && add(JSON.stringify(v).length);
    if (typeof v === 'string') return string(v);
    if (typeof v !== 'object' || parents.has(v)) return false;
    if (
      !Array.isArray(v) &&
      Object.getPrototypeOf(v) !== Object.prototype &&
      Object.getPrototypeOf(v) !== null
    )
      return false;
    parents.add(v);
    let result: boolean;
    if (Array.isArray(v)) {
      result = v.length <= maxBytes && add(2) && Object.keys(v).length === v.length;
      if (result)
        for (let index = 0; index < v.length; index++) {
          const property = Object.getOwnPropertyDescriptor(v, String(index));
          if (
            (index > 0 && !add(1)) ||
            !property ||
            !Object.hasOwn(property, 'value') ||
            !valid(property.value, depth + 1)
          ) {
            result = false;
            break;
          }
        }
    } else {
      result = add(2) && Object.getOwnPropertySymbols(v).length === 0;
      let count = 0;
      // No descriptors/entries clone of a potentially large object before its aggregate budget is known.
      if (result)
        for (const key in v) {
          if (!Object.hasOwn(v, key)) continue;
          const property = Object.getOwnPropertyDescriptor(v, key);
          if (
            ++fields > maxBytes ||
            (count++ > 0 && !add(1)) ||
            !string(key) ||
            !add(1) ||
            !property ||
            !property.enumerable ||
            !Object.hasOwn(property, 'value') ||
            !valid(property.value, depth + 1)
          ) {
            result = false;
            break;
          }
        }
    }
    parents.delete(v);
    return result;
  };
  try {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !valid(value, 0)) return null;
    // Every output byte has already been charged. stableJson can now materialize at most maxBytes.
    const text = stableJson(value);
    return text.length <= bytes ? text : null;
  } catch {
    return null;
  }
}
