// Only Buba NoteBody installs this extension. Obsidian's own syntax tree identifies real task lines;
// completion styling starts after the task marker and its separator, including formatted/wrapped text.
import { syntaxTree } from '@codemirror/language';
import type { Range } from '@codemirror/state';
import {
  Decoration,
  type EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

export function completedTaskText(line: string, offset = 0): { from: number; to: number } | null {
  const prefix = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[xX]\][ \t]+)(?=\S)/.exec(line);
  return prefix ? { from: offset + prefix[0].length, to: offset + line.trimEnd().length } : null;
}

function build(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = [];
  syntaxTree(view.state).iterate({
    enter(node) {
      if (!node.name.split('_').includes('HyperMD-task-line')) return;
      const line = view.state.doc.lineAt(node.from);
      const text = completedTaskText(line.text, line.from);
      if (!text) return;
      marks.push(Decoration.line({ class: 'buba-task-completed-line' }).range(line.from));
      marks.push(Decoration.mark({ class: 'buba-task-completed-text' }).range(text.from, text.to));
    },
  });
  return Decoration.set(marks, true);
}

export const taskText = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
