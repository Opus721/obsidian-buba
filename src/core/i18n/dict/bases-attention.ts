//                                                                                                                  
// the core and the interface.
import { translator, type Dictionary } from '../index.ts';

const en = {
  rollupOpenOnly: 'Only open rows',
  rollupOpenOnlyHint: 'Rows whose status is in «{group}» — done or cancelled — are not counted.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    rollupOpenOnly: 'Только открытые строки',
    rollupOpenOnlyHint: 'Строки со статусом из группы «{group}» — выполненные и отменённые — не считаются.',
  },
};

export const t = translator(strings);
