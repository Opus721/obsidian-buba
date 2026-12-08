import { translator, type Dictionary } from '../index.ts';

const en = {
  title: 'Task sources',
  source: 'Source',
  search: 'Search by name or path',
  all: 'All databases',
  selected: 'Selected ({count})',
  noSources: 'No available databases',
  noMatches: 'No matching databases',
  noneSelected: 'No selected databases',
  remove: 'Remove {name}',
  root: 'Top level',
  unavailable: 'Unavailable database',
  save: 'Save',
  saveFailed: 'Could not save task sources',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    title: 'Источники задач',
    source: 'Источник',
    search: 'Поиск по названию или пути',
    all: 'Все базы',
    selected: 'Выбрано ({count})',
    noSources: 'Нет доступных баз',
    noMatches: 'Базы не найдены',
    noneSelected: 'Нет выбранных баз',
    remove: 'Убрать {name}',
    root: 'Верхний уровень',
    unavailable: 'Недоступная база',
    save: 'Сохранить',
    saveFailed: 'Не удалось сохранить источники задач',
  },
};

export const t = translator(strings);
