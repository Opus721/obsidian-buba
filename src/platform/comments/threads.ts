import { isImage, renderThumb } from '../previews/file-thumbnail.ts';
import { pressByKeys } from '../ui/press-by-keys.ts';
//                                                                                                                   
//                                                                                                                    
//                                                                
//                                                                                                                  
//                                                                                                             
//                                                                                                                 
//                                                                                                              
//                                                                                                            
//                        
import { discussionLine } from '../../core/comments/timeline.ts';
import { Menu, Notice, Scope, setIcon, TFolder, type Plugin, type TFile, type Vault } from 'obsidian';
import {
  canAdd,
  COMMENT_MAX,
  commentLink,
  commentThreads,
  linkedQuote,
  discussionList,
  leftNote,
  openQuotes as quotedThreads,
  pageThreadFor,
  pasteOverflows,
  showRepliesTitle,
  threadFold,
  type CommentThread,
  type OpenQuote,
  type ThreadFilter,
  type ThreadMessage,
} from '../../core/comments/comments.ts';
import { t } from '../../core/i18n/dict/inspector.ts';
import { COMMENT_FILES_MAX, QUOTE_MAX } from '../../core/storage/journal.ts';
import type { CommentEdit, FileComment } from '../../core/storage/types.ts';
import { historicalComment } from '../../core/storage/comment-source.ts';
import { optionColorCss } from '../../core/bases/colors.ts';
import { locateAny, movedRowFiles } from '../../core/bases/paths.ts';
import { obsidianLanguage } from '../locale.ts';
import { personColor, personGlyph, personKind } from '../person-color.ts';
import { actionCross, setActionIcon, type ActionIcon } from '../ui/cross-icon.ts';
import { drawPersonMark, onAccent } from '../ui/person-mark.ts';
import { settingsOf } from '../settings.ts';
import { pageThreadsShown } from '../../core/comments/page-threads.ts';
import { afterPaint } from '../ui/frame.ts';
import { removeWithUndo, type CommentStorage } from './remove.ts';
import { segmented } from '../ui/segmented.ts';
import { groupTitle, sectionTitle } from '../ui/section-title.ts';
import './threads.css';
import { isA } from '../dom.ts';
import { sidePanelMotion } from '../ui/side-panel.ts';

export type ThreadStorage = CommentStorage & Partial<CommentEdit>;

export interface ThreadsHost {
  plugin: Plugin;
  storage: ThreadStorage;
  /** The file the comments belong to (read on every action: a row file can be renamed). */
  path(): string;
  /** The current note body; only a unique, native quote can be revealed. */
  quoteText?(): string | null;
  revealQuote?(quote: string): void;
  /** Saves files attached to a comment and gives their vault paths; without it there is no paperclip. */
  attach?(files: File[]): Promise<string[]>;
  /** Keep local Files in a row draft until Send, so closing it or removing a chip creates no vault file. */
  deferAttachments?: boolean;
  /** Opens an attached file. */
  openFile?(path: string): void;
  /* 
                                                                                                                                                                                               
   */
  max?: number;
}

/** What a page keeps while it is open: threads opened in full, typed drafts by composer. */
export interface ThreadsState {
  expanded: Set<string>;
  drafts: Map<string, ComposerDraft>;
  /** «Show N more» pressed: the page draws all its open threads, not the latest `PAGE_THREADS`. */
  allThreads?: boolean;
}

/** One unsent message can have several renderings. A journal notification can replace all of them mid-write. */
interface ComposerDraft {
  text: string;
  files: (File | string)[];
  copying: number;
  saving: boolean;
  revision: number;
  views: Set<() => void>;
}

export const newThreadsState = (): ThreadsState => ({ expanded: new Set(), drafts: new Map() });

/** Composer field lines before it scrolls. */
const MAX_LINES = 12;

function threadsOf(host: ThreadsHost): CommentThread[] {
  const { plugin, storage } = host;
  return commentThreads(storage.get(host.path()).comments, obsidianLanguage(), undefined, settingsOf(plugin));
}

/*                                                                                                    */
export interface PageThreadsHead {
  /*                                             */
  title: string;
  /** Opens «All discussions»; its link stands at the right of the head with the count of the page's discussions. */
  openAll?: () => void;
  /*                                                                                         */
  timeline?: Timeline;
}

/** Pieces a page's discussion shows among its threads, by time; a run of them with no thread between folds. */
export interface Timeline<H = unknown> {
  items(): Promise<{ at: number; item: H }[]>;
  draw(parent: HTMLElement, item: H): void;
  /** The words of a fold: «3 more changes». */
  more(count: number): string;
  /** Calls `listener` when the pieces may have changed; returns the cleanup. */
  onChange(listener: () => void): () => void;
}

/* 
                                                                                                                   
                                                                                                                
                                               
  
                                                                                                                    
                                                                                                                   
                                                                                                                   
 */
