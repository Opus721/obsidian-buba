import { setIcon, type App } from 'obsidian';
import { moveItem } from '../../../core/bases/order.ts';
import type { Person, PersonKind } from '../../../core/bases/people.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { t as tree } from '../../../core/i18n/dict/tree.ts';
import type { PeopleStore } from '../people.ts';
import type { BasesStore } from '../store.ts';
import type { FieldNav } from './field-extra.ts';
import { confirm } from './confirm.ts';
import { optionGrip } from './option-order.ts';
import { makeSortable } from './drag.ts';
import { addPerson } from './people-add.ts';
import { avatar, personChip } from './people.ts';
import { openPersonIcon } from './person-icon.ts';
import { renamePerson } from './person-rename.ts';
import { dropdown, menuRow, optionActions, popHeader } from './popover.ts';
import { told } from './refused.ts';

export function peopleOrderRow(
  parent: HTMLElement,
  app: App,
  people: PeopleStore,
  refused: () => boolean,
  changed: () => void,
): void {
  const row = parent.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
  setIcon(row.createSpan({ cls: 'buba-base-pop-icon' }), 'arrow-down-up');
  row.createSpan({ cls: 'buba-base-pop-label', text: t('peopleOptionOrder') });
  dropdown(app, row, {
    label: t('peopleOptionOrder'),
    value: people.orderMode,
    items: [
      { value: 'manual', label: t('groupSortManual') },
      { value: 'asc', label: tree('orderAlphabetical') },
      { value: 'desc', label: tree('orderAlphabeticalReverse') },
    ],
    onPick: (mode) => {
      if (!refused()) void told(people.setOrder(mode), 'people order').then(changed);
    },
  });
}

export function sortablePeople(
  list: HTMLElement,
  people: PeopleStore,
  ids: readonly string[],
  refused: () => boolean,
  changed: () => void,
): void {
  if (ids.length < 2) return;
  makeSortable(list, {
    item: '.buba-base-picker-row',
    handle: '.buba-base-drag',
    onDrop: (from, to) => {
      if (!list.isConnected || list.closest('.is-closing') || refused()) return;
      const live = people.list();
      if (live.length !== ids.length || live.some((person, i) => person.id !== ids[i])) return;
      void told(people.setOrder('manual', moveItem(ids, from, to)), 'people order').then(changed);
    },
  });
}

export interface PeopleDirectoryAccess {
  app: App;
  store: BasesStore;
  people: PeopleStore;
  refused: () => boolean;
}

function renderPeopleDirectory(
  el: HTMLElement,
  { app, people, refused }: PeopleDirectoryAccess,
  {
    edit,
    changed,
  }: {
    edit: (person?: Person) => void;
    changed: () => void;
  },
): void {
  const body = el.createDiv({ cls: 'buba-people-directory' });
  peopleOrderRow(body, app, people, refused, changed);
  const list = body.createDiv({ cls: 'buba-base-field-options' });
  const visible = people.list();
  for (const person of visible) {
    const row = list.createDiv({
      cls: 'buba-base-picker-row buba-base-option-control',
      attr: { 'data-person-id': person.id },
    });
    if (visible.length > 1) optionGrip(row);
    personChip(row, person.name, person.color, person.kind, 'option');
    const open = () => {
      if (!refused()) edit(person);
    };
    optionActions(row, person.name, open);
    row.addEventListener('click', open);
  }
  sortablePeople(
    list,
    people,
    visible.map((p) => p.id),
    refused,
    changed,
  );
  menuRow(body, { icon: 'user-plus', label: t('newPerson') }, () => {
    if (!refused()) edit();
  }).addClass('buba-people-add');
}

function focusPeopleDirectory(el: HTMLElement, id?: string): void {
  const entry = id
    ? [...el.querySelectorAll<HTMLElement>('[data-person-id]')].find((row) => row.dataset.personId === id)
    : undefined;
  const target =
    entry?.querySelector<HTMLElement>('button') ?? el.querySelector<HTMLElement>('.buba-people-add');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}

