// A stage's tasks stay inside its ordinary row page, using the same virtual list and rows as task screens.
import { Platform } from 'obsidian';
import { LINKED_PREVIEW } from '../core/bases/linked-rows.ts';
import { t as trel } from '../core/i18n/dict/bases-relations.ts';
import { textButton } from '../platform/ui/text-button.ts';
import { ItemHeights } from '../core/bases/virtual.ts';
import { t } from '../core/i18n/dict/bases-milestones.ts';
import type { MilestoneTaskItem, MilestoneTasksSnapshot } from '../platform/bases/milestone-contract.ts';
import { VirtualList } from '../platform/bases/ui/virtual-list.ts';
import { sectionTitle } from '../platform/ui/section-title.ts';
import './screens.css';

export interface MilestoneTaskListOptions {
  row(item: MilestoneTaskItem): HTMLElement;
  version(item: MilestoneTaskItem): string;
  columns?(items: readonly MilestoneTaskItem[]): void;
  all?(anchor: HTMLElement): void;
}

export class MilestoneTaskList {
  readonly #host: HTMLElement;
  readonly #heading: HTMLElement;
  readonly #message: HTMLElement;
  readonly #more: HTMLElement;
  readonly #list: VirtualList;
  readonly #options: MilestoneTaskListOptions;
  readonly #resize: ResizeObserver;
  readonly #update: () => void;

  constructor(host: HTMLElement, options: MilestoneTaskListOptions) {
    this.#host = host;
    this.#options = options;
    this.#heading = sectionTitle(host, t('tasks'), 'buba-milestone-tasks-title');
    this.#message = host.createDiv({ cls: 'buba-base-pop-hint' });
    this.#list = new VirtualList(host.createDiv());
    this.#more = host.createDiv();
    this.#update = () => this.#list.update(0, host.win.innerHeight);
    host.ownerDocument.addEventListener('scroll', this.#update, true);
    this.#resize = new (host.win as Window & typeof window).ResizeObserver(this.#update);
    this.#resize.observe(host);
  }

  render(snapshot: MilestoneTasksSnapshot): void {
    this.#heading.setText(t('tasks'));
    this.#more.empty();
    if (snapshot.kind === 'held') {
      this.#message.setText(t('unavailable'));
      this.#message.hidden = false;
      this.#list.clear();
      return;
    }
    this.#heading.createSpan({ cls: 'buba-screen-group-count', text: String(snapshot.counts.total) });
    this.#message.hidden = snapshot.items.length > 0;
    this.#message.setText(snapshot.items.length ? '' : t('noTasks'));
    this.#options.columns?.(snapshot.items);
    const items = snapshot.items.slice(0, LINKED_PREVIEW);
    if (snapshot.items.length > LINKED_PREVIEW && this.#options.all) {
      const button = textButton(
        this.#more,
        trel('all', { count: snapshot.items.length }),
        'quiet',
        {
          onClick: (event) => {
            event.stopPropagation();
            this.#options.all?.(button);
          },
        },
        'buba-linked-all',
      );
      button.setAttr('aria-label', trel('openAll', { count: snapshot.items.length }));
    }
    this.#list.set({
      //                                                                                    
      heights: new ItemHeights(items.map(() => (Platform.isPhone ? 44 : 32))),
      key: (i) => JSON.stringify([items[i]!.ref.baseId, items[i]!.ref.rowId]),
      version: (i) => this.#options.version(items[i]!),
      render: (i) => this.#options.row(items[i]!),
    });
    this.#update();
  }

  destroy(): void {
    this.#resize.disconnect();
    this.#host.ownerDocument.removeEventListener('scroll', this.#update, true);
    this.#list.clear();
    this.#host.empty();
  }
}
