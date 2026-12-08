// Labels of the keyboard of a table and list view (G20): what Ctrl+C, Ctrl+V and Delete over cells say. Shared by
// the core and the interface.
import { translator, type Dictionary } from '../index.ts';

const en = {
  pasteTooManyRows: {
    one: 'Not pasted: {count} row, at most {max} at once.',
    other: 'Not pasted: {count} rows, at most {max} at once.',
  },
  pasteTooLong: {
    one: 'Not pasted: a value of {count} character, at most {max}.',
    other: 'Not pasted: a value of {count} characters, at most {max}.',
  },
  pasted: { one: '{count} cell pasted.', other: '{count} cells pasted.' },
  pasteReadOnly: {
    one: '{count} cell left out: its column is not edited.',
    other: '{count} cells left out: their columns are not edited.',
  },
  pasteNotFit: {
    one: '{count} value did not fit its column.',
    other: '{count} values did not fit their columns.',
  },
  pasteCut: {
    one: '{count} cell did not fit: a paste makes no new rows or columns.',
    other: '{count} cells did not fit: a paste makes no new rows or columns.',
  },
  pasteNewOptions: {
    one: '{count} new option added; Undo does not take it away.',
    other: '{count} new options added; Undo does not take them away.',
  },
  pasteNothing: 'Nothing pasted: these cells are not edited.',
  pasteProgress: 'Pasting: {done} of {total}',
  cellsCleared: { one: '{count} cell cleared.', other: '{count} cells cleared.' },
  copyCut: 'The first {max} rows copied of {total}.',
  clipboardFailed: 'The clipboard did not answer: {error}',
  pasteChanged: 'Paste stopped. Check the destination cells and try again.',
  pasteRunning: 'A paste is still being written: wait for it to end.',
  pasteUndone: {
    one: 'The pasted values are taken back; {count} option it added stays in its field.',
    other: 'The pasted values are taken back; {count} options it added stay in their fields.',
  },
  undoProgress: 'Undoing: {done} of {total}',
  redoProgress: 'Redoing: {done} of {total}',
  /*                                                                                                   */
  wordFalse: 'false',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    pasteTooManyRows: {
      one: 'Не вставлено: {count} строка, за раз — не больше {max}.',
      few: 'Не вставлено: {count} строки, за раз — не больше {max}.',
      many: 'Не вставлено: {count} строк, за раз — не больше {max}.',
      other: 'Не вставлено: {count} строки, за раз — не больше {max}.',
    },
    pasteTooLong: {
      one: 'Не вставлено: значение длиной {count} знак, можно не больше {max}.',
      few: 'Не вставлено: значение длиной {count} знака, можно не больше {max}.',
      many: 'Не вставлено: значение длиной {count} знаков, можно не больше {max}.',
      other: 'Не вставлено: значение длиной {count} знака, можно не больше {max}.',
    },
    pasted: {
      one: 'Вставлена {count} ячейка.',
      few: 'Вставлены {count} ячейки.',
      many: 'Вставлено {count} ячеек.',
      other: 'Вставлено {count} ячейки.',
    },
    pasteReadOnly: {
      one: '{count} ячейка пропущена: её столбец не правится.',
      few: '{count} ячейки пропущены: их столбцы не правятся.',
      many: '{count} ячеек пропущено: их столбцы не правятся.',
      other: '{count} ячейки пропущено: их столбцы не правятся.',
    },
    pasteNotFit: {
      one: '{count} значение не подошло своему столбцу.',
      few: '{count} значения не подошли своим столбцам.',
      many: '{count} значений не подошли своим столбцам.',
      other: '{count} значения не подошли своим столбцам.',
    },
    pasteCut: {
      one: '{count} ячейка не поместилась: вставка не добавляет строк и столбцов.',
      few: '{count} ячейки не поместились: вставка не добавляет строк и столбцов.',
      many: '{count} ячеек не поместились: вставка не добавляет строк и столбцов.',
      other: '{count} ячейки не поместились: вставка не добавляет строк и столбцов.',
    },
    pasteNewOptions: {
      one: 'Добавлен {count} новый вариант; «Отменить» его не убирает.',
      few: 'Добавлены {count} новых варианта; «Отменить» их не убирает.',
      many: 'Добавлено {count} новых вариантов; «Отменить» их не убирает.',
      other: 'Добавлено {count} новых варианта; «Отменить» их не убирает.',
    },
    pasteNothing: 'Ничего не вставлено: эти ячейки не правятся.',
    pasteProgress: 'Вставка: {done} из {total}',
    cellsCleared: {
      one: 'Очищена {count} ячейка.',
      few: 'Очищены {count} ячейки.',
      many: 'Очищено {count} ячеек.',
      other: 'Очищено {count} ячейки.',
    },
    copyCut: 'Скопированы первые {max} строк из {total}.',
    clipboardFailed: 'Буфер обмена не ответил: {error}',
    pasteChanged: 'Вставка остановлена. Проверьте ячейки назначения и попробуйте снова.',
    pasteRunning: 'Вставка ещё записывается: дождитесь её конца.',
    pasteUndone: {
      one: 'Вставленные значения отменены; {count} добавленный вариант остался в поле.',
      few: 'Вставленные значения отменены; {count} добавленных варианта остались в полях.',
      many: 'Вставленные значения отменены; {count} добавленных вариантов остались в полях.',
      other: 'Вставленные значения отменены; {count} добавленного варианта остались в полях.',
    },
    undoProgress: 'Отмена: {done} из {total}',
    redoProgress: 'Повтор: {done} из {total}',
    wordFalse: 'ложь',
  },
};

export const t = translator(strings);
