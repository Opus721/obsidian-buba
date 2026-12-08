// A base's log read as one: the lines of every part of every device, in one order that does not depend on which part
//                                                                                                                      
// then the line's text: two devices that read the same parts in any order see the same history. No `obsidian` import.
import { logLineText, type LogLine } from './line.ts';

/** A line with its text: the text orders equal times and finds a line written twice. */
export interface OrderedLine {
  line: LogLine;
  text: string;
}

export function compareLines(a: OrderedLine, b: OrderedLine): number {
  if (a.line.at !== b.line.at) return a.line.at < b.line.at ? -1 : 1;
  if (a.line.dev !== b.line.dev) return a.line.dev < b.line.dev ? -1 : 1;
  return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
}

/**
 * The lines of a base, each once, in the log's order. A line that arrived twice (a part copied by Sync's conflict
 * handling, a part read before and after it grew) is one line: the same device never writes the same text twice,
 * as its clock never gives one time twice.
 */
export function foldLines(parts: Iterable<readonly LogLine[]>): OrderedLine[] {
  const seen = new Map<string, OrderedLine>();
  for (const lines of parts)
    for (const line of lines) {
      const text = logLineText(line);
      if (!seen.has(text)) seen.set(text, { line, text });
    }
  return [...seen.values()].sort(compareLines);
}

/** Lines about one row, in order. */
export function rowLines(lines: readonly OrderedLine[], rowId: string): OrderedLine[] {
  return lines.filter((l) => 'row' in l.line && l.line.row === rowId);
}

/* 
                                                                                                                      
                                                                                                                       
 */
export function opLines(lines: readonly OrderedLine[], oid: string): OrderedLine[] {
  return lines.filter((l) => 'oid' in l.line && l.line.oid === oid);
}

/** The latest time in the lines: the device's clock goes past it before it writes. */
export function latestTime(lines: Iterable<LogLine>): string | null {
  let latest: string | null = null;
  for (const l of lines) if (latest === null || l.at > latest) latest = l.at;
  return latest;
}
