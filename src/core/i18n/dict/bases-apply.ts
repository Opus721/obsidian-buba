//                                                                                                                  
// progress, the question to a person before a large set, the label of the copy made before page texts change.
import { translator, type Dictionary } from '../index.ts';

const en = {
  applyProgress: 'Applying the agents’ changes: {done} / {total}',
  applyConfirmTitle: 'Apply the agents’ changes?',
  applyConfirmText: {
    one: 'The agents’ service sent {count} change within an hour. Buba applies that many only after you say so; a yes holds for an hour.',
    other:
      'The agents’ service sent {count} changes within an hour. Buba applies that many only after you say so; a yes holds for an hour.',
  },
  applyConfirmLater: 'If you cancel, Buba waits an hour before asking again.',
  applyConfirmButton: 'Apply',
  applyBackupText: 'Page texts changed by the agents through the service',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    applyProgress: 'Вносятся правки агентов: {done} / {total}',
    applyConfirmTitle: 'Внести правки агентов?',
    applyConfirmText: {
      one: 'За час служба агентов прислала {count} правку. Столько Буба вносит только с вашего согласия; согласие действует час.',
      few: 'За час служба агентов прислала {count} правки. Столько Буба вносит только с вашего согласия; согласие действует час.',
      many: 'За час служба агентов прислала {count} правок. Столько Буба вносит только с вашего согласия; согласие действует час.',
      other:
        'За час служба агентов прислала {count} правки. Столько Буба вносит только с вашего согласия; согласие действует час.',
    },
    applyConfirmLater: 'При отмене Буба отложит правки и спросит снова через час.',
    applyConfirmButton: 'Внести',
    applyBackupText: 'Тексты страниц, изменённые агентами через службу',
  },
};

export const t = translator(strings);