export function renderPageThreads(
  el: HTMLElement,
  host: ThreadsHost,
  state: ThreadsState,
  head?: PageThreadsHead,
): () => void {
  el.addClass('buba-threads');
  el.setAttr('tabindex', '-1');
  let allLink: HTMLElement | null = null;
  if (head) {
    const row = el.createDiv({ cls: 'buba-threads-head' });
    sectionTitle(row, head.title, 'buba-threads-title');
    const acts = row.createDiv({ cls: 'buba-threads-acts' });
    const openAll = head.openAll;
    if (openAll) {
      const all = (allLink = acts.createSpan({
        cls: 'buba-threads-all',
        text: t('discussionsTitle'),
        attr: { role: 'button', tabindex: '0' },
      }));
      all.addEventListener('click', () => openAll());
      pressByKeys(all);
    }
  }
  const list = el.createDiv({ cls: 'buba-threads-list' });
  const box = el.createDiv({ cls: 'buba-threads-new' });
  const ctx = new Ctx(host, state);
  const timeline = head?.timeline;
  let pieces: { at: number; item: unknown }[] = [];
  /** Folds opened, by the time of their first piece: they stay open while the page is. */
  const opened = new Set<number>();
  const draw = (): void =>
    holdFocus(el, () => {
      ctx.closeAll();
      list.empty();
      //                                                                                                             
      const all = threadsOf(host);
      const open = all.filter((th) => !th.resolved && th.quote === null);
      const { shown, hidden } = pageThreadsShown(open, state.allThreads === true);
      if (hidden) {
        const more = list.createDiv({
          cls: 'buba-threads-more',
          text: showRepliesTitle(hidden),
          attr: { role: 'button', tabindex: 0 },
        });
        more.addEventListener('click', () => {
          state.allThreads = true;
          draw();
        });
        pressByKeys(more);
      }
      for (const p of discussionLine(
        shown.map((th) => ({ at: th.first, item: th })),
        pieces,
        2,
        opened,
      )) {
        if (p.kind === 'comment') drawThread(list, ctx, p.item, false);
        else if (p.kind === 'history') timeline?.draw(list, p.item);
        else {
          const first = p.hidden[0]!.at;
          const fold = list.createDiv({
            cls: 'buba-threads-fold',
            text: timeline?.more(p.count) ?? '',
            attr: { role: 'button', tabindex: '0' },
          });
          fold.addEventListener('click', () => {
            opened.add(first);
            draw();
          });
          pressByKeys(fold);
        }
      }
      footPlaceholder(box, all);
      // This number belongs to the destination (all threads), not the current conversation.
      const n = all.length;
      allLink?.setText(`${t('discussionsTitle')} (${n})`);
      if (allLink) allLink.title = t('commentThreadCount', { count: n });
    });
  // «Add a comment…» is drawn once, with cleanups of its own: a redraw of the list (the first comment on a page made
  // its first thread) took its key scope away while it kept the focus, and the next Enter broke the line instead of
  // sending (acceptance 31.10, S3-5).
  const boxCtx = new Ctx(host, state);
  pageComposer(box, boxCtx, true);
  let first: (() => void) | null = afterPaint(el.win, () => {
    first = null;
    draw();
    refresh();
  });
  const off = host.storage.onChange((paths) => {
    // Before the threads' first draw a change waits for it: it reads the journal as it is then.
    if (paths.includes(host.path()) && !first) draw();
  });
  // The pieces come from the logs: read once now, again when they may have changed.
  let alive = true;
  const refresh = (): void => {
    void timeline
      ?.items()
      .then((next) => {
        if (!alive) return;
        pieces = next;
        draw();
      })
      .catch((e: unknown) => console.error('Buba: the history of the page is not read', e));
  };
  const offTimeline = timeline?.onChange(() => {
    if (!first) refresh();
  });
  return () => {
    first?.();
    alive = false;
    offTimeline?.();
    off();
    ctx.closeAll();
    boxCtx.closeAll();
    box.empty();
  };
}

/**
 * Runs `change` — a redraw, an edit closed — and keeps the focus in the comments area `area` when what had it is
 * gone: Ctrl+Z there is not the bases' undo (history.ts `bindHistoryKeys`). After a comment saved or deleted the
 * focus fell to the page, and Ctrl+Z took back the property edited before it, silently (G02 review F5).
 */
export function holdFocus(area: HTMLElement | null, change: () => void): void {
  const active = area?.ownerDocument.activeElement;
  const had = !!active && !!area?.contains(active);
  const field = had && active.matches('.buba-composer-field') ? (active as HTMLTextAreaElement) : null;
  const selection = field && ([field.selectionStart, field.selectionEnd, field.selectionDirection] as const);
  change();
  if (!area || !had || !area.isConnected || area.contains(area.ownerDocument.activeElement)) return;
  const next =
    field &&
    [...area.querySelectorAll<HTMLTextAreaElement>('.buba-composer-field')].find(
      (candidate) => candidate.dataset.composer === field.dataset.composer,
    );
  if (next && selection) {
    next.focus({ preventScroll: true });
    next.setSelectionRange(...selection);
  } else area.focus({ preventScroll: true });
}

/* 
                                                                                                                
                                     
 */
function footPlaceholder(box: HTMLElement, threads: readonly CommentThread[]): void {
  const field = box.querySelector<HTMLTextAreaElement>('.buba-composer-field');
  field?.setAttr(
    'placeholder',
    pageThreadFor(threads) ? t('commentReplyPlaceholder') : t('commentAddPlaceholder'),
  );
}

/*                                                                                                                    
                                                 */
function pageComposer(box: HTMLElement, ctx: Ctx, roomy = false): void {
  const { host, state } = ctx;
  composer(box, ctx, {
    key: 'page',
    roomy,
    placeholder: t('commentAddPlaceholder'),
    send: async (text, files) => {
      const open = pageThreadFor(threadsOf(host));
      if (open) state.expanded.add(open.id);
      await host.storage.addComment(host.path(), text, undefined, {
        ...(open ? { thread: open.id } : {}),
        ...(files.length ? { files } : {}),
      });
    },
  });
}

export interface DiscussionsOpts {
  /** A thread to show and light up (its id or the id of any of its messages). */
  focus?: string;
  /** A message to light up in it and scroll to: a comment link (C6). */
  comment?: string;
  /** A piece of text to start a thread on: a draft at the top with the field in focus. */
  quote?: string;
  /**
   * Shown in a window of its own (the comment mark of a row in a view, A9): no slide in and out, and «Add a
   * comment…» under the threads, as on the page — the same threads as the page's «All discussions».
   */
  still?: boolean;
  /* 
                                                                                                                   
                                                                                                           
   */
  only?: boolean;
  /*                                                                                                                  */
  threads?: readonly string[];
  /* 
                                                                                                                   
                                                                                
   */
  embedded?: boolean;
  /* 
                                                                                                                     
                                                                                                                        
                                                                                       
   */
  title?: string;
  /** A full-screen phone page owns the single Back control and keeps this panel for later. */
  onBack?(): void;
  onClose?(): void;
}

export interface DiscussionsPanel {
  el: HTMLElement;
  readonly isSuspended: boolean;
  /** Keep drafts, attachments, filter, caret and scroll while another page panel is active. */
  suspend(): void;
  resume(): void;
  /** Shows a thread, or starts a draft on a quote, in the open panel. */
  show(opts: DiscussionsOpts): void;
  close(immediate?: boolean): void;
}

/**
 * «All discussions» (C5): a panel in `container` (positioned) sliding in from the right over the page — the window
 * neither grows nor rescales. Open or resolved threads, page threads and threads on pieces of text alike; Esc and
 * «»» close it with the same slide.
 */
