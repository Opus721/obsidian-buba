//                                                                                                           
// core/bases/quick-add.ts while it is typed, the recognised date, priority and project shown under it, Enter
// makes the row. Opened by the command and by the «Create in one line» action under «New».
import { Modal, Notice, Platform, Scope, setIcon, type App, type TFile } from 'obsidian';
import { templateBase } from '../core/bases/base.ts';
import { civilToday } from '../core/bases/dates.ts';
import { civilText } from '../core/bases/days.ts';
import { noteKey, type FieldSchema } from '../core/bases/fields.ts';
import {
  hashAt,
  parseQuickAdd,
  projectsByStart,
  type QuickProject,
  type QuickTask,
} from '../core/bases/quick-add.ts';
import { initialRowTitle } from '../core/bases/row-creation.ts';
import { priorityLabel } from '../core/bases/status.ts';
import { t } from '../core/i18n/dict/bases.ts';
import { defaultTemplate, rowFromTemplate } from '../platform/bases/row-templates.ts';
import { historyOf } from '../platform/bases/ui/history.ts';
import type { BasesStore } from '../platform/bases/store.ts';
import { showDate } from '../platform/bases/ui/cells.ts';
import type { Db } from '../platform/bases/ui/db.ts';
import { priorityMark } from '../platform/bases/ui/status-cell.ts';
import './quick-add.css';
import { markBubaModal } from '../platform/ui/buba-modal.ts';
import { createLine } from '../platform/ui/create-line.ts';

/** The fields quick add fills in a tasks base: the due date, the priority and the link to a project. */
interface QuickFields {
  due?: FieldSchema;
  priority?: FieldSchema;
  project?: FieldSchema;
  projectBase?: string;
}

function quickFields(store: BasesStore, db: Db): QuickFields {
  const fields = store.fields(db.baseId);
  const repeatDate = fields.find((f) => f.type === 'repeat')?.dateField;
  const due =
    fields.find((f) => f.type === 'date' && f.prop === repeatDate) ?? fields.find((f) => f.type === 'date');
  const priority = fields.find((f) => f.type === 'priority');
  // The project: a link of this base's own to a base made as "Projects", else its first link to one row.
  const forward = fields.filter((f) => f.type === 'relation' && !f.reverseOf && f.target);
  const project =
    forward.find((f) => store.base(f.target!)?.template === 'projects') ??
    forward.find((f) => f.limit === 'one');
  return { due, priority, project, projectBase: project?.target };
}

/** Suggestions listed at most under the line after `#`. */
const SUGGEST_MAX = 6;

/** The values of a new row from a parsed line, by note key. */
function rowValues(db: Db, q: QuickFields, task: QuickTask): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const key = (f?: FieldSchema) => (f ? noteKey(f.prop) : null);
  const dueKey = key(q.due);
  if (dueKey && task.due) values[dueKey] = civilText(task.due);
  const priorityKey = key(q.priority);
  if (priorityKey && task.priority) values[priorityKey] = task.priority;
  const projectKey = key(q.project);
  const row = task.project ? db.app.vault.getFileByPath(task.project.id) : null;
  if (projectKey && row) {
    const link = db.rowLink(row);
    values[projectKey] = q.project!.limit === 'one' ? link : [link];
  }
  return values;
}

export class QuickAddModal extends Modal {
  readonly #db: Db;
  readonly #fields: QuickFields;
  readonly #projects: QuickProject[];
  readonly #made: (file: TFile) => void;
  readonly #preset: Record<string, unknown>;
  #busy = false;
  #literalDate = '';
  /** Esc while the project suggestions are open: closes them only, over the window's own Esc (R7-11). */
  #suggestScope: Scope | null = null;

  /** `preset` — values the row gets besides the line's (a view's filter: the project of a project page). */
  constructor(
    app: App,
    store: BasesStore,
    db: Db,
    made: (file: TFile) => void,
    preset: Record<string, unknown> = {},
  ) {
    super(app);
    markBubaModal(this);
    this.#db = db;
    this.#fields = quickFields(store, db);
    const base = this.#fields.projectBase;
    this.#projects = base
      ? db
          .rowsOf(base)
          .map((f) => ({ id: f.path, title: db.title(f) }))
          .filter((p) => p.title.trim())
      : [];
    this.#made = made;
    this.#preset = preset;
    this.modalEl.addClass('buba-quick-add');
  }

