//                                                                                                                 
//                                                                                                                   
//                                                                                                               
//                                                                                                                 
//                                                                                                
import { textHash } from '../ids.ts';

/** The ways of `row-text`: the whole text, a piece at the start, a piece replaced. */
export const TEXT_HOWS = ['whole', 'start', 'replace'] as const;
export type TextHow = (typeof TEXT_HOWS)[number];

/*                                                                                                                */
export const TEXT_MAX = 200 * 1024;

/**
 * One change of a page's text. `was` — the fingerprint of the text it was planned on (`textHash`): for `whole`, the
 * text the agent read, which must still be there; `piece` — what `replace` looks for.
 */
export interface TextEdit {
  how: TextHow;
  text: string;
  piece?: string;
  was: string;
}

/** Why a change of the text is not made: the text changed since it was read, the piece is not there once. */
export type TextMiss = 'text-changed' | 'text-anchor';

/** How many times `piece` is in `body`, counting up to `stop`: two is enough to say «not once». */
export function countPiece(body: string, piece: string, stop = 2): number {
  if (!piece) return 0;
  let n = 0;
  for (let at = body.indexOf(piece); at >= 0 && n < stop; at = body.indexOf(piece, at + 1)) n++;
  return n;
}

/** A text ends with one line break, as a note does; empty stays empty. */
const asNote = (text: string): string => (text === '' || text.endsWith('\n') ? text : `${text}\n`);

/* 
                                                                                                                   
                                                                                                               
                                                                                                                   
 */
export function editText(body: string, edit: TextEdit): { body: string } | { miss: TextMiss } {
  // The line breaks between the properties and the text stay as they were.
  const lead = /^\n*/.exec(body)?.[0] ?? '';
  switch (edit.how) {
    case 'whole':
      return textHash(body) === edit.was
        ? { body: lead + asNote(edit.text.replace(/^\n+/, '')) }
        : { miss: 'text-changed' };
    case 'start': {
      const rest = body.slice(lead.length);
      const piece = edit.text.replace(/\s+$/, '');
      //                                                                                                
      if (piece && (rest === `${piece}\n` || rest.startsWith(`${piece}\n\n`))) return { body };
      return { body: rest ? `${lead}${piece}\n\n${rest}` : `${lead}${piece}\n` };
    }
    case 'replace': {
      const piece = edit.piece ?? '';
      if (countPiece(body, piece) !== 1) return { miss: 'text-anchor' };
      const at = body.indexOf(piece);
      return { body: body.slice(0, at) + edit.text + body.slice(at + piece.length) };
    }
  }
}
