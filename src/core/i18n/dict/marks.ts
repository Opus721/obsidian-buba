//                                                                                                          
import { translator, type Dictionary } from '../index.ts';

const en = {
  mark: 'Mark',
  markNone: 'No mark',
  markRed: 'Red',
  markOrange: 'Orange',
  markYellow: 'Yellow',
  markGreen: 'Green',
  markBlue: 'Blue',
  markPurple: 'Purple',
  markGrey: 'Grey',
  markSet: 'Mark {{name}}',
  markChoose: 'Set a mark',
  markTake: 'Take the mark off',
  markComment: 'Comment',
  markOpenThreads: '{{count}} messages in open discussions',
  markFailed: 'Mark not set',
  sortByMark: 'By mark',
  filterComments: 'Comments',
  filterOpenThreads: 'Open discussions',
  filterRating: 'Rating',
  ratingNone: 'No rating',
  filterTags: 'Tags',
  tagsNone: 'No tags',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    mark: 'Отметка',
    markNone: 'Без отметки',
    markRed: 'Красный',
    markOrange: 'Оранжевый',
    markYellow: 'Жёлтый',
    markGreen: 'Зелёный',
    markBlue: 'Синий',
    markPurple: 'Фиолетовый',
    markGrey: 'Серый',
    markSet: 'Отметка «{{name}}»',
    markChoose: 'Поставить отметку',
    markTake: 'Снять отметку',
    markComment: 'Комментировать',
    markOpenThreads: 'Сообщений в открытых обсуждениях: {{count}}',
    markFailed: 'Отметка не поставлена',
    sortByMark: 'По отметке',
    filterComments: 'Комментарии',
    filterOpenThreads: 'Есть открытые обсуждения',
    filterRating: 'Рейтинг',
    ratingNone: 'Без рейтинга',
    filterTags: 'Метки',
    tagsNone: 'Без меток',
  },
};

export const t = translator(strings);
