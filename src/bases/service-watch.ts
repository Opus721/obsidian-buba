//                                                                                                            
// disconnected this device, does not answer, did not make its daily copy, its disk is nearly full, an agent's key ends.
// The exchange (`agents-upload.ts`) tells this how each round went; the service's signed `/status` is asked once the
// exchange starts, then every six hours — every hour while it warns of something, so a warning gone leaves the page
//                                                                                                           
// «Agents' service» page (`service-settings.ts`) and a notice: one for what appeared together, each warning once per
// run of Obsidian. The words say what happens and that the agent in the chat fixes it: the owner does not run the
// server. Nothing here goes to the network while the link is off.
import { Notice } from 'obsidian';
import { t } from '../core/i18n/dict/bases-revert.ts';
import { formatDateTime } from '../core/inspector/date.ts';
import {
  pairRefused,
  serviceWarnings,
  warningId,
  warningsKey,
  type ServiceWarning,
} from '../core/link/warn.ts';
import type { CallResult } from '../platform/bases/service/client.ts';
import type { PairStore } from '../platform/bases/service/state.ts';
import type { RoundOutcome } from '../platform/bases/service/uploader.ts';
import { obsidianLanguage } from '../platform/locale.ts';

/** How often the service's `/status` is asked while the link is on and it warns of nothing. */
export const STATUS_EVERY_MS = 6 * 60 * 60_000;
/** How often it is asked while it warns of something: a warning gone leaves the page within this time. */
export const STATUS_WARNED_MS = 60 * 60_000;
/** How often the watch looks whether `/status` is due (`tick`). */
export const STATUS_TICK_MS = 5 * 60_000;

export interface WatchOptions {
  pairs: PairStore;
  /** The signed `/status` of the service (`LinkClient.status`). */
  status: () => Promise<CallResult>;
  now?: () => number;
  /** Shows a notice; tests count them. */
  notify?: (text: string) => void;
  /** A time as the settings say it (Buba's «Date format» and «Time format»). */
  format?: (ms: number) => string;
  baseName?: (id: string) => string;
}

/** The words of a warning, for the settings row and the notice. */
export function warningText(
  w: ServiceWarning,
  format: (ms: number) => string,
  baseName = (id: string) => id,
): string {
  switch (w.kind) {
    case 'refused':
      return t('warnRefused');
    case 'silent':
      return t('warnSilent', { time: format(w.since) });
    case 'copy':
      return w.last === null ? t('warnCopy') : t('warnCopySince', { time: format(w.last) });
    case 'disk':
      return t('warnDisk');
    case 'pending-closes':
      return t('warnPendingCloses', { bases: w.bases.map(baseName).join(', ') });
    case 'upload-limited':
      return t('warnUploadLimited');
    case 'vault-binding':
      return t(w.reason === 'other' ? 'warnOtherService' : 'warnBindingUnreadable');
    case 'key': {
      const role = w.role || t('warnKeyNoRole');
      if (w.ended) return t('warnKeyEnded', { role });
      return w.ends === null
        ? t('warnKeyEnds', { role })
        : t('warnKeyEndsAt', { role, time: format(w.ends) });
    }
  }
}

/** Whether a warning comes from `/status` (then `/status` is asked again sooner). */
const fromStatus = (w: ServiceWarning): boolean => w.kind === 'copy' || w.kind === 'disk' || w.kind === 'key';

function warningHeadline(w: ServiceWarning): string {
  switch (w.kind) {
    case 'refused':
      return t('warnShortRefused');
    case 'silent':
      return t('warnShortSilent');
    case 'copy':
      return t('warnShortCopy');
    case 'disk':
      return t('warnShortDisk');
    case 'key':
      return t('warnShortKey');
    case 'pending-closes':
      return t('warnShortPendingCloses');
    case 'upload-limited':
      return t('warnUploadLimited');
    case 'vault-binding':
      return t(w.reason === 'other' ? 'warnOtherService' : 'warnBindingUnreadable');
  }
}

export class ServiceWatch {
  readonly #pairs: PairStore;
  readonly #status: () => Promise<CallResult>;
  readonly #now: () => number;
  readonly #notify: (text: string) => void;
  readonly format: (ms: number) => string;
  #baseName: (id: string) => string;
  #pendingCloses: readonly string[] = [];
  #uploadLimited = false;
  #binding: 'other' | 'unreadable' | null = null;
  #pair: string | undefined;
  readonly #listeners = new Set<() => void>();
  /** The warnings told this run, by `warningId`. */
  readonly #told = new Set<string>();
  #failingSince: number | null = null;
  #refusedSince: number | null = null;
  #answer: unknown = null;
  #askedAt: number | null = null;
  #key = '';
  #asking = false;

