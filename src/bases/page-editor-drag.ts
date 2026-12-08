import { trackDrag } from '../platform/bases/ui/drag.ts';
import { edgeScroll } from '../platform/bases/ui/touch-drag.ts';

/** One gesture can reach every property section, including an empty one. Only the grip starts it. */
export function connectPropertyGroups(
  panel: HTMLElement,
  content: HTMLElement,
  drop: (prop: string, target: string | null, before: string | null) => void,
): void {
  content.addEventListener('pointerdown', (event) => {
    const handle = (event.target as HTMLElement).closest('.buba-base-drag-handle');
    const source = handle?.closest<HTMLElement>('[data-group-prop]');
    if (!source || !content.contains(source)) return;
    const prop = source.dataset.groupProp!;
    const win = panel.win;
    let frame = 0;
    let point = event;
    let marked: HTMLElement | null = null;
    const clear = () => {
      marked?.removeClass('is-drop-before', 'is-drop-end');
      marked = null;
    };
    const locate = (e: PointerEvent) => {
      const hit = panel.ownerDocument.elementFromPoint(e.clientX, e.clientY);
      const section = hit?.closest<HTMLElement>('[data-property-section]');
      if (!section || !content.contains(section)) return null;
      const rows = [...section.querySelectorAll<HTMLElement>('[data-group-prop]')];
      const next = rows.find((row) => {
        if (row === source) return false;
        const box = row.getBoundingClientRect();
        return e.clientY < box.top + box.height / 2;
      });
      return { section, next };
    };
    const paint = () => {
      clear();
      const target = locate(point);
      if (!target) return;
      marked = target.next ?? target.section;
      marked.addClass(target.next ? 'is-drop-before' : 'is-drop-end');
    };
    const scroll = () => {
      if (!content.isConnected) return;
      const box = panel.getBoundingClientRect();
      if (
        point.clientX >= box.left &&
        point.clientX <= box.right &&
        point.clientY >= box.top &&
        point.clientY <= box.bottom
      ) {
        const delta = edgeScroll(point.clientX, point.clientY, box).y;
        if (delta) {
          panel.scrollTop += delta;
          paint();
        }
      }
      frame = win.requestAnimationFrame(scroll);
    };
    trackDrag(event, {
      start: () => {
        source.addClass('is-group-source');
        frame = win.requestAnimationFrame(scroll);
      },
      move: (e) => {
        point = e;
        paint();
      },
      end: (e) => {
        win.cancelAnimationFrame(frame);
        clear();
        source.removeClass('is-group-source');
        if (!e || !content.isConnected) return;
        const target = locate(e);
        if (target)
          drop(prop, target.section.dataset.propertySection || null, target.next?.dataset.groupProp ?? null);
      },
    });
  });
}
