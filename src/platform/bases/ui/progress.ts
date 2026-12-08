// Progress of a long write of the bases module (a copy of a base of thousands of rows): a notice that stays
// while it runs, "Copying «X»: k of n" and a bar. Short jobs end before a notice is worth showing and get none;
// the text changes at most every `REDRAW_MS`, so thousands of files do not redraw it per file.
import { Notice } from 'obsidian';
import './progress.css';

const REDRAW_MS = 100;
/** Fewer files than this get no notice. */
const SHOWN_FROM = 200;

export interface Progress {
  step(done: number, total: number): void;
  close(): void;
}

export function progressNotice(text: (done: number, total: number) => string): Progress {
  let notice: Notice | null = null;
  let label: HTMLElement | null = null;
  let fill: HTMLElement | null = null;
  let drawn = 0;
  const draw = (done: number, total: number) => {
    label?.setText(text(done, total));
    fill?.setCssProps({ '--buba-progress-done': `${Math.round((done / Math.max(total, 1)) * 100)}%` });
  };
  return {
    step(done, total) {
      if (total < SHOWN_FROM) return;
      if (!notice)
        notice = new Notice(
          createFragment((el) => {
            const box = el.createDiv({ cls: 'buba-progress' });
            label = box.createDiv();
            fill = box.createDiv({ cls: 'buba-progress-bar' }).createDiv({ cls: 'buba-progress-fill' });
          }),
          0,
        );
      const now = performance.now();
      if (done < total && now - drawn < REDRAW_MS) return;
      drawn = now;
      draw(done, total);
    },
    close() {
      notice?.hide();
      notice = null;
    },
  };
}