  constructor(options: WatchOptions) {
    this.#pairs = options.pairs;
    this.#status = options.status;
    this.#now = options.now ?? Date.now;
    this.#notify = options.notify ?? ((text) => void new Notice(text, 0));
    this.#baseName = options.baseName ?? ((id) => id);
    this.#pair = options.pairs.get()?.pair;
    this.format = options.format ?? ((ms) => formatDateTime(ms, obsidianLanguage()));
  }

  /** The warnings now. */
  warnings(): ServiceWarning[] {
    const state = this.#pairs.get();
    if (!state) return [];
    return serviceWarnings({
      now: this.#now(),
      on: state.on,
      failingSince: this.#failingSince,
      contactAt: state.contactAt,
      status: this.#answer,
      refusedSince: this.#refusedSince,
      pendingCloses: this.#pendingCloses,
      uploadLimited: this.#uploadLimited,
      vaultBinding: this.#binding,
    });
  }

  setBaseNameLookup(lookup: (id: string) => string): void {
    this.#baseName = lookup;
  }

  describe(warning: ServiceWarning): string {
    return warningText(warning, this.format, this.#baseName);
  }

  setVaultBinding(problem: 'other' | 'unreadable' | null): void {
    this.#resetPair();
    this.#binding = problem;
    this.#changed();
  }

  #resetPair(): void {
    const pair = this.#pairs.get()?.pair;
    if (pair === this.#pair) return;
    this.#pair = pair;
    this.#failingSince = null;
    this.#refusedSince = null;
    this.#answer = null;
    this.#askedAt = null;
    this.#pendingCloses = [];
    this.#uploadLimited = false;
    this.#binding = null;
    this.#told.clear();
  }

  /** The service has disconnected this device: the page says so instead of «Connected». */
  refused(): boolean {
    return this.warnings().some((w) => w.kind === 'refused');
  }

  /**
   * How a round of the exchange went: a failure starts the silence, anything else ends it; the service refusing this
   * device's pair is the warning «disconnected by the service» until a round succeeds again.
   */
  round(outcome: RoundOutcome): void {
    this.#resetPair();
    if ('pendingCloses' in outcome && Array.isArray(outcome.pendingCloses))
      this.#pendingCloses = [...new Set(outcome.pendingCloses)].sort();
    if ('uploadLimited' in outcome && typeof outcome.uploadLimited === 'boolean')
      this.#uploadLimited = outcome.uploadLimited;
    if (outcome.kind === 'fail') {
      this.#failingSince ??= this.#now();
      if (pairRefused(outcome.error, outcome.why)) this.#refusedSince ??= this.#now();
    } else {
      this.#failingSince = null;
      if (outcome.kind === 'ok') this.#refusedSince = null;
    }
    this.#changed();
  }

  /** Asks the service's `/status`; an answer not read (off, no network) keeps the last one. */
  async ask(): Promise<void> {
    this.#resetPair();
    const pair = this.#pairs.get();
    if (this.#asking || !pair?.on || this.#binding) return;
    this.#asking = true;
    this.#askedAt = this.#now();
    try {
      const answer = await this.#status();
      if (pair.pair !== this.#pairs.get()?.pair) return;
      if (answer.ok) {
        this.#answer = answer.json;
        this.#refusedSince = null;
      } else if (answer.error === 'refused' && pairRefused(answer.refusal?.error, answer.refusal?.why))
        this.#refusedSince ??= this.#now();
    } catch (error) {
      console.error('Buba: the status of the agents’ service was not read', error);
    } finally {
      this.#asking = false;
    }
    this.#changed();
  }

  /* 
                                                                                                                      
                                                                                        
   */
  async tick(): Promise<void> {
    if (this.#askedAt === null) return this.ask();
    const warned = this.warnings().some(fromStatus);
    if (this.#now() - this.#askedAt >= (warned ? STATUS_WARNED_MS : STATUS_EVERY_MS)) await this.ask();
  }

  /** The page is drawn again when what is wrong changes, not for its times. */
  key(): string {
    return warningsKey(this.warnings());
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    const warnings = this.warnings();
    // What appeared together is one notice; each warning once per run.
    const fresh = warnings.filter((w) => !this.#told.has(warningId(w)));
    for (const w of fresh) this.#told.add(warningId(w));
    if (fresh.length) this.#notify(t('warnNotice', { warning: warningHeadline(fresh[0]!) }));
    const key = warningsKey(warnings);
    if (key === this.#key) return;
    this.#key = key;
    for (const listener of [...this.#listeners]) listener();
  }
}
