//                                                                                                       
//                                                                                                          
//                                                                                                      
//                

/*                                                                                                     */
export const ROWS_SOFT_LIMIT = 50_000;
/** Rows from which a view says so while Obsidian indexes the vault: a smaller base fills in at a glance. */
export const INDEXING_NOTE_ROWS = 1000;
/** Fields per base: the 201st is refused. */
export const FIELDS_LIMIT = 200;
/** Options per select or multi-select field: the 201st is refused. */
export const OPTIONS_LIMIT = 200;
/** Largest file a "Files" field takes by default, bytes: Sync Plus allows 200 MB per file. */
export const FILE_SIZE_LIMIT = 200 * 1024 * 1024;
/** Sync Standard per-file cap, bytes: the smaller choice of the file size setting. */
export const FILE_SIZE_SYNC_STANDARD = 5 * 1024 * 1024;
/*                                                                                                               */
export const TEXT_LIMIT = 100_000;
/** Letters in a row's title: it is the note's file name, which the systems keep under 255 bytes. */
export const TITLE_LIMIT = 200;
/** Values in one list cell: options, people, relations. */
export const ITEMS_LIMIT = 1000;
/** The largest number kept exactly: past it the digits are lost, so a larger one is refused. */
export const NUMBER_LIMIT = Number.MAX_SAFE_INTEGER;
/** Files one upload or drop takes at most. */
export const FILES_PER_UPLOAD = 50;

export const FILE_SIZE_LIMITS = [FILE_SIZE_SYNC_STANDARD, FILE_SIZE_LIMIT] as const;
/*                                                                                                */
export const FILES_IN_CELL = 3;
/** Files a list row or a board card draws before the "+N" count. */
export const FILES_IN_CARD = 4;

/**
 * The files a cell draws and the ones its "+N" counts: the first `max` are drawn, the count comes after them, so
 * a cell with 6 files and room for 3 shows 3 and "+3" (review 3: it showed 2 and "+4").
 */
export function shownFiles<T>(files: readonly T[], max: number): { shown: T[]; rest: T[] } {
  return { shown: files.slice(0, max), rest: files.slice(max) };
}

/** Whether a base this big gets the warning. */
export const overRowsLimit = (rows: number): boolean => rows > ROWS_SOFT_LIMIT;

/** Whether one more field or option may be added to `count` existing ones. */
export const canAddField = (count: number): boolean => count < FIELDS_LIMIT;
export const canAddOption = (count: number): boolean => count < OPTIONS_LIMIT;

/**
 * Files of an upload split by the limits: the first `FILES_PER_UPLOAD` small enough are taken, the rest are
 * named in `tooBig` (over `maxBytes`) and `overCount` (past the batch limit).
 */
export function splitUpload<T extends { name: string; size: number }>(
  files: readonly T[],
  maxBytes: number = FILE_SIZE_LIMIT,
): { take: T[]; tooBig: T[]; overCount: T[] } {
  const take: T[] = [];
  const tooBig: T[] = [];
  const overCount: T[] = [];
  for (const file of files) {
    if (file.size > maxBytes) tooBig.push(file);
    else if (take.length >= FILES_PER_UPLOAD) overCount.push(file);
    else take.push(file);
  }
  return { take, tooBig, overCount };
}

/** Names for a refusal notice: every one up to `max`, then how many more (`a.png, b.png … +12`). */
export function nameList(names: readonly string[], max = 20): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} … +${names.length - max}`;
}

/* 
                                                                                                                   
                                                                                                                     
                                  
 */
export function withinLimits(
  type: string,
  value: unknown,
): { value: unknown; cut: boolean; refused?: boolean } {
  if (typeof value === 'string') {
    const max = type === 'title' ? TITLE_LIMIT : TEXT_LIMIT;
    if (value.length <= max) return { value, cut: false };
    // Not through the middle of a letter made of two halves (an emoji, a rare character).
    let end = max;
    const code = value.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end--;
    return { value: value.slice(0, end), cut: true };
  }
  if (typeof value === 'number')
    return Number.isFinite(value) && Math.abs(value) <= NUMBER_LIMIT
      ? { value, cut: false }
      : { value, cut: false, refused: true };
  if (Array.isArray(value) && value.length > ITEMS_LIMIT)
    return { value: value.slice(0, ITEMS_LIMIT), cut: true };
  return { value, cut: false };
}