export function openDiscussions(
  container: HTMLElement,
  host: ThreadsHost,
  state: ThreadsState,
  opts: DiscussionsOpts = {},
): DiscussionsPanel {
  const { app } = host.plugin;
  const el = container.createDiv({
    cls: 'buba-discussions' + (opts.still ? ' is-still' : ''),
    attr: { tabindex: '-1' },
  });
  const head = el.createDiv({ cls: 'buba-discussions-head' });
  if (opts.onBack) el.addClass('has-page-back');
  else {
    const hide = head.createDiv({
      cls: 'buba-discussions-btn clickable-icon',
      attr: { 'aria-label': t('discussionsClose') },
    });
    setIcon(hide, 'chevrons-right');
    hide.addEventListener('click', () => close());
  }
  let titleCount: HTMLElement | undefined;
  if (opts.title === undefined) {
    const title = head.createDiv({ cls: 'buba-discussions-title' });
    title.createSpan({ cls: 'buba-discussions-label', text: t('discussionsTitle') });
    titleCount = title.createSpan({ cls: 'buba-discussions-count' });
  } else {
    el.addClass('has-title');
    if (opts.embedded) groupTitle(head, opts.title, 'buba-discussions-heading');
    else sectionTitle(head, opts.title, 'buba-discussions-heading');
  }
  // «Open | Resolved» uses the shared switch, including its keyboard selection.
  let filter: ThreadFilter = 'open';
  const scrollByFilter: Record<ThreadFilter, number> = { open: 0, resolved: 0 };
  const filters = [
    { value: 'open', label: t('discussionsOpen') },
    { value: 'resolved', label: t('discussionsResolved') },
  ] as const;
  const seg = segmented<ThreadFilter>(
    head,
    filters,
    filter,
    (value) => {
      scrollByFilter[filter] = body.scrollTop;
      filter = value;
      draw();
      body.scrollTop = scrollByFilter[value];
    },
    'buba-discussions-filter' + (opts.embedded && opts.title ? ' mod-tight' : ''),
  );
  seg.el.setAttr('aria-label', t('discussionsTitle'));
  const tabs = [...seg.el.querySelectorAll<HTMLElement>('.buba-segment')].map((tab, i) => {
    const { value, label } = filters[i]!;
    tab.addClass('buba-discussions-tab');
    tab.empty();
    const mark = tab.createSpan({ cls: 'buba-discussions-filter-icon', attr: { 'aria-hidden': 'true' } });
    setIcon(mark, 'message-square');
    // Both states use Obsidian's own bubble. Its check inherits the same stroke and sits above the tail.
    if (value === 'resolved')
      mark.querySelector('svg')?.createSvg('path', { attr: { d: 'm7.5 10.5 3 3 6-6' } });
    tab.createSpan({ cls: 'buba-discussions-filter-label', text: label, attr: { 'data-text': label } });
    const count = tab.createSpan({ cls: 'buba-discussions-filter-count' });
    return { tab, value, label, count };
  });
  const body = el.createDiv({ cls: 'buba-discussions-body' });
  //                                                                                                              
  // survives redraws. It answers the open page thread; a thread on a piece of text keeps a field of its own.
  const foot =
    (opts.still || opts.embedded) && !opts.only ? el.createDiv({ cls: 'buba-discussions-new' }) : null;
  if (opts.only) {
    el.addClass('is-only');
    head.hide();
  }
  if (opts.embedded) el.addClass('is-embedded');
  let quote: string | null = opts.quote ?? null;
  let focus: string | null = opts.focus ?? null;
  let comment: string | null = opts.comment ?? null;
  let navigationPending = focus !== null;
  const ctx = new Ctx(host, state);
  // A thread opened on its second revision must remain visible on its third.
  const several = new Set(opts.threads ?? []);
  let focusQuote = quote !== null;
  const draw = (): void => holdFocus(el, drawNow);
  const drawNow = (): void => {
    ctx.closeAll();
    body.empty();
    seg.set(filter);
    const all = threadsOf(host);
    const resolved = all.reduce((n, thread) => n + Number(thread.resolved), 0);
    for (const { tab, value, label, count } of tabs) {
      const number = value === 'resolved' ? resolved : all.length - resolved;
      const suffix = ` (${number})`;
      const name = label + suffix;
      count.setText(suffix);
      tab.setAttr('title', name);
      tab.setAttr('aria-label', name);
    }
    titleCount?.setText(` (${all.length})`);
    if (quote !== null && filter === 'open') {
      const card = body.createDiv({ cls: 'buba-thread is-draft' });
      card.createDiv({ cls: 'buba-thread-quote', text: quote });
      const q = quote;
      composer(card, ctx, {
        key: `quote:${q}`,
        placeholder: t('commentAddPlaceholder'),
        autofocus: focusQuote,
        send: async (text, files) => {
          const made = await host.storage.addComment(host.path(), text, undefined, {
            quote: q,
            ...(files.length ? { files } : {}),
          });
          if (closed || quote !== q) return;
          quote = null;
          focus = made.id;
          navigationPending = true;
          state.expanded.add(made.id);
          // The journal's own redraw came before the draft was dropped.
          draw();
        },
        cancel: () => {
          quote = null;
          draw();
        },
      });
    }
    focusQuote = false;
    const focused =
      focus && all.find((th) => th.messages.some((m) => m.id === focus || m.comment.first === focus));
    if (focused) focus = threadIdentity(focused);
    const threads = opts.only
      ? all.filter((th) => {
          const key = threadIdentity(th);
          if (several.has(th.id)) several.add(key);
          return th === focused || several.has(key);
        })
      : discussionList(all, filter);
    for (const th of threads) {
      const card = drawThread(body, ctx, th, !th.resolved && (!foot || th.quote !== null));
      if (navigationPending && th === focused) {
        card.addClass('is-focused');
        const msg = comment
          ? [...card.querySelectorAll<HTMLElement>('.buba-cmsg')].find((m) => m.dataset.comment === comment)
          : undefined;
        msg?.addClass('is-linked');
        const timer = el.win.setTimeout(() => {
          msg?.removeClass('is-linked');
          card.removeClass('is-focused');
        }, 1200);
        ctx.add(() => el.win.clearTimeout(timer));
        // Keep the target identity for an over-text panel; only its pulse/scroll request is consumed.
        navigationPending = false;
        comment = null;
        const to = msg ?? card;
        window.requestAnimationFrame(() => to.scrollIntoView({ block: msg ? 'center' : 'nearest' }));
      }
    }
    if (!threads.length && quote === null && !opts.only)
      body.createDiv({
        cls: 'buba-discussions-none',
        text: filter === 'open' ? t('discussionsNone') : t('discussionsNoneResolved'),
      });
    if (foot) {
      foot.toggle(filter === 'open');
      footPlaceholder(foot, all);
    }
  };
  // Esc closes the panel, not the window it is in: this scope sits above the window's own.
  const scope = new Scope(app.scope);
  scope.register(null, 'Escape', () => {
    if (opts.onBack) opts.onBack();
    else close();
    return false;
  });
  if (!opts.embedded) app.keymap.pushScope(scope);
  let suspended = false;
  let returnTo: HTMLElement | null = null;
  let lastFocus: HTMLElement | null = null;
  // A pointer press on the toolbar moves focus before its click suspends this panel.
  el.addEventListener('focusin', (event) => {
    if (isA(event.target, HTMLElement)) lastFocus = event.target;
  });
  let closed = false;
  const off = host.storage.onChange((paths) => {
    if (paths.includes(host.path())) draw();
  });
  const footCtx = new Ctx(host, state);
  const close = (immediate = false): void => {
    if (closed) return;
    closed = true;
    off();
    ctx.closeAll();
    footCtx.closeAll();
    if (!opts.embedded && !suspended) app.keymap.popScope(scope);
    container.removeClass('has-discussions');
    if (opts.still || immediate) el.remove();
    else sidePanelMotion(el, false, () => el.remove());
    opts.onClose?.();
  };
  if (foot) pageComposer(foot, footCtx);
  draw();
  // The panel overlaps the content: opening it changes neither the title nor pinned columns.
  if (!opts.still) {
    container.addClass('has-discussions');
    sidePanelMotion(el, true);
    if (!opts.embedded && quote === null) el.focus({ preventScroll: true });
  }
  return {
    el,
    get isSuspended() {
      return suspended;
    },
    suspend() {
      if (closed || suspended) return;
      const active = el.doc.activeElement as HTMLElement | null;
      returnTo = active && el.contains(active) ? active : lastFocus;
      scrollByFilter[filter] = body.scrollTop;
      returnTo?.blur();
      suspended = true;
      if (!opts.embedded) app.keymap.popScope(scope);
      container.removeClass('has-discussions');
      el.detach();
    },
    resume() {
      if (closed || !suspended) return;
      suspended = false;
      container.appendChild(el);
      body.scrollTop = scrollByFilter[filter];
      if (!opts.embedded) app.keymap.pushScope(scope);
      if (!opts.still) container.addClass('has-discussions');
      (returnTo?.isConnected ? returnTo : el).focus({ preventScroll: true });
      returnTo = null;
      sidePanelMotion(el, true);
    },
    show(next) {
      if (next.quote !== undefined) {
        quote = next.quote;
        focusQuote = true;
      }
      if (next.focus !== undefined) {
        focus = next.focus;
        navigationPending = true;
      }
      if (next.comment !== undefined) comment = next.comment;
      filter = 'open';
      if (focus) {
        const th = threadsOf(host).find((x) => x.id === focus || x.messages.some((m) => m.id === focus));
        if (th?.resolved) filter = 'resolved';
        if (th) state.expanded.add(th.id);
      }
      draw();
    },
    close,
  };
}

