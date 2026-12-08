import type { Workspace, WorkspaceLeaf } from 'obsidian';
import { MOVE_SLOP_PX, pressTimeStamp } from '../../core/gestures/long-press.ts';
import { t } from '../../core/i18n/dict/tree-gesture.ts';
import { scrollField, type DrawerDecision } from './drawer-scroll.ts';

/** The palette can be opened after dismissing a mobile drawer. Its selected leaf stays mounted
 * with zero height, while inactive tabs are detached and the active editor still has focus. */
export function gestureLeaf(workspace: Workspace, treeType: string): WorkspaceLeaf | null {
  const { leftSplit, rightSplit } = workspace;
  const mounted = [
    ...workspace.getLeavesOfType('file-explorer'),
    ...workspace.getLeavesOfType(treeType),
  ].filter((leaf) => leaf.view.containerEl.closest('.workspace-drawer'));
  const left = mounted.find((leaf) => leaf.getRoot() === leftSplit);
  const right = mounted.find((leaf) => leaf.getRoot() === rightSplit);
  if (left && !leftSplit.collapsed) return left;
  if (right && !rightSplit.collapsed) return right;
  return left ?? right ?? null;
}

function direction(dx: number, dy: number): string {
  if (!dx && !dy) return t('still');
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? '←' : '→';
  return dy < 0 ? '↑' : '↓';
}

function surface(target: Element): string {
  const row = target.closest('.tree-item-self, .buba-tree-section-header');
  if (target.closest('button, [role="button"], .clickable-icon, .collapse-icon'))
    return t(row ? 'action' : 'widget');
  if (target.closest('input, select, textarea, a, [contenteditable="true"]')) return t('widget');
  if (row) return t(row.matches('.tree-item-self') ? 'row' : 'header');
  return t('background');
}

/** Exists only while armed. The report consists of fixed categories and relative motion.
 * All observers are passive, including document capture so a swallowed or detached touch can be diagnosed. */
