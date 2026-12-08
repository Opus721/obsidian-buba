// Presentation controls belong to the relation field, independently of its links.
import { translator, type Dictionary } from '../index.ts';
const en = {
  presentation: 'Show on row pages',
  inView: 'Show in this view',
  names: 'Names',
  iconCount: 'Icon and count',
  chips: 'Chips',
  count: 'Count',
  list: 'List',
  all: 'All {count}',
  empty: 'No linked rows',
  unavailable: 'Linked rows are unavailable.',
  unavailableRow: 'Unavailable row',
  openAll: 'Show all {count} linked rows',
};
export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    presentation: 'Вид на странице записи',
    inView: 'Отображение в этом виде',
    names: 'Названия',
    iconCount: 'Значок и количество',
    chips: 'Фишки',
    count: 'Счётчик',
    list: 'Список',
    all: 'Все {count}',
    empty: 'Нет связанных записей',
    unavailable: 'Связанные записи недоступны.',
    unavailableRow: 'Недоступная запись',
    openAll: 'Показать все связанные записи: {count}',
  },
};
export const t = translator(strings);
