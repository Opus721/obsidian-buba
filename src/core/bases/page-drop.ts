//                                                                                                                 
//                                                                                                                  
//                                                                                                           
//                                                                                        

export type DropPlace = 'before' | 'after' | 'end';

/** Offset where the note's text starts: after the closing `---` of its properties block, or 0. */
export function bodyStart(doc: string): number {
  if (!/^---\r?\n/.test(doc)) return 0;
  const close = /\r?\n---[ \t]*(\r?\n|$)/g;
  close.lastIndex = 3;
  const m = close.exec(doc);
  return m ? m.index + m[0].length : 0;
}

/**
 * The change that puts `text` (one or more embeds, a line each) at a drop: `line` is the line under the pointer
 * (`from`, `to` offsets in `doc`), ignored for `end`.
 */
export function dropChange(
  doc: string,
  line: { from: number; to: number },
  place: DropPlace,
  text: string,
): { from: number; insert: string } {
  const start = bodyStart(doc);
  const atEnd = (): { from: number; insert: string } => {
    const lastEmpty = doc.length === start || doc.endsWith('\n');
    return { from: doc.length, insert: (lastEmpty ? '' : '\n') + text };
  };
  if (place === 'end') return atEnd();
  // A line of the properties block: the drop goes where the text starts.
  if (line.from < start) {
    if (start >= doc.length) return atEnd();
    return { from: start, insert: `${text}\n` };
  }
  if (doc.slice(line.from, line.to).trim() === '') return { from: line.from, insert: text };
  if (place === 'before') return { from: line.from, insert: `${text}\n` };
  return { from: line.to, insert: `\n${text}` };
}
