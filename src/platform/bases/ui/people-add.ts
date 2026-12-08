// Adding a person to the vault's list (D-4): from the field's picker («+ New person») and from Settings → Buba →
// Bases → People. A name already in the list is not added twice: values are names.
import { Modal, Notice, type App } from 'obsidian';
import type { Person, PersonKind } from '../../../core/bases/people.ts';
import { t } from '../../../core/i18n/dict/bases.ts';
import { dropdown } from './popover.ts';
import type { PeopleStore } from '../people.ts';
import { told } from './refused.ts';
import { markBubaModal } from '../../ui/buba-modal.ts';

/** Adds a person or an agent; `null` when the name is empty or taken (a notice says which). */
export async function addPerson(
  people: PeopleStore,
  name: string,
  kind: PersonKind = 'person',
): Promise<Person | null> {
  const clean = name.trim();
  if (!clean) return null;
  if (people.find(clean)) {
    new Notice(t('personTaken', { name: clean }));
    return null;
  }
  const [made] = await people.ensure([{ name: clean, kind }]);
  return made ?? null;
}

/** «New person»: a name and whether it is a person or an agent. */
class NewPersonModal extends Modal {
  readonly #done: (name: string, kind: PersonKind) => void;

  constructor(app: App, done: (name: string, kind: PersonKind) => void) {
    super(app);
    markBubaModal(this);
    this.#done = done;
  }

  override onOpen(): void {
    this.setTitle(t('newPerson'));
    //                                                                                                       
    //                                                                          
    this.modalEl.addClass('buba-person-modal');
    let kind: PersonKind = 'person';
    const form = this.contentEl.createDiv({ cls: 'buba-person-form' });
    form.createEl('label', {
      cls: 'buba-person-label',
      text: t('personName'),
      attr: { for: 'buba-person-name' },
    });
    const name = form.createEl('input', {
      cls: 'buba-person-input',
      attr: { id: 'buba-person-name', type: 'text', spellcheck: 'false' },
    });
    const submit = () => {
      if (!name.value.trim()) return;
      this.close();
      this.#done(name.value, kind);
    };
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) submit();
    });
    window.setTimeout(() => name.focus(), 30);
    form.createSpan({ cls: 'buba-person-label', text: t('personKind') });
    //                                                             
    const kindBox = form.createDiv({ cls: 'buba-person-kind' });
    const pickKind = (): void => {
      kindBox.empty();
      dropdown(this.app, kindBox, {
        label: t('personKind'),
        items: [
          { value: 'person', label: t('personKindPerson') },
          { value: 'agent', label: t('personKindAgent') },
        ],
        value: kind,
        onPick: (v) => {
          kind = v;
          pickKind();
        },
      });
    };
    pickKind();
    const foot = this.contentEl.createDiv({ cls: 'modal-button-container' });
    foot.createEl('button', { cls: 'mod-cta', text: t('add') }).addEventListener('click', submit);
  }
}

export function askNewPerson(
  app: App,
  people: PeopleStore,
  done?: (p: Person) => void,
  refused?: () => boolean,
): void {
  new NewPersonModal(app, (name, kind) => {
    if (!refused?.())
      void told(
        addPerson(people, name, kind).then((p) => p && done?.(p)),
        'person',
      );
  }).open();
}
