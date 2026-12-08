//                                                                                                                  
//                                                                                                                       
//                                                                                                                   
//                                                                                                                   
//                                                                                                                
//                                                                                                                   
//                                                                          
import { Platform } from 'obsidian';
import { foldDuration, foldSpan, type Placed } from '../../../core/bases/fold-plan.ts';
import { isA } from '../../dom.ts';

/** The tree's easing (platform/ui/fold-motion.ts): a fast start and a long soft stop. */
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** How long the list may take to draw the group opened or closed before the motion gives up. */
const WAIT_MS = 600;
/** How long the rows of a closed group stay hidden waiting for the list to take them away. */
const KEPT_HIDDEN_MS = 3000;

function moving(el: HTMLElement): boolean {
  if (Platform.isMobile || typeof el.animate !== 'function') return false;
  return !el.win.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const yOf = (el: HTMLElement): number => parseFloat(el.style.getPropertyValue('--buba-base-y')) || 0;
/* 
                                                                                                                    
                                                                                                                   
                                                                                                                
                                                                                                                    
                                                                                                                     
 */
const slide = (from: number, to: number) => [{ top: `${from}px` }, { top: `${to}px` }];

/* 
                                                                                                                    
                                                                                                                    
                                                                                                                    
                                                                                                                   
                                                                                                           
                                                                                                
 */
function cutFrames(offset: number, height: number, shift: number, open: boolean): Keyframe[] {
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  // Progress where the edge reaches the row's bottom and its top.
  const atBottom = clamp(open ? (offset + height) / shift : 1 - (offset + height) / shift);
  const atTop = clamp(open ? offset / shift : 1 - offset / shift);
  const cut = (px: number) => `inset(0 -100vmax ${Math.round(px * 100) / 100}px -100vmax)`;
  const fade = (p: number) => (open ? p : 1 - p);
  const frame = (at: number, px: number): Keyframe => ({ offset: at, clipPath: cut(px), opacity: fade(at) });
  return open
    ? [frame(0, height), frame(atTop, height), frame(atBottom, 0), frame(1, 0)]
    : [frame(0, 0), frame(atBottom, 0), frame(atTop, height), frame(1, height)];
}

/**
 * The drawn items of the list that holds `head`, with their places. `ends` — a block that is not a group (a row's
 * sub-items): the items that end it count as heads of its level, the head itself as one too.
 */
function drawn(
  head: HTMLElement,
  ends?: (el: HTMLElement) => boolean,
): { els: HTMLElement[]; placed: Placed[] } | null {
  const content = head.parentElement;
  if (!content) return null;
  const els = [...content.children].filter(
    (el): el is HTMLElement => isA(el, HTMLElement) && el.hasClass('buba-base-vitem'),
  );
  const placed = els.map((el) => ({
    y: yOf(el),
    h: el.offsetHeight,
    head: ends
      ? el === head || ends(el)
        ? ('top' as const)
        : undefined
      : el.hasClass('buba-base-group-head')
        ? el.hasClass('is-sub')
          ? ('sub' as const)
          : ('top' as const)
        : undefined,
  }));
  return { els, placed };
}

/** Moves the scroll of `box` from `from` to `to` along the fold's easing (close to 1 − (1 − t)³), over `duration`. */
function scrollAlong(
  box: HTMLElement,
  from: number,
  to: number,
  duration: number,
  current = () => true,
): void {
  const win = box.win;
  const start = performance.now();
  const step = (): void => {
    if (!current()) return;
    const t = Math.min(1, (performance.now() - start) / duration);
    box.scrollTop = from + (to - from) * (1 - (1 - t) ** 3);
    if (t < 1) win.requestAnimationFrame(step);
  };
  win.requestAnimationFrame(step);
}

export interface FoldMotion {
  readonly running: boolean;
  cancel(): void;
}

/**
 * Folds the group whose head is `head` (an item of the list): `open` — the group is closed and opens. `done`
 * changes the group for real; without motion it runs at once. The returned handle cancels every pending effect
 * and delayed callback when a newer disclosure decision or a redraw supersedes this transition.
 */
export function foldGroupRows(
  head: HTMLElement,
  open: boolean,
  done: () => void,
  opts: {
    /** Draws incoming items for a close; false commits immediately when the block exceeds the viewport. */
    prepareClose?: () => boolean;
    /** The box that scrolls the list: at its end, it follows the closing block instead of jumping at the end. */
    scroller?: HTMLElement | null;
    /*                                                                                           */
    ends?: (el: HTMLElement) => boolean;
  } = {},
): FoldMotion {
  let current = true,
    running = false;
  const clock = head.win;
  const timers = new Set<number>();
  const animations = new Set<Animation>();
  const observers = new Set<MutationObserver>();
  const motion: FoldMotion = {
    get running() {
      return running;
    },
    cancel() {
      current = false;
      running = false;
      for (const timer of timers) clock.clearTimeout?.(timer);
      timers.clear();
      for (const observer of observers) observer.disconnect();
      observers.clear();
      for (const animation of animations) animation.cancel();
      animations.clear();
    },
  };
  const after = (work: () => void, ms: number): void => {
    if (!current) return;
    const timer = clock.setTimeout(() => {
      timers.delete(timer);
      if (current) work();
    }, ms);
    timers.add(timer);
  };
  const commit = () => {
    if (current) done();
  };
  if (!moving(head) || (!open && opts.prepareClose?.() === false)) {
    commit();
    return motion;
  }
  const now = drawn(head, opts.ends);
  if (!now) {
    commit();
    return motion;
  }
  const index = now.els.indexOf(head);
  if (index < 0) {
    commit();
    return motion;
  }
  running = true;
  const top = yOf(head) + head.offsetHeight;
  if (open) {
    // What stands under the closed group now, by its key: after the list draws the group open (the items may be
    // drawn anew), it slides down from where it stood.
    const content = head.parentElement!;
    const before = new Map<string, number>();
    now.els.forEach((el, i) => {
      const key = el.dataset.vkey;
      if (i !== index && key && now.placed[i]!.y >= top) before.set(key, now.placed[i]!.y);
    });
    commit();
    const items = () =>
      [...content.children].filter(
        (el): el is HTMLElement => isA(el, HTMLElement) && el.hasClass('buba-base-vitem'),
      );
    const moved = (el: HTMLElement) => {
      const was = el.dataset.vkey === undefined ? undefined : before.get(el.dataset.vkey);
      return was !== undefined && yOf(el) !== was;
    };
    const check = () => {
      if (!current) return;
      const all = items();
      if (!all.some(moved)) return;
      watch?.disconnect();
      if (watch) observers.delete(watch);
      const shift = Math.max(...all.filter(moved).map((el) => yOf(el) - before.get(el.dataset.vkey!)!));
      if (shift <= 0) {
        running = false;
        return;
      }
      const duration = foldDuration(shift, true);
      for (const el of all) {
        const was = el.dataset.vkey === undefined ? undefined : before.get(el.dataset.vkey);
        if (was !== undefined) {
          if (was !== yOf(el))
            animations.add(el.animate(slide(was - yOf(el), 0), { duration, easing: EASE }));
          continue;
        }
        const offset = yOf(el) - top;
        if (offset < 0 || offset >= shift) continue;
        animations.add(
          el.animate(cutFrames(offset, el.offsetHeight, shift, true), { duration, easing: EASE }),
        );
      }
      after(() => {
        running = false;
      }, duration);
    };
    // Before the frame is painted: a mutation is seen as a microtask after the list places the items, so the slide
    // starts where they stood and no frame shows them at their end first.
    const watch = typeof MutationObserver === 'function' ? new MutationObserver(check) : null;
    if (watch) {
      observers.add(watch);
      watch.observe(content, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style'],
      });
    }
    after(() => {
      watch?.disconnect();
      if (watch) observers.delete(watch);
      running = false;
    }, WAIT_MS);
    // A row layout can apply its already-persisted model synchronously, before the observer is installed.
    check();
    return motion;
  }
  const span = foldSpan(now.placed, index);
  if (!span.body.length) {
    running = false;
    commit();
    return motion;
  }
  const shift = span.shift ?? Math.max(...span.body.map((i) => now.placed[i]!.y + now.placed[i]!.h)) - top;
  const duration = foldDuration(shift, false);
  const anims: Animation[] = [];
  const fades: Animation[] = [];
  for (const i of span.body) {
    const p = now.placed[i]!;
    const fade = now.els[i]!.animate(cutFrames(p.y - top, p.h, shift, false), {
      duration,
      easing: EASE,
      fill: 'forwards',
    });
    fades.push(fade);
    animations.add(fade);
  }
  const moved = span.below.map((i) => now.els[i]!);
  const before = moved.map(yOf);
  // A list scrolled to its end: the box loses `shift` of height when the group closes, and the browser moved the
  //                                                                                                 
  const box = opts.scroller;
  if (box) {
    const over = box.scrollTop - Math.max(0, box.scrollHeight - shift - box.clientHeight);
    if (over > 0) scrollAlong(box, box.scrollTop, box.scrollTop - over, duration, () => current);
  }
  moved.forEach((el, i) => {
    const animation = el.animate(slide(0, -shift), { duration, easing: EASE, fill: 'forwards' });
    anims.push(animation);
    animations.add(animation);
  });
  after(() => {
    // The slid items keep their end place until the list has placed them there itself, and drop the slide at that
    // moment: a mutation is seen as a microtask after the list places an item, before the frame is painted — no
    // frame back, and none shifted twice (the slide's `top` and the new place together).
    const content = head.parentElement;
    const watch =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() =>
            moved.forEach((el, i) => {
              if (yOf(el) !== before[i]) anims[i]!.cancel();
            }),
          )
        : null;
    if (content && moved.length)
      watch?.observe(content, { subtree: true, attributes: true, attributeFilter: ['style'] });
    if (watch) observers.add(watch);
    commit();
    running = false;
    const release = () => {
      watch?.disconnect();
      if (watch) observers.delete(watch);
      anims.forEach((a) => a.cancel());
    };
    after(release, WAIT_MS);
    // The group's rows stay hidden until the list takes them away: shown again after the wait, they hung there
    //                                                                                                              
    after(() => {
      for (const a of fades) if ((a.effect as KeyframeEffect | null)?.target?.isConnected) a.cancel();
    }, KEPT_HIDDEN_MS);
  }, duration);
  return motion;
}
