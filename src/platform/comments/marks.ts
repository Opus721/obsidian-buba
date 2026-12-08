//                                                                                                              
//                                                                                                               
//                                                                                                                      
//                                                                                                               
//                                                                                                                
//                                                                                                                  
//                                                       
import { StateEffect, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { editorInfoField, setIcon } from 'obsidian';
import { openQuotes, type ThreadStorage } from './threads.ts';
import { quoteInNote } from '../../core/comments/comments.ts';

/** The event a click on a lit piece sends up from the editor. */
export const COMMENT_OPEN_EVENT = 'buba-comment-open';

export interface CommentOpenDetail {
  thread: string;
  /*                                                                                                           */
  threads?: string[];
  /*                                                                            */
  at?: HTMLElement;
}

const refresh = StateEffect.define<null>();

/** The bubble in the margin of a line with commented pieces: its threads and all their messages. */
class MarginBadge extends WidgetType {
  readonly threads: readonly string[];
  readonly count: number;
  constructor(threads: readonly string[], count: number) {
    super();
    this.threads = threads;
    this.count = count;
  }
  override eq(other: MarginBadge): boolean {
    return other.threads.join(' ') === this.threads.join(' ') && other.count === this.count;
  }
  toDOM(): HTMLElement {
    const el = createSpan({
      cls: 'buba-comment-margin',
      attr: {
        'data-thread': this.threads[0] ?? '',
        'data-threads': this.threads.join(' '),
        contenteditable: 'false',
      },
    });
    setIcon(el.createSpan({ cls: 'buba-comment-margin-icon' }), 'message-square');
    el.createSpan({ text: String(this.count) });
    return el;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

function pathOf(view: EditorView): string | null {
  return view.state.field(editorInfoField, false)?.file?.path ?? null;
}

function build(view: EditorView, storage: ThreadStorage | undefined): DecorationSet {
  const path = pathOf(view);
  if (!storage || !path) return Decoration.none;
  const quotes = openQuotes(storage.get(path).comments);
  if (!quotes.length) return Decoration.none;
  const text = view.state.doc.toString();
  const marks: Range<Decoration>[] = [];
  const lines = new Map<number, { threads: string[]; count: number }>();
  for (const q of quotes) {
    // openQuotes already screened historical provenance; do not regroup the whole journal for every mark.
    const anchor = quoteInNote(q.quote, text);
    if (!anchor) continue;
    const at = anchor.from;
    const line = view.state.doc.lineAt(at).from;
    const seen = lines.get(line);
    if (seen) {
      seen.count += q.count;
      seen.threads.push(q.thread);
    } else lines.set(line, { threads: [q.thread], count: q.count });
    marks.push(
      Decoration.mark({
        class: 'buba-comment-mark',
        attributes: { 'data-thread': q.thread, 'data-count': String(q.count) },
      }).range(at, at + q.quote.length),
    );
  }
  for (const [line, badge] of lines) {
    marks.push(Decoration.line({ class: 'buba-comment-line' }).range(line));
    marks.push(
      Decoration.widget({ widget: new MarginBadge(badge.threads, badge.count), side: -1 }).range(line),
    );
  }
  return Decoration.set(marks, true);
}

/** The editor extension; `storage` is read each time, so journals opened later are picked up. */
export function commentMarks(storage: () => ThreadStorage | undefined): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      #off: (() => void) | undefined;
      constructor(view: EditorView) {
        this.decorations = build(view, storage());
        this.#off = storage()?.onChange((paths) => {
          const path = pathOf(view);
          if (!path || !paths.includes(path)) return;
          // Never inside another update of the same editor.
          window.setTimeout(() => {
            try {
              view.dispatch({ effects: refresh.of(null) });
            } catch {
              // The editor was closed meanwhile.
            }
          }, 0);
        });
      }
      update(u: ViewUpdate): void {
        if (u.docChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh))))
          this.decorations = build(u.view, storage());
      }
      destroy(): void {
        this.#off?.();
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        click(evt, view) {
          const mark = (evt.target as HTMLElement | null)?.closest?.<HTMLElement>(
            '.buba-comment-mark, .buba-comment-margin',
          );
          const thread = mark?.dataset.thread;
          if (!thread) return false;
          const threads = mark.dataset.threads?.split(' ').filter(Boolean);
          view.dom.dispatchEvent(
            new CustomEvent<CommentOpenDetail>(COMMENT_OPEN_EVENT, {
              bubbles: true,
              detail: { thread, at: mark, ...(threads && threads.length > 1 ? { threads } : {}) },
            }),
          );
          return false;
        },
      },
    },
  );
}
