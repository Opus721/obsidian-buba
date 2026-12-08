//                                                                                                                 
import type { Plugin, SettingGroupItem } from 'obsidian';
import {
  readGitHubConnectResult,
  readGitHubConnectionStatus,
  type GitHubConnectionStatus,
} from '../core/github/connection.ts';
import { newNonce } from '../core/link/sign.ts';
import { stableJson } from '../core/link/wire.ts';
import { t } from '../core/i18n/dict/bases-github.ts';
import type { LinkClient } from '../platform/bases/service/client.ts';
import type { PairState } from '../platform/bases/service/state.ts';
import type { AgentsService } from './service-settings.ts';
import { registerNestedSettingItems, settingItemsChanged } from '../platform/settings.ts';

export interface GitHubConnectionDeps {
  client: Pick<LinkClient, 'call'>;
  pair():
    | (Pick<PairState, 'origin' | 'space' | 'pair' | 'serviceKey' | 'on'> &
        Partial<Pick<PairState, 'device'>>)
    | null;
  /** Existing host external-browser action, called only after a verified same-origin setup URL. */
  openExternal(url: string): void | Promise<void>;
}
export interface GitHubConnectionView {
  status: GitHubConnectionStatus | null;
  busy: boolean;
  error: 'unpaired' | 'offline' | 'unverified' | null;
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export class GitHubConnectionSettings {
  readonly #deps: GitHubConnectionDeps;
  readonly #listeners = new Set<() => void>();
  #scope = '';
  #status: GitHubConnectionStatus | null = null;
  #error: GitHubConnectionView['error'] = null;
  #busy = false;
  #idempotency = new Map<string, string>();
  constructor(deps: GitHubConnectionDeps) {
    this.#deps = deps;
  }
  #scopeKey(): string {
    const pair = this.#deps.pair();
    return stableJson(
      pair ? [pair.origin, pair.space, pair.pair, pair.serviceKey, pair.device ?? null, pair.on] : null,
    );
  }
  view(): GitHubConnectionView {
    const pair = this.#deps.pair();
    return {
      status: this.#scope === this.#scopeKey() ? this.#status : null,
      busy: this.#busy,
      error: !pair
        ? 'unpaired'
        : !pair.on
          ? 'offline'
          : this.#scope === this.#scopeKey()
            ? this.#error
            : null,
    };
  }
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
  async #call(kind: 'status' | 'connect' | 'disconnect'): Promise<void> {
    if (this.#busy) return;
    const pair = this.#deps.pair();
    if (!pair || !pair.on) {
      this.#error = pair ? 'offline' : 'unpaired';
      this.#changed();
      return;
    }
    const scope = this.#scopeKey();
    if (this.#scope !== scope) {
      this.#status = null;
      this.#idempotency.clear();
    }
    this.#scope = scope;
    this.#busy = true;
    this.#error = null;
    this.#changed();
    try {
      const idem = this.#idempotency.get(kind) ?? newNonce();
      this.#idempotency.set(kind, idem);
      const body = kind === 'status' ? {} : { idem, human: true };
      const answer = await this.#deps.client.call(`/v1/github/${kind}`, JSON.stringify(body), 'POST', {
        retries: 0,
      });
      if (scope !== this.#scopeKey()) {
        this.#status = null;
        this.#error = 'unverified';
        return;
      }
      if (!answer.ok) {
        this.#error = answer.error === 'network' || answer.error === 'off' ? 'offline' : 'unverified';
        return;
      }
      if (!object(answer.json) || answer.json.ok !== true || answer.json.space !== pair.space) {
        this.#error = 'unverified';
        return;
      }
      if (kind === 'connect') {
        const result = readGitHubConnectResult(answer.json);
        if (!result || new URL(result.url).origin !== pair.origin) {
          this.#error = 'unverified';
          return;
        }
        // A browser launch is not a completed installation. The next status request reports the durable result.
        this.#status = {
          v: 1,
          state: 'pending',
          app: null,
          account: null,
          repositories: [],
          checkedAt: null,
        };
        await this.#deps.openExternal(result.url);
        if (scope !== this.#scopeKey()) {
          this.#status = null;
          this.#error = 'unverified';
          return;
        }
      } else {
        const status = readGitHubConnectionStatus(answer.json);
        if (!status) {
          this.#error = 'unverified';
          return;
        }
        this.#status = status;
      }
      this.#idempotency.delete(kind);
    } catch {
      this.#error = 'unverified';
    } finally {
      this.#busy = false;
      this.#changed();
    }
  }
  check(): Promise<void> {
    return this.#call('status');
  }
  connect(): Promise<void> {
    return this.#call('connect');
  }
  disconnect(): Promise<void> {
    return this.#call('disconnect');
  }
}

export function githubConnectionLabel(view: GitHubConnectionView): string {
  if (view.error)
    return t(
      view.error === 'unpaired' ? 'noService' : view.error === 'offline' ? 'offline' : 'connectionError',
    );
  const state = view.status?.state;
  if (!state) return t('never');
  return t(
    state === 'pending' ? 'pendingConnection' : state === 'no-repositories' ? 'noRepositories' : state,
  );
}

/** G7 inserts these rows into the existing agents-service settings page, and redraws on controller.onChange. */
export function githubServiceSettings(settings: GitHubConnectionSettings): SettingGroupItem[] {
  const view = settings.view();
  return [
    { name: t('title'), desc: githubConnectionLabel(view) },
    {
      name: t('account'),
      desc: [view.status?.account?.login, view.status?.app?.name].filter(Boolean).join(' / ') || t('never'),
    },
    {
      name: t('repositories'),
      desc: view.status?.repositories.map((repo) => repo.fullName).join(', ') || t('noRepositories'),
    },
    { name: t('checked'), desc: view.status?.checkedAt ?? t('never') },
    {
      name: t('connection'),
      render: (row) => {
        row.addButton((button) =>
          button
            .setButtonText(t('check'))
            .setDisabled(view.busy)
            .onClick(() => void settings.check()),
        );
        row.addButton((button) =>
          button
            .setButtonText(t('connect'))
            .setDisabled(view.busy || view.error === 'unpaired')
            .onClick(() => void settings.connect()),
        );
        row.addButton((button) =>
          button
            .setButtonText(t('disconnect'))
            .setDisabled(view.busy || !view.status || view.status.state === 'disconnected')
            .onClick(() => void settings.disconnect()),
        );
      },
    },
  ];
}

/** Ordinary settings entrypoint; construction/registration does not contact GitHub or the service. */
export function registerGithubConnectionSettings(
  plugin: Plugin,
  service: AgentsService,
): GitHubConnectionSettings {
  const settings = new GitHubConnectionSettings({
    client: service.client,
    pair: () => service.pairs.get(),
    openExternal: (url) => {
      plugin.app.workspace.containerEl.win.open(url, '_blank', 'noopener,noreferrer');
    },
  });
  plugin.register(registerNestedSettingItems(plugin, service.client, () => githubServiceSettings(settings)));
  plugin.register(settings.onChange(() => settingItemsChanged(plugin)));
  return settings;
}
