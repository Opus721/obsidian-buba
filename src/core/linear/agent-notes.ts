import { markdownLineContext } from '../markdown/line-context.ts';

/*                                                                                            */
export type AgentNotesMarker = '+++' | '>>>';

/** Exact replacement ranges let the importer compare/restore against its unchanged source. */
export interface AgentNotesBlock {
  marker: AgentNotesMarker;
  sourceStart: number;
  sourceEnd: number;
  targetStart: number;
  targetEnd: number;
}

export interface AgentNotesError {
  code:
    'unclosed-agent-notes' | 'nested-agent-notes' | 'mismatched-agent-notes-marker' | 'ambiguous-agent-notes';
  /** One-based source line, suitable for the import report. */
  line: number;
}

export type AgentNotesResult =
  | { ok: true; text: string; blocks: AgentNotesBlock[] }
  | { ok: false; text: string; blocks: []; errors: AgentNotesError[] };

interface Line {
  text: string;
  ending: string;
  start: number;
  end: number;
}

function linesOf(source: string): Line[] {
  const lines: Line[] = [];
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    if (!match[0]) break;
    lines.push({
      text: match[1]!,
      ending: match[2]!,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return lines;
}

function opening(text: string): AgentNotesMarker | undefined {
  return /^ {0,3}(\+\+\+|>>>)[ \t]+Agent notes[ \t]*$/.exec(text)?.[1] as AgentNotesMarker | undefined;
}

function closing(text: string): AgentNotesMarker | undefined {
  return /^ {0,3}(\+\+\+|>>>)[ \t]*$/.exec(text)?.[1] as AgentNotesMarker | undefined;
}

/**
 * The CommonMark tokenizer owns code/HTML/list boundaries. A shadow replaces standalone Linear
 * delimiters outside literals with thematic breaks: unlike `>>>`, they cannot create a quote or
 * lazily continue a preceding quote. Only source line maps are used; original text is never normalized.
 * Every error returns the entire source, even if earlier blocks were valid.
 */
export function convertAgentNotes(source: string): AgentNotesResult {
  const lines = linesOf(source);
  const original = markdownLineContext(source);
  const contexts = markdownLineContext(
    lines
      .map((line, index) => {
        if (original[index]!.literal) return line.text + line.ending;
        return line.text.replace(/^( {0,3})(\+\+\+|>>>)(?:[ \t].*)?$/, '$1***') + line.ending;
      })
      .join(''),
  );
  const lastChevronClose = lines.reduce(
    (last, line, index) => (!original[index]!.literal && closing(line.text) === '>>>' ? index : last),
    -1,
  );
  const blocks: AgentNotesBlock[] = [];
  const pieces: string[] = [];
  const otherCollapses: AgentNotesMarker[] = [];
  let cursor = 0;
  let size = 0;
  let active: { index: number; marker: AgentNotesMarker } | undefined;
  const fail = (code: AgentNotesError['code'], line: number): AgentNotesResult => ({
    ok: false,
    text: source,
    blocks: [],
    errors: [{ code, line }],
  });

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (original[index]!.literal || contexts[index]!.literal) continue;
    const start = opening(line.text);
    const end = closing(line.text);
    if (
      (!start && /^ {0,3}(?:\+{3,}|>{3,})[ \t]*Agent notes\b/.test(line.text)) ||
      (active && !end && /^ {0,3}(?:\+{3,}|>{3,})[ \t]*$/.test(line.text))
    )
      return fail('ambiguous-agent-notes', index + 1);

    if (start) {
      if (active) return fail('nested-agent-notes', index + 1);
      if (otherCollapses.length || contexts[index]!.containers.length)
        return fail('ambiguous-agent-notes', index + 1);
      active = { index, marker: start };
    } else if (end && active) {
      if (end !== active.marker) return fail('mismatched-agent-notes-marker', index + 1);
      if (contexts[index]!.containers.length) return fail('ambiguous-agent-notes', index + 1);
      const first = lines[active.index]!;
      const untouched = source.slice(cursor, first.start);
      const separator = active.index > 0 && lines[active.index - 1]!.text.trim() ? first.ending : '';
      const replacement =
        separator +
        '> [!note]- Agent notes' +
        first.ending +
        lines
          .slice(active.index + 1, index)
          .map((body) => '> ' + body.text + body.ending)
          .join('') +
        line.ending;
      pieces.push(untouched, replacement);
      size += untouched.length;
      blocks.push({
        marker: active.marker,
        sourceStart: first.start,
        sourceEnd: line.end,
        targetStart: size,
        targetEnd: size + replacement.length,
      });
      size += replacement.length;
      cursor = line.end;
      active = undefined;
    } else if (end) {
      if (otherCollapses.at(-1) === end) otherCollapses.pop();
    } else {
      const other = /^ {0,3}(\+\+\+|>>>)[ \t]+\S/.exec(line.text)?.[1] as AgentNotesMarker | undefined;
      if (!other) continue;
      if (active) return fail('ambiguous-agent-notes', index + 1);
      // A triple Markdown quote without a possible matching collapse delimiter stays an ordinary quote.
      if (other === '+++' || index < lastChevronClose) {
        otherCollapses.push(other);
      }
    }
  }
  if (active) return fail('unclosed-agent-notes', active.index + 1);
  pieces.push(source.slice(cursor));
  return { ok: true, text: pieces.join(''), blocks };
}
