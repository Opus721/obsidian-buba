import { translator, type Dictionary } from '../index.ts';

const en = {
  createIn: 'Create in…',
  chooseBase: 'Choose database',
  baseRoot: 'Top level',
  newTask: 'New task',
  taskTitle: 'Task title',
  discardDraft: 'Discard this draft?',
  discard: 'Discard',
  returnToDraft: 'Return',
  templateFrom: 'Template: {name}',
  finishCreating: 'Finish creating',
  templateUnreadable: 'Could not read the template text',
  noWritableSource: 'None of the selected databases can create a task assigned to you',
  selectionChanged: 'A selection in “{field}” is no longer available. Choose a current value.',
  savedReturnFailed: 'Task saved. Could not show it in the original view: {error}',
  sourceChanged: 'The destination’s properties changed. Review the form before creating the task.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    createIn: 'Создать в…',
    chooseBase: 'Выбрать базу',
    baseRoot: 'Корень',
    newTask: 'Новая задача',
    taskTitle: 'Название задачи',
    discardDraft: 'Отбросить черновик?',
    discard: 'Отбросить',
    returnToDraft: 'Вернуться',
    templateFrom: 'Шаблон «{name}»',
    finishCreating: 'Завершить создание',
    templateUnreadable: 'Не удалось прочитать текст шаблона',
    noWritableSource: 'В выбранных базах нельзя создать задачу с назначением на себя',
    selectionChanged: 'Выбранное значение поля «{field}» больше недоступно. Выберите актуальное значение.',
    savedReturnFailed: 'Задача сохранена. Не удалось показать её в исходном виде: {error}',
    sourceChanged: 'Свойства базы изменились. Проверьте форму перед созданием задачи.',
  },
};

export const t = translator(strings);