  override onOpen(): void {
    this.setTitle(t('quickAddTitle', { base: this.#db.baseName() }));
    const { input, button } = createLine(
      this.contentEl,
      t('quickAddCreate'),
      t(Platform.isPhone ? 'quickAddPlaceholderPhone' : 'quickAddPlaceholder'),
      () => void this.#create(input.value),
    );
    input.addClass('buba-quick-add-input');
    const suggest = this.contentEl.createDiv({ cls: 'buba-quick-add-suggest' });
    const preview = this.contentEl.createDiv({ cls: 'buba-quick-add-preview' });
    // After `#`: the projects whose title or a word of it starts with what is typed (review 6, T4). Arrows pick
    // one, Enter or Tab puts its whole title in the line; a click does the same.
    let options: QuickProject[] = [];
    let active = -1;
    // Esc closed the suggestions: they stay closed until the line or the caret changes, as Obsidian's.
    let dismissed = false;
    const scope = new Scope(this.scope);
    scope.register([], 'Escape', () => {
      dismissed = true;
      drawSuggest();
      return false;
    });
    const holdEsc = (on: boolean) => {
      if (on === !!this.#suggestScope) return;
      if (on) this.app.keymap.pushScope(scope);
      else this.app.keymap.popScope(scope);
      this.#suggestScope = on ? scope : null;
    };
    const choose = (p: QuickProject) => {
      const at = hashAt(input.value, input.selectionStart ?? input.value.length);
      if (!at) return;
      const head = `${input.value.slice(0, at.start)}#${p.title.trim()} `;
      input.value = head + input.value.slice(at.end).replace(/^\s+/, '');
      input.setSelectionRange(head.length, head.length);
      input.focus();
      draw();
    };
    const drawSuggest = () => {
      suggest.empty();
      const at = this.#projects.length
        ? hashAt(input.value, input.selectionStart ?? input.value.length)
        : null;
      options = at && !dismissed ? projectsByStart(at.word, this.#projects).slice(0, SUGGEST_MAX) : [];
      // The full title typed already: nothing to suggest.
      if (
        at &&
        options.length === 1 &&
        options[0]!.title.trim().toLocaleLowerCase() === at.word.toLocaleLowerCase()
      )
        options = [];
      active = Math.min(active, options.length - 1);
      suggest.toggle(options.length > 0);
      holdEsc(options.length > 0);
      options.forEach((p, i) => {
        const row = suggest.createDiv({
          cls: 'buba-quick-add-option buba-menu-option-lines' + (i === active ? ' is-selected' : ''),
        });
        setIcon(row.createSpan({ cls: 'buba-quick-add-chip-icon buba-menu-option-icon' }), 'box');
        row.createSpan({ cls: 'buba-menu-option-title', text: p.title });
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(p);
        });
      });
    };
    const draw = () => {
      drawSuggest();
      const task = this.#parse(input.value);
      this.#preview(preview, task, () => {
        const token = task.tokens.find((t) => t.kind === 'date');
        if (token) this.#literalDate = input.value.slice(token.start, token.end);
        input.focus();
        draw();
      });
      button.disabled = !input.value.trim() || this.#busy;
    };
    input.addEventListener('input', () => {
      active = -1;
      dismissed = false;
      draw();
    });
    input.addEventListener('click', () => {
      dismissed = false;
      drawSuggest();
    });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        drawSuggest();
        return;
      }
      if (options.length && (e.key === 'Tab' || (e.key === 'Enter' && active >= 0))) {
        e.preventDefault();
        choose(options[Math.max(active, 0)]!);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.#create(input.value);
      }
    });
    draw();
    window.setTimeout(() => input.focus(), 0);
  }

  override onClose(): void {
    if (this.#suggestScope) this.app.keymap.popScope(this.#suggestScope);
    this.#suggestScope = null;
  }

  #parse(text: string): QuickTask {
    return parseQuickAdd(text, civilToday(), this.#projects, this.#fields.due ? this.#literalDate : true);
  }

  #preview(el: HTMLElement, task: QuickTask, keepDate: () => void): void {
    el.empty();
    const chips = el.createDiv({ cls: 'buba-quick-add-chips' });
    const chip = (icon: string | null, text: string, label: string, action?: () => void) => {
      const c = chips.createEl(action ? 'button' : 'span', {
        cls: 'buba-quick-add-chip',
        attr: { 'aria-label': label },
      });
      if (action) {
        c.title = label;
        c.addEventListener('click', action);
      }
      if (icon) setIcon(c.createSpan({ cls: 'buba-quick-add-chip-icon' }), icon);
      c.createSpan({ text });
      return c;
    };
    const f = this.#fields;
    if (task.due && f.due)
      chip(
        'calendar',
        showDate(f.due, civilText(task.due)),
        t('qaKeepDate', { text: showDate(f.due, civilText(task.due)) }),
        keepDate,
      );
    if (task.priority && f.priority) {
      const c = chip(null, priorityLabel(task.priority), this.#db.labelOf(f.priority));
      priorityMark(c, task.priority).addClass('buba-quick-add-chip-icon');
      c.prepend(c.lastElementChild!);
    }
    if (task.project && f.project) chip('box', task.project.title, this.#db.labelOf(f.project));
    // A #word that names no project stays in the title: said, so a typo is seen (review 6, T4).
    else if (task.unknownProject && f.project && this.#projects.length) {
      const word = task.unknownProject.slice(1).replace(/[.,;:!?]+$/, '');
      if (!projectsByStart(word, this.#projects).length)
        chip(
          'alert-circle',
          t('quickAddNoProject', { word: task.unknownProject }),
          this.#db.labelOf(f.project),
        ).addClass('mod-warning');
    }
    el.toggle(chips.children.length > 0);
  }

  async #create(text: string): Promise<void> {
    if (this.#busy) return;
    const task = this.#parse(text);
    if (!task.title && !task.due && !task.priority && !task.project) return;
    this.#busy = true;
    try {
      const values = { ...this.#preset, ...rowValues(this.#db, this.#fields, task) };
      const { store, baseId } = this.#db;
      const template = defaultTemplate(this.app, store, baseId);
      const title = initialRowTitle(task.title, this.#preset.title, template?.name);
      const file = await historyOf(store).batch(async (step) => {
        const made = template
          ? await rowFromTemplate(this.app, store, template, title, values)
          : await this.#db.createRow(title, values);
        step.record({ kind: 'create', app: this.app, store, file: made });
        return made;
      });
      new Notice(t('quickAddDone', { title }));
      this.close();
      this.#made(file);
    } catch (e) {
      new Notice(t('newRowFailed', { error: String(e) }));
    } finally {
      this.#busy = false;
    }
  }
}

/** The base quick add writes to from the command: the oldest base made as "Tasks". */
export function tasksBaseId(store: BasesStore): string | null {
  return templateBase(store.bases(), 'tasks')?.id ?? null;
}