/** A field contributes its availability guard. The directory and editor belong to the vault. */
export function peopleDirectory(nav: FieldNav): void {
  const { db, el, prop } = nav;
  const people = db.store.people;
  if (!people) return;
  const field = db.schema(prop);
  const access = {
    app: db.app,
    store: db.store,
    people,
    refused: () => {
      const live = db.schema(prop);
      return db.structureRefused() || live.id !== field.id || live.type !== field.type || !live.people;
    },
  };
  el.createDiv({ cls: 'buba-base-pop-section', text: t('vaultPeople') });
  renderPeopleDirectory(el, access, {
    changed: nav.again,
    edit: (person) =>
      renderPersonEditor(
        el,
        access,
        {
          back() {
            nav.back();
            focusPeopleDirectory(el, person?.id);
          },
          saved: nav.again,
          place: nav.replace,
        },
        person,
      ),
  });
}

function renderPersonEditor(
  el: HTMLElement,
  access: PeopleDirectoryAccess,
  { back, saved, place }: { back: () => void; saved: () => void; place?: () => void },
  person?: Person,
): void {
  const { app, store, people } = access;
  el.empty();
  const head = popHeader(el, person?.name ?? t('newPerson'), back);
  const currentPage = () => head.isConnected && el.contains(head) && !el.closest('.is-closing');
  const refused = () => !currentPage() || access.refused();
  const row = el.createDiv({ cls: 'buba-base-field-name' });
  const name = row.createEl('input', {
    cls: 'buba-base-picker-input',
    value: person?.name ?? '',
    attr: { 'aria-label': t('personName'), placeholder: t('personName') },
  });
  let kind: PersonKind = person?.kind ?? 'person';
  if (!person?.me) {
    const line = el.createDiv({ cls: 'buba-base-pop-row buba-base-choice-row' });
    line.createSpan({ cls: 'buba-base-pop-label', text: t('personKind') });
    const pickKind = () => {
      line.querySelector('.buba-base-dropdown')?.remove();
      dropdown(app, line, {
        label: t('personKind'),
        value: kind,
        items: [
          { value: 'person', label: t('personKindPerson') },
          { value: 'agent', label: t('personKindAgent') },
        ],
        onPick: (value) => {
          kind = value;
          pickKind();
        },
      });
    };
    pickKind();
  }
  const current = () => people.list(true).find((p) => p.id === person?.id);
  if (person) {
    const iconRow = menuRow(el, { label: t('personIcon'), arrow: true }, (anchor) => {
      const p = current();
      if (!p || refused()) return;
      openPersonIcon(
        app,
        anchor,
        p,
        () => people.list(true),
        (next) => {
          const live = current();
          if (!live || refused()) return;
          void told(people.save({ ...live, glyph: next.glyph, color: next.color }), 'person').then(drawIcon);
        },
      );
    });
    function drawIcon(): void {
      const icon = iconRow.querySelector<HTMLElement>('.buba-base-pop-icon');
      const p = current();
      if (!icon || !p) return;
      icon.empty();
      avatar(icon, p.name, p.color, p.kind, 'option');
    }
    drawIcon();
  }
  let saving = false;
  const save = async (): Promise<void> => {
    const next = name.value.trim();
    if (saving || !next || refused()) return;
    saving = true;
    try {
      if (!person) {
        if (!(await addPerson(people, next, kind))) return;
      } else {
        const p = current();
        if (!p) return;
        if (next !== person.name && next !== p.name && !(await renamePerson(app, store, people, p, next)))
          return;
        const live = current();
        if (live && !live.me && kind !== person.kind && kind !== live.kind && !refused())
          await people.save({ ...live, kind });
      }
      if (currentPage()) saved();
    } finally {
      saving = false;
    }
  };
  const submit = () => void told(save(), 'person');
  menuRow(el, { icon: 'check', label: person ? t('savePerson') : t('add') }, submit);
  if (person && !person.me)
    menuRow(el, { icon: 'trash-2', label: t('delete'), danger: true }, () => {
      const p = current();
      if (!p || p.me || saving || refused()) return;
      saving = true;
      const remove = async () => {
        try {
          const live = current();
          if (!live || live.me || refused()) return;
          await people.remove(live.id);
          if (currentPage()) saved();
        } finally {
          saving = false;
        }
      };
      confirm(
        app,
        t('deletePersonNamed', { name: p.name }),
        [],
        t('delete'),
        () => void told(remove(), 'person'),
        [],
        () => {
          saving = false;
        },
      );
    });
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) submit();
  });
  place?.();
  if (!person) name.focus();
}