/** One drawing of a list: its composers' cleanups. */
class Ctx {
  readonly host: ThreadsHost;
  readonly state: ThreadsState;
  readonly editing = new Set<string>();
  #offs: (() => void)[] = [];
  constructor(host: ThreadsHost, state: ThreadsState) {
    this.host = host;
    this.state = state;
  }
  add(off: () => void): void {
    this.#offs.push(off);
  }
  closeAll(): void {
    for (const off of this.#offs.splice(0)) off();
  }
}

/** The journal replaces an edited head with a new id while retaining its first revision. */
function threadIdentity(th: CommentThread): string {
  return th.messages[0]!.comment.first ?? th.id;
}

/** A thread: quote, messages (folded when long and not yet opened), and a reply field when `reply`. */
function drawThread(parent: HTMLElement, ctx: Ctx, th: CommentThread, reply: boolean): HTMLElement {
  const card = parent.createDiv({ cls: 'buba-thread' + (th.resolved ? ' is-resolved' : '') });
  card.dataset.thread = th.id;
  if (th.quote !== null) {
    const quote = card.createDiv({ cls: 'buba-thread-quote', text: th.quote.slice(0, QUOTE_MAX) });
    const text = ctx.host.quoteText?.();
    const anchor =
      text == null ? null : linkedQuote(ctx.host.storage.get(ctx.host.path()).comments, th.id, text);
    if (anchor && ctx.host.revealQuote) {
      quote.addClass('is-navigable');
      quote.setAttr('role', 'button');
      quote.tabIndex = 0;
      quote.addEventListener('click', () => ctx.host.revealQuote?.(anchor.quote));
      pressByKeys(quote);
    }
    if (th.quote.length > QUOTE_MAX) {
      const more = card.createDiv({
        cls: 'buba-thread-more',
        text: t('commentShowFullQuote'),
        attr: { role: 'button', tabindex: 0 },
      });
      more.addEventListener('click', () => {
        quote.setText(th.quote!);
        quote.addClass('is-expanded');
        more.remove();
      });
      pressByKeys(more);
    }
  }
  const msgs = card.createDiv({ cls: 'buba-thread-messages' });
  const threadKey = threadIdentity(th);
  if (ctx.state.expanded.has(th.id)) ctx.state.expanded.add(threadKey);
  const expanded = ctx.state.expanded.has(threadKey);
  const { hidden } = threadFold(th.messages.length, expanded);
  th.messages.forEach((m, i) => {
    if (hidden && i > 0 && i < th.messages.length - 1) {
      if (i !== 1) return;
      const more = msgs.createDiv({
        cls: 'buba-thread-more',
        text: showRepliesTitle(hidden),
        attr: { role: 'button', tabindex: 0 },
      });
      const open = (): void => {
        ctx.state.expanded.add(th.id);
        const next = drawThread(createDiv(), ctx, th, reply);
        card.replaceWith(next);
      };
      more.addEventListener('click', open);
      more.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      return;
    }
    message(msgs, ctx, th, m, i === 0);
  });
  if (reply)
    composer(card.createDiv({ cls: 'buba-thread-reply' }), ctx, {
      key: `reply:${threadKey}`,
      placeholder: t('commentReplyPlaceholder'),
      compact: true,
      send: async (text, files) => {
        ctx.state.expanded.add(th.id);
        await ctx.host.storage.addComment(ctx.host.path(), text, undefined, {
          thread: th.id,
          ...(files.length ? { files } : {}),
        });
      },
    });
  return card;
}

/**
 * The author's avatar (`author` null — the owner): in the color the vault's people list gives the person, as the
 * avatar of an assignee (D-4, S4-10); the theme's accent (the owner) or purple (an agent) when the list has no
 * such person.
 */
function avatar(parent: HTMLElement, name: string, author: string | null): void {
  const el = parent.createDiv({ cls: 'buba-cmsg-avatar' + (author !== null ? ' is-agent' : '') });
  // An agent of the people list: a rounded square, as its avatar in a row (engine.md E15).
  if (personKind(author) === 'agent') el.addClass('is-square');
  //                                                                           
  const look = personGlyph(author);
  drawPersonMark(el, name, look?.glyph);
  const color = optionColorCss(personColor(author));
  el.toggleClass('is-me', onAccent(author === null || look?.me === true, personColor(author)));
  if (color) {
    el.addClass('has-person-color');
    el.setCssProps({ '--buba-cmsg-avatar': color });
  }
}

/** A message: avatar, name, time, text, files; on hover «Resolve»/«Reopen» (first message) and «…». */
function message(parent: HTMLElement, ctx: Ctx, th: CommentThread, m: ThreadMessage, first: boolean): void {
  const { host } = ctx;
  const row = parent.createDiv({ cls: 'buba-cmsg' });
  row.dataset.comment = m.id;
  const name = m.author ?? t('commentYou');
  avatar(row, name, m.author);
  const main = row.createDiv({ cls: 'buba-cmsg-main' });
  const head = main.createDiv({ cls: 'buba-cmsg-head' });
  head.createSpan({
    cls: 'buba-cmsg-name' + (historicalComment(m.comment) ? ' is-historical' : ''),
    text: name,
    attr: { title: name },
  });
  const time = head.createSpan({ cls: 'buba-cmsg-time', text: m.meta, attr: { 'aria-label': m.full } });
  // «(edited)» follows the date a space away, as in the comments panel (view.ts), not a gap of the head's items; its
  // own tooltip tells when the edit was (G02 review UI7).
  if (m.edited)
    time.createSpan({
      cls: 'buba-cmsg-edited',
      text: ` ${t('commentEdited')}`,
      ...(m.editedAt ? { attr: { 'aria-label': t('commentEditedAt', { date: m.editedAt }) } } : {}),
    });
  if (m.revisionNote) head.createSpan({ cls: 'buba-cmsg-time', text: m.revisionNote });
  const text = main.createDiv({ cls: 'buba-cmsg-text', text: m.text });
  if (m.files.length) files(main, host, m.files);
  if (ctx.editing.has(m.id)) editInPlace(ctx, row, text, th, m, false);
  const actions = row.createDiv({ cls: 'buba-cmsg-actions' });
  if (first && host.storage.setCommentDone) {
    const set = host.storage.setCommentDone.bind(host.storage);
    const b = actionButton(
      actions,
      th.resolved ? 'rotate-ccw' : 'check',
      th.resolved ? t('commentReopen') : t('commentResolve'),
    );
    b.addEventListener('click', () => {
      set(host.path(), th.id, !th.resolved).catch((error: unknown) => {
        console.error('Buba: comment thread mark not saved', error);
        new Notice(t('commentMarkFailed'));
      });
    });
  }
  const more = actionButton(actions, 'more-horizontal', t('commentMore'));
  more.addEventListener('click', (evt) => {
    const menu = new Menu();
    if (host.storage.editComment && !historicalComment(m.comment))
      menu.addItem((i) =>
        i
          .setTitle(t('commentEdit'))
          .setIcon('pencil')
          .onClick(() => editInPlace(ctx, row, text, th, m)),
      );
    menu.addItem((i) =>
      i
        .setTitle(t('commentCopyLink'))
        .setIcon('link')
        .onClick(() => {
          const app = host.plugin.app;
          navigator.clipboard.writeText(commentLink(app.vault.getName(), host.path(), m.id)).then(
            () => new Notice(t('commentLinkCopied')),
            (error: unknown) => console.error('Buba: comment link not copied', error),
          );
        }),
    );
    if (!historicalComment(m.comment)) {
      menu.addSeparator();
      menu.addItem((i) => {
        i.setTitle(t('commentDelete'))
          .setIcon('trash-2')
          .onClick(() => void removeWithUndo(host.storage, host.path(), m.id));
        (i as unknown as { setWarning?(on: boolean): void }).setWarning?.(true);
      });
    }
    menu.showAtMouseEvent(evt);
  });
}

function actionButton(parent: HTMLElement, icon: ActionIcon, label: string): HTMLElement {
  // A button of the keyboard too: Tab reaches it («Cancel» of an edit sat between the field and «Save» and Tab went
  // past it, G02 review UI8), Enter and Space press it.
  const b = parent.createDiv({
    cls: 'buba-cmsg-btn clickable-icon',
    attr: { 'aria-label': label, role: 'button', tabindex: 0 },
  });
  setActionIcon(b, icon);
  pressByKeys(b);
  return b;
}

/** «Edit»: the text becomes the field with «Cancel» and «Save»; a caption may be cleared while its files stay. */
function editInPlace(
  ctx: Ctx,
  row: HTMLElement,
  text: HTMLElement,
  th: CommentThread,
  m: ThreadMessage,
  autofocus = true,
): void {
  const edit = ctx.host.storage.editComment?.bind(ctx.host.storage);
  if (!edit || historicalComment(m.comment)) return;
  if (row.classList.contains('is-editing')) return;
  ctx.editing.add(m.id);
  row.addClass('is-editing');
  text.hide();
  const box = createDiv({ cls: 'buba-cmsg-edit' });
  text.after(box);
  const back = (): void =>
    holdFocus(row.closest<HTMLElement>('.buba-threads, .buba-discussions'), () => {
      ctx.editing.delete(m.id);
      editCtx.closeAll();
      row.removeClass('is-editing');
      box.remove();
      text.show();
    });
  const editCtx = new Ctx(ctx.host, ctx.state);
  ctx.add(() => editCtx.closeAll());
  composer(box, editCtx, {
    key: `edit:${m.id}`,
    initial: m.text,
    existingFiles: m.files,
    placeholder: '',
    edit: true,
    autofocus,
    send: async (next) => {
      // «Save» with the text as it was (a trailing space too): nothing to write, and no redraw would come to close
      // the field the save emptied — the edit closes on its text (G02 review R2: the field stood empty, the text
      // hidden).
      if (next === m.text) return back();
      // An edit gives the message a new id; an opened thread stays open under it.
      const made = await edit(ctx.host.path(), m.id, next);
      ctx.editing.delete(m.id);
      if (made.id === m.id) return back();
      if (m.id === th.id && ctx.state.expanded.has(th.id)) ctx.state.expanded.add(made.id);
    },
    cancel: back,
  });
}

/** File cards of a message: icon, name, size; a click opens the file. */
function files(
  parent: HTMLElement,
  host: ThreadsHost,
  paths: readonly string[],
  shown = COMMENT_FILES_MAX,
): void {
  const box = parent.createDiv({ cls: 'buba-cmsg-files' });
  const vault = host.plugin.app.vault;
  for (const path of paths.slice(0, shown)) {
    const file = attachment(vault, path);
    const card = box.createDiv({
      cls: 'buba-cmsg-file' + (file ? '' : ' is-missing'),
      attr: { role: 'button', tabindex: 0, 'aria-label': path },
    });
    if (file && isImage(file)) renderThumb(host.plugin.app, card, file).addClass('is-small');
    else setIcon(card.createDiv({ cls: 'buba-cmsg-file-icon' }), fileIcon(path));
    const label = card.createDiv({ cls: 'buba-cmsg-file-label' });
    label.createDiv({ cls: 'buba-cmsg-file-name', text: path.split('/').pop() ?? path });
    if (file) label.createDiv({ cls: 'buba-cmsg-file-size', text: size(file.stat.size) });
    if (file && host.openFile) card.addEventListener('click', () => host.openFile!(file.path));
  }
  if (paths.length > shown) {
    const more = box.createDiv({
      cls: 'buba-thread-more',
      text: showRepliesTitle(paths.length - shown),
      attr: { role: 'button', tabindex: 0 },
    });
    more.addEventListener('click', () => {
      box.remove();
      files(parent, host, paths, shown + COMMENT_FILES_MAX);
    });
    pressByKeys(more);
  }
}

/** An attachment by its path, or where its row's files folder went when the row moved to another base. */
function attachment(vault: Vault, path: string): TFile | null {
  const file = vault.getFileByPath(path);
  if (file) return file;
  const at = locateAny(path);
  const root = at ? vault.getAbstractFileByPath(at.root) : null;
  if (!(root instanceof TFolder)) return null;
  const collections = root.children.filter((f) => f instanceof TFolder).map((f) => f.name);
  for (const moved of movedRowFiles(path, collections)) {
    const there = vault.getFileByPath(moved);
    if (there) return there;
  }
  return null;
}

const IMAGES = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i;
const VIDEOS = /\.(mp4|mov|webm|mkv|m4v)$/i;
const fileIcon = (path: string): string =>
  IMAGES.test(path) ? 'image' : VIDEOS.test(path) ? 'film' : /\.pdf$/i.test(path) ? 'file-text' : 'file';

function size(bytes: number): string {
  const lang = obsidianLanguage();
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return new Intl.NumberFormat(lang, {
    style: 'unit',
    unit: units[u],
    unitDisplay: 'short',
    maximumFractionDigits: u ? 1 : 0,
  }).format(v);
}

interface ComposerOpts {
  /** Where its typed text is kept across redraws of the list. */
  key: string;
  placeholder: string;
  initial?: string;
  /** Files retained when editing the caption of an existing message. */
  existingFiles?: readonly string[];
  /** Editing a message: «Cancel» and «Save» instead of «Send». */
  edit?: boolean;
  compact?: boolean;
  /*                                                                                           */
  roomy?: boolean;
  autofocus?: boolean;
  send(text: string, files: string[]): Promise<void>;
  cancel?(): void;
}

/* 
                                                                                                                   
                                                                                                                    
                                                                                                                  
                                                                                                                     
                                                                                                                            
                                                                                                            
 */
function composer(parent: HTMLElement, ctx: Ctx, opts: ComposerOpts): void {
  const { host, state } = ctx;
  const { app } = host.plugin;
  const max = host.max ?? COMMENT_MAX;
  const wrap = parent.createDiv({
    cls: [
      'buba-composer',
      opts.compact ? 'is-compact' : '',
      opts.edit ? '' : 'is-plate',
      opts.roomy && !opts.edit ? 'is-roomy' : '',
    ]
      .filter(Boolean)
      .join(' '),
  });
  const box = wrap.createDiv({ cls: 'buba-composer-box' });
  const field = box.createEl('textarea', {
    cls: 'buba-composer-field',
    attr: { rows: '1', placeholder: opts.placeholder, maxlength: String(max) },
  });
  field.dataset.composer = opts.key;
  const draft: ComposerDraft = state.drafts.get(opts.key) ?? {
    text: opts.initial ?? '',
    files: [],
    copying: 0,
    saving: false,
    revision: 0,
    views: new Set(),
  };
  state.drafts.set(opts.key, draft);
  const pending = draft.files;
  field.value = draft.text;
  const notify = (): void => {
    for (const view of draft.views) view();
  };
  const chips = box.createDiv({ cls: 'buba-composer-files' });
  const tools = box.createDiv({ cls: 'buba-composer-tools' });
  //                                                                        
  const left = box.createDiv({ cls: 'buba-composer-left' });
  //                                                                                                          
  let picking = false;
  // Empty space in the box belongs to this draft. Leave the textarea, buttons and file chips to their own events.
  const isBlank = (target: EventTarget | null): boolean =>
    target === box || target === tools || target === chips || target === left;
  let press: { id: number; x: number; y: number } | null = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.isPrimary)
      press =
        !picking && e.button === 0 && isBlank(e.target)
          ? { id: e.pointerId, x: e.clientX, y: e.clientY }
          : null;
  });
  const moved = (e: MouseEvent): boolean =>
    !!press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX;
  box.addEventListener('pointermove', (e) => {
    if (press?.id === e.pointerId && moved(e)) press = null;
  });
  box.addEventListener('pointercancel', (e) => {
    if (press?.id === e.pointerId) press = null;
  });
  box.addEventListener('pointerleave', (e) => {
    if (press?.id === e.pointerId && e.buttons) press = null;
  });
  box.addEventListener('click', (e) => {
    const tap = press && !moved(e) && isBlank(e.target);
    press = null;
    if (
      tap &&
      !picking &&
      !e.defaultPrevented &&
      e.detail === 1 &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey
    )
      field.focus({ preventScroll: true });
  });
  if (host.attach && !opts.edit) {
    const clip = actionButton(tools, 'paperclip', t('commentAttach'));
    // The press does not take the focus from the field: its blur hid the paperclip before the click came to it, and
    //                                                             
    clip.addEventListener('mousedown', (e) => e.preventDefault());
    clip.addEventListener('click', () => {
      if (draft.saving) return;
      const revision = draft.revision;
      const input = createEl('input', { attr: { type: 'file', multiple: '' } });
      const done = (): void => {
        if (!picking) return;
        picking = false;
        fit();
      };
      input.addEventListener('change', () => {
        done();
        if (draft.revision === revision) void take([...(input.files ?? [])]);
      });
      input.addEventListener('cancel', done);
      // An Obsidian without the file input's «cancel»: the window takes the focus back when the system's one closes.
      clip.win.addEventListener('focus', () => clip.win.setTimeout(done, 500), { once: true });
      picking = true;
      fit();
      input.click();
    });
  }
  const cancelEdit = (): void => {
    if (draft.saving) return;
    state.drafts.delete(opts.key);
    opts.cancel?.();
  };
  let cancel: HTMLElement | null = null;
  if (opts.edit) {
    cancel = actionButton(tools, actionCross, t('commentCancel'));
    cancel.addEventListener('click', cancelEdit);
  }
  const send = tools.createDiv({
    cls: 'buba-composer-send' + (opts.edit ? ' is-save' : ''),
    attr: { role: 'button', tabindex: 0, 'aria-label': opts.edit ? t('commentSave') : t('commentSend') },
  });
  setIcon(send, opts.edit ? 'check' : 'arrow-up');

  const take = async (list: File[]): Promise<void> => {
    if (!list.length || !host.attach || draft.saving) return;
    if (host.deferAttachments) {
      const room = COMMENT_FILES_MAX - pending.length;
      if (list.length > room) new Notice(t('commentAttachmentLimit', { count: COMMENT_FILES_MAX }));
      pending.push(...list.slice(0, Math.max(0, room)));
      notify();
      return;
    }
    draft.copying++;
    notify();
    try {
      pending.push(...(await host.attach(list)));
    } catch (error) {
      console.error('Buba: comment file not attached', error);
      new Notice(t('commentAttachFailed'));
    } finally {
      draft.copying--;
      notify();
    }
  };
  const drawChips = (): void => {
    chips.empty();
    for (const item of pending) {
      const path = typeof item === 'string' ? item : item.name;
      const chip = chips.createDiv({ cls: 'buba-composer-chip' });
      setIcon(chip.createSpan({ cls: 'buba-composer-chip-icon' }), fileIcon(path));
      const name = path.split('/').pop() ?? path;
      const label = chip.createSpan({
        cls: 'buba-composer-chip-name',
        text: name,
        attr: {
          role: 'button',
          tabindex: 0,
          'aria-expanded': 'false',
          'aria-label': t('commentAttachmentName', { name }),
        },
      });
      label.addEventListener('click', () => {
        const expanded = label.getAttribute('aria-expanded') !== 'true';
        label.setAttr('aria-expanded', String(expanded));
        chip.toggleClass('is-expanded', expanded);
      });
      pressByKeys(label);
      const x = actionButton(chip, actionCross, t('commentDetach', { name }));
      x.addClass('buba-composer-chip-x');
      x.addEventListener('click', () => {
        const index = pending.indexOf(item);
        if (draft.saving || index < 0) return;
        pending.splice(index, 1);
        notify();
      });
    }
  };
  const fit = (): void => {
    field.setCssStyles({ height: '' });
    const style = field.win.getComputedStyle(field);
    const line = parseFloat(style.lineHeight) || 20;
    // The field's own padding (a phone's, threads.css) is not a line.
    const tall = Math.round(
      line * MAX_LINES + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
    );
    field.setCssStyles({
      height: `${Math.min(field.scrollHeight, tall)}px`,
      overflowY: field.scrollHeight > tall ? 'auto' : 'hidden',
    });
    mark();
  };
  /** The field's state that reads no layout: «N left», «↑» ready, the plate active. */
  const mark = (): void => {
    const available = !draft.saving && !draft.copying;
    const ready = available && canAdd(field.value, opts.existingFiles ?? pending);
    field.readOnly = draft.saving;
    send.setAttr('aria-disabled', String(!ready));
    const note = leftNote(field.value.length, max);
    left.setText(draft.copying ? t('commentAttaching') : (note ?? ''));
    left.toggle(draft.copying > 0 || note !== null);
    send.toggleClass('is-ready', ready);
    wrap.toggleClass(
      'is-active',
      ready || pending.length > 0 || picking || field.matches(':focus') || !!opts.edit,
    );
  };
  const refresh = (): void => {
    if (field.value !== draft.text) field.value = draft.text;
    drawChips();
    fit();
  };
  draft.views.add(refresh);
  ctx.add(() => draft.views.delete(refresh));
  const submit = async (): Promise<void> => {
    const text = field.value;
    if (draft.saving || draft.copying || !canAdd(text, opts.existingFiles ?? pending)) return;
    draft.text = text;
    draft.saving = true;
    notify();
    try {
      const files = pending.filter((item): item is string => typeof item === 'string');
      const selected = pending.filter((item): item is File => typeof item !== 'string');
      if (selected.length && host.attach) {
        const saved = await host.attach(selected);
        if (!saved.length) throw new Error(t('commentAttachFailed'));
        files.push(...saved);
        // A refused journal write keeps the copied paths in the draft, so Retry reuses the same files.
        pending.splice(0, pending.length, ...files);
      }
      await opts.send(text.trim(), files);
      draft.text = '';
      pending.length = 0;
      draft.revision++;
      if (opts.edit) state.drafts.delete(opts.key);
    } catch (error) {
      console.error('Buba: comment not saved', error);
      new Notice(opts.edit ? t('commentEditFailed') : t('commentAddFailed'));
    } finally {
      draft.saving = false;
      notify();
    }
  };
  send.addEventListener('mousedown', (e) => e.preventDefault());
  send.addEventListener('click', () => void submit());
  pressByKeys(send);
  field.addEventListener('input', () => {
    draft.text = field.value;
    for (const view of draft.views) if (view !== refresh) view();
    fit();
  });
  field.addEventListener('paste', (evt) => {
    const pasted = [...(evt.clipboardData?.files ?? [])];
    if (pasted.length && host.attach && !opts.edit) {
      evt.preventDefault();
      void take(pasted);
      return;
    }
    const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
    if (pasteOverflows(field.value.length, selected, evt.clipboardData?.getData('text') ?? '', max))
      new Notice(t('commentPasteCut', { max }));
  });
  if (host.attach && !opts.edit) {
    box.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      box.addClass('is-drop');
    });
    box.addEventListener('dragleave', () => box.removeClass('is-drop'));
    box.addEventListener('drop', (e) => {
      box.removeClass('is-drop');
      const list = [...(e.dataTransfer?.files ?? [])];
      if (!list.length) return;
      e.preventDefault();
      e.stopPropagation();
      void take(list);
    });
  }
  // The key scope catches Enter before the note's Obsidian commands and Esc before the window's.
  let composing = false;
  field.addEventListener('compositionstart', () => (composing = true));
  field.addEventListener('compositionend', () => (composing = false));
  const scope = new Scope(app.scope);
  scope.register(null, 'Enter', (evt) => {
    if (evt.shiftKey || evt.isComposing || composing || evt.keyCode === 229) return;
    evt.preventDefault();
    if (!evt.repeat) void submit();
    return false;
  });
  // Esc in an edit cancels it; in a new comment it leaves the field (the draft stays), and the next Esc closes the
  // panel or the window, as Notion's.
  scope.register(null, 'Escape', () => {
    // The phone's discussion page resumes this edit. Only its explicit Cancel discards the change.
    if (opts.edit && !field.closest('.buba-discussions.has-page-back')) cancelEdit();
    else field.blur();
    return false;
  });
  let pushed = false;
  field.addEventListener('focus', () => {
    if (!pushed) app.keymap.pushScope(scope);
    pushed = true;
    fit();
  });
  field.addEventListener('blur', () => {
    if (pushed) app.keymap.popScope(scope);
    pushed = false;
    fit();
  });
  ctx.add(() => {
    if (pushed) app.keymap.popScope(scope);
    pushed = false;
  });
  drawChips();
  // An empty field is its one row as it is made: nothing to measure. Measured on making, each field of a long
  //                                                                                                              
  // measured with the next frame.
  mark();
  if (field.value) window.requestAnimationFrame(fit);
  if (opts.autofocus)
    window.setTimeout(() => {
      if (!field.isConnected || field.matches(':focus')) return;
      field.focus({ preventScroll: false });
      field.setSelectionRange(field.value.length, field.value.length);
    }, 30);
}

