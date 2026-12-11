import { foldable, foldEffect, foldedRanges, syntaxTree, unfoldEffect } from '@codemirror/language';
import { EditorState, type StateEffect } from '@codemirror/state';
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import { isParagraphListFold, markdownBlockAt } from '../core/bases/markdown-blocks.ts';

const separatorLine = Decoration.line({ class: 'buba-list-separator' });
const orphanFoldLine = Decoration.line({ class: 'buba-orphan-list-fold' });

export function blockLineDecorations(
  state: EditorState,
  visibleRanges: readonly { from: number; to: number }[],
): DecorationSet {
  const { doc, selection } = state;
  const text = doc.toString();
  const marks = [];
  let previous = 0;
  for (const { from, to } of visibleRanges) {
    const last = doc.lineAt(to).number;
    for (let n = Math.max(previous + 1, doc.lineAt(from).number); n <= last; n++) {
      const line = doc.line(n);
      const block = markdownBlockAt(text, line.from);
      if (block?.separator && !selection.ranges.some(({ head }) => head >= line.from && head <= line.to))
        marks.push(separatorLine.range(line.from));
      if (block?.kind === 'paragraph') {
        const fold = foldable(state, line.from, line.to);
        if (fold && isParagraphListFold(text, line.from, fold.to))
          marks.push(orphanFoldLine.range(line.from));
      }
    }
    previous = last;
  }
  return Decoration.set(marks);
}

export function removeOrphanListFolds(state: EditorState) {
  const ranges = foldedRanges(state);
  const effects: StateEffect<{ from: number; to: number }>[] = [];
  if (ranges.size) {
    const doc = state.doc.toString();
    ranges.between(0, doc.length, (from, to) => {
      if (isParagraphListFold(doc, from, to)) effects.push(unfoldEffect.of({ from, to }));
    });
  }
  return effects;
}

export const markdownBlockPresentation = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      #destroyed = false;

      constructor(view: EditorView) {
        this.decorations = blockLineDecorations(view.state, view.visibleRanges);
        // The note can open with a fold restored by Obsidian before Buba's
        // extension is installed. Dispatch outside the view's update cycle.
        if (foldedRanges(view.state).size)
          queueMicrotask(() => {
            if (this.#destroyed) return;
            const effects = removeOrphanListFolds(view.state);
            if (effects.length) view.dispatch({ effects });
          });
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          syntaxTree(u.startState) !== syntaxTree(u.state)
        )
          this.decorations = blockLineDecorations(u.state, u.view.visibleRanges);
      }
      destroy() {
        this.#destroyed = true;
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
  EditorState.transactionExtender.of((tr) => {
    if (!(tr.docChanged && foldedRanges(tr.startState).size) && !tr.effects.some((e) => e.is(foldEffect)))
      return null;
    const effects = removeOrphanListFolds(tr.state);
    return effects.length ? { effects } : null;
  }),
];