export function recordTreeGesture(
  root: HTMLElement,
  build: string,
  done: (report: string) => void,
  files = false,
): {
  stop: () => void;
  decision: (decision: DrawerDecision) => void;
  folderSelected: (selected: Element) => void;
} {
  const doc = root.ownerDocument;
  const win = root.win;
  const capture = { capture: true, passive: true };
  const reasons = new Set<DrawerDecision>();
  const samples: string[] = [];
  let field: Element | null = null;
  let contact: number | null = null;
  let released = false;
  let targetLabel = '';
  let layout = '';
  let max = '';
  let room = '—';
  let downAt = 0;
  let firstMoveAt: number | null = null;
  let releaseAt: number | null = null;
  let minTop = 0;
  let maxTop = 0;
  let row: Element | null = null;
  const rowClicks: MouseEvent[] = [];
  // Capture runs before row and drawer handlers. Read the outcome on the next event or at
  // report time, keeping only the most recent move, even during a long drag.
  let press: TouchEvent | null = null;
  let lastMove: TouchEvent | null = null;
  let lift: TouchEvent | null = null;
  let preventedMoves = 0;
  const prevented = (event: TouchEvent | null): string =>
    event ? t(event.defaultPrevented ? 'yes' : 'no') : '—';
  const fieldStates: string[] = [];
  const sampleField = (): void => {
    if (!field) return;
    let state: string;
    if (!field.isConnected) state = t('disconnected');
    else if (!field.clientHeight || field.scrollHeight <= field.clientHeight + 1) state = t('noRange');
    else if (!/^(auto|scroll)$/.test(win.getComputedStyle(field).overflowY)) state = t('overflowOff');
    else state = t('scrollable');
    if (state !== fieldStates.at(-1)) fieldStates.push(state);
  };
  let selections = 0;
  const observeTop = (): void => {
    if (!field || released) return;
    minTop = Math.min(minTop, field.scrollTop);
    maxTop = Math.max(maxTop, field.scrollTop);
  };
  const scroll = (event: Event): void => {
    if (event.target === field) observeTop();
  };
  const click = (event: MouseEvent): void => {
    if (event.button === 0 && event.detail > 0 && row?.contains(event.target as Node)) rowClicks.push(event);
  };
  let x = 0;
  let y = 0;
  let dx = 0;
  let dy = 0;
  let initialX = 0;
  let initialY = 0;
  let first = t('still');
  let last = first;
  let moved = false;
  let beyondSlop = '';
  let moves = 0;
  let menu = false;
  let veto = false;
  let stopped = false;
  let timer = 0;
  let interim = 0;
  const offsets = (read: (el: Element) => number): string =>
    [root, field].map((el) => (el && el.clientHeight > 0 ? Math.round(read(el)) : '—')).join('/');
  const sample = (label: string): void => {
    sampleField();
    samples.push(label + ' ' + offsets((el) => el.scrollTop));
    if (doc.querySelector('.menu, .menu-container') || root.querySelector('.has-active-menu')) menu = true;
  };
  const point = (touch: Touch): void => {
    const nextX = touch.clientX - x;
    const nextY = touch.clientY - y;
    if (nextX !== dx || nextY !== dy) {
      last = direction(nextX - dx, nextY - dy);
      if (!moved) {
        first = last;
        initialX = nextX;
        initialY = nextY;
      }
      moved = true;
    }
    if (!beyondSlop && Math.hypot(nextX, nextY) > MOVE_SLOP_PX)
      beyondSlop = direction(nextX, nextY) + ' (' + Math.round(nextX) + '/' + Math.round(nextY) + ')';
    dx = nextX;
    dy = nextY;
  };
  const stop = (): void => {
    stopped = true;
    win.clearTimeout(timer);
    win.clearTimeout(interim);
    doc.removeEventListener('touchstart', start, true);
    doc.removeEventListener('touchmove', move, true);
    doc.removeEventListener('touchend', end, true);
    doc.removeEventListener('touchcancel', end, true);
    doc.removeEventListener('click', click, true);
    root.removeEventListener('scroll', scroll, true);
    root.removeEventListener('buba-row-menu-cancel', cancelMenu, true);
  };
  const finish = (): void => {
    if (stopped) return;
    stop();
    done(
      contact === null
        ? [t('build', { build }), t('expired')].join('\n')
        : [
            t('build', { build }),
            t('surface', { target: targetLabel, mode: layout }),
            t('motion', {
              first,
              last,
              significant: beyondSlop || '—',
              initialX: Math.round(initialX),
              initialY: Math.round(initialY),
              dx: Math.round(dx),
              dy: Math.round(dy),
              count: moves,
            }),
            t('contact', {
              room,
              first: firstMoveAt ?? '—',
              release: releaseAt ?? '—',
              range: field ? Math.round(minTop) + '…' + Math.round(maxTop) : '—',
            }),
            t('touchDefaults', {
              start: prevented(press),
              moves: preventedMoves + (lastMove?.defaultPrevented ? 1 : 0),
              total: moves,
              end: prevented(lift),
            }),
            t('fieldSamples', { states: fieldStates.join(' → ') || '—' }),
            t('clicks', {
              count: rowClicks.length,
              prevented: rowClicks.filter((event) => event.defaultPrevented).length,
              selections: files ? '—' : selections,
            }),
            files
              ? null
              : t('decisions', {
                  reasons: reasons.size ? [...reasons].map((reason) => t(reason)).join(' → ') : t('missing'),
                }),
            t('timeline', { max, samples: samples.join(' · ') }),
            t('menu', { visible: t(menu ? 'yes' : 'no'), veto: t(veto ? 'yes' : 'no') }),
          ]
            .filter((line) => line !== null)
            .join('\n'),
    );
  };
  const start = (event: TouchEvent): void => {
    if (contact !== null) {
      sample(t('next'));
      finish();
      return;
    }
    const target = event.target as Element | null;
    if (!target?.closest || !root.contains(target)) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    press = event;
    contact = touch.identifier;
    downAt = pressTimeStamp(event.timeStamp, performance.timeOrigin);
    row = target.closest('.tree-item-self, .buba-tree-section-header');
    x = touch.clientX;
    y = touch.clientY;
    targetLabel = surface(target);
    const folders = root.classList.contains('mod-tab-folders');
    layout = files
      ? t('files')
      : t(folders ? (root.classList.contains('mod-one-column') ? 'one' : 'split') : 'standard');
    field = scrollField(target, root);
    if (field) {
      minTop = maxTop = field.scrollTop;
      const limit = Math.max(0, field.scrollHeight - field.clientHeight);
      const top = Math.max(0, Math.min(limit, field.scrollTop));
      room = Math.round(top) + '/' + Math.round(limit - top);
    }
    max = offsets((el) => Math.max(0, el.scrollHeight - el.clientHeight));
    sample(t('start'));
    win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      sample(t('timeout'));
      finish();
    }, 10000);
  };
  const move = (event: TouchEvent): void => {
    if (contact === null || released) return;
    const touch = Array.from(event.changedTouches).find((touch) => touch.identifier === contact);
    if (!touch) return;
    if (lastMove?.defaultPrevented) preventedMoves++;
    lastMove = event;
    point(touch);
    observeTop();
    if (++moves === 1) {
      firstMoveAt = Math.round(pressTimeStamp(event.timeStamp, performance.timeOrigin) - downAt);
      sample(t('move'));
    } else if (moves === 2) {
      // The first move's handlers may have locked the drawer after document capture.
      // Sample once more before release, without forcing style reads on every move.
      sampleField();
    }
  };
  const end = (event: TouchEvent): void => {
    if (contact === null || released) return;
    const touch = Array.from(event.changedTouches).find((touch) => touch.identifier === contact);
    if (!touch) return;
    if (event.type === 'touchend') lift = event;
    releaseAt = Math.round(pressTimeStamp(event.timeStamp, performance.timeOrigin) - downAt);
    observeTop();
    released = true;
    point(touch);
    sample(t(event.type === 'touchcancel' ? 'cancel' : 'end'));
    win.clearTimeout(timer);
    interim = win.setTimeout(() => sample(t('tail', { ms: 120 })), 120);
    timer = win.setTimeout(() => {
      sample(t('tail', { ms: 500 }));
      finish();
    }, 500);
  };
  const cancelMenu = (): void => {
    if (contact !== null) veto = true;
  };
  doc.addEventListener('touchstart', start, capture);
  doc.addEventListener('touchmove', move, capture);
  doc.addEventListener('touchend', end, capture);
  doc.addEventListener('touchcancel', end, capture);
  doc.addEventListener('click', click, capture);
  root.addEventListener('scroll', scroll, capture);
  root.addEventListener('buba-row-menu-cancel', cancelMenu, capture);
  timer = win.setTimeout(finish, 20000);
  return {
    stop,
    folderSelected: (selected) => {
      if (row === selected && !stopped) selections++;
    },
    decision: (reason) => {
      if (contact !== null && !stopped) reasons.add(reason);
    },
  };
}
