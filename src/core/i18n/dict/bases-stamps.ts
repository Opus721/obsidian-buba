// Labels of the read-only fields «Created» and «Last edited» (G22). Shared by the core and the interface.
import { translator, type Dictionary } from '../index.ts';

const en = {
  typeCreated: 'Created time',
  typeEdited: 'Last edited time',
  stampNotEdited: '«{name}» is set by Buba itself: it cannot be changed.',
  stampOnlyOne: 'The base has «{name}» already.',
  stampHint: 'Set by Buba itself when a row is made or changed: in a cell, on its page, by an agent.',
  stampTypeFixed: 'The type of this property does not change.',
  stampDeleteText:
    'The property leaves the base. The times stay in the rows: add «{type}» again and it shows them as before.',
  stampDeleteButton: 'Delete',
  stampDeleted: 'Property «{name}» deleted; the times in the rows are kept',
  stampOnlyEmpty: '«{name}» holds values: they do not turn into times. Add «{type}» as a new property.',
  stampOnlyPlain:
    '«{name}» has options, links or a formula set up: they would be lost. Add «{type}» as a new property.',
  stampMade: '«{name}» is «{type}» now.',
  backupStamps: 'Time stamps Sync wrote twice into rows of «{base}»',
  holdWhatStamps: 'the repair of time stamps Sync wrote twice into rows',
  rowRepairedNames:
    'Sync merged a row into a form that could not be read — «{kept}» kept, the name before, «{other}», is among its aliases; to undo: «Restore bases data from a copy»',
  rowsRepaired: {
    one: 'Sync merged {count} row into a form that could not be read — fixed, the text before: «Restore bases data from a copy»',
    other:
      'Sync merged {count} rows into a form that could not be read — fixed, the text before: «Restore bases data from a copy»',
  },
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    typeCreated: 'Создано',
    typeEdited: 'Изменено',
    stampNotEdited: '«{name}» Буба ставит сама: его нельзя изменить.',
    stampOnlyOne: 'В базе уже есть «{name}».',
    stampHint:
      'Буба ставит сама, когда строку создают или меняют: в ячейке, на её странице, командой агента.',
    stampTypeFixed: 'Тип этого свойства не меняется.',
    stampDeleteText:
      'Свойство уйдёт из базы. Время останется в строках: добавьте «{type}» снова — и оно покажет его как раньше.',
    stampDeleteButton: 'Удалить',
    stampDeleted: 'Свойство «{name}» удалено; время в строках сохранено',
    stampOnlyEmpty: 'В «{name}» есть значения: они не станут временем. Добавьте «{type}» новым свойством.',
    stampOnlyPlain:
      'В «{name}» настроены варианты, связь или формула: они пропали бы. Добавьте «{type}» новым свойством.',
    stampMade: '«{name}» теперь «{type}».',
    backupStamps: 'Отметки времени, которые Sync записал дважды в строки «{base}»',
    holdWhatStamps: 'починка отметок времени, которые Sync записал в строки дважды',
    rowRepairedNames:
      'Синхронизация склеила строку: оставлено «{kept}», прежнее имя «{other}» — в псевдонимах; вернуть — командой «Вернуть данные Баз из копии»',
    rowsRepaired: {
      one: 'Синхронизация склеила {count} строку — исправлено, прежний вид — командой «Вернуть данные Баз из копии»',
      few: 'Синхронизация склеила {count} строки — исправлено, прежний вид — командой «Вернуть данные Баз из копии»',
      many: 'Синхронизация склеила {count} строк — исправлено, прежний вид — командой «Вернуть данные Баз из копии»',
      other:
        'Синхронизация склеила {count} строки — исправлено, прежний вид — командой «Вернуть данные Баз из копии»',
    },
  },
};

export const t = translator(strings);