/* 
                                                                                                                
                                                                                            
 */
export function openQuotes(comments: readonly FileComment[]): OpenQuote[] {
  return quotedThreads(comments);
}

/**
 * «Comment» over text selected inside `within` (a selector in `root`), as Notion's: a click hands the selected text
 * to `onQuote` as the quote of a new thread. The button leaves with the selection, on a press elsewhere or a
 * scroll. Returns the cleanup.
 */
/** How far the pointer must go between press and release to count as selecting text, px. */
const DRAG_PX = 3;
/** Places whose press is never a selection of text: a discussion's mark in the margin, a button. */
const NOT_A_SELECTION = '.buba-comment-margin, button, [role="button"], .clickable-icon';

export function commentOnSelection(
  root: HTMLElement,
  within: string,
  label: string,
  onQuote: (quote: string) => void,
): () => void {
  const doc = root.doc;
  let float: HTMLElement | null = null;
  const hide = (): void => {
    float?.remove();
    float = null;
  };
  const check = (): void => {
    const sel = doc.getSelection();
    const text = sel?.toString().trim() ?? '';
    const node = sel?.anchorNode;
    const el = isA(node, Element) ? node : node?.parentElement;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !text || !el?.closest(within) || !root.contains(el)) {
      hide();
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) return hide();
    const quote = text.slice(0, QUOTE_MAX);
    if (!float) {
      //                                                                                                   
      float = doc.body.createDiv({
        cls: 'buba-comment-pop clickable-icon',
        attr: { role: 'button', 'aria-label': label },
      });
      setIcon(float, 'message-square-plus');
      float.addEventListener('mousedown', (e) => e.preventDefault());
    }
    float.onclick = () => {
      hide();
      onQuote(quote);
    };
    const top = rect.top - 36 < 8 ? rect.bottom + 8 : rect.top - 36;
    //                                                                       
    const left = rect.left + rect.width / 2 - float.offsetWidth / 2;
    float.setCssStyles({ left: `${Math.max(8, left)}px`, top: `${top}px` });
  };
  //                                                                                                                  
  // a Shift+click. A plain click — on a discussion's mark in the margin, on a lit piece — selects nothing of theirs,
  // yet the editor could leave a selection behind it, and the button stood over the line.
  let down: { x: number; y: number; mark: boolean } | null = null;
  const later = (e: MouseEvent): void => {
    const was = down;
    down = null;
    const moved = !!was && Math.hypot(e.clientX - was.x, e.clientY - was.y) > DRAG_PX;
    if (was?.mark || (!moved && e.detail < 2 && !e.shiftKey)) return hide();
    root.win.setTimeout(check, 0);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.shiftKey || e.key.startsWith('Arrow') || e.code === 'KeyA') check();
  };
  const press = (e: MouseEvent): void => {
    if (float && !float.contains(e.target as Node)) hide();
    if (!root.contains(e.target as Node)) return;
    const at = isA(e.target, Element) ? e.target : null;
    down = { x: e.clientX, y: e.clientY, mark: !!at?.closest(NOT_A_SELECTION) };
  };
  root.addEventListener('mouseup', later);
  root.addEventListener('keyup', keys);
  doc.addEventListener('mousedown', press, true);
  root.addEventListener('scroll', hide, true);
  return () => {
    root.removeEventListener('mouseup', later);
    root.removeEventListener('keyup', keys);
    doc.removeEventListener('mousedown', press, true);
    root.removeEventListener('scroll', hide, true);
    hide();
  };
}
