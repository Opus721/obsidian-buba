// Labels of the platform, storage and entry point: src/main.ts, src/assets/index.ts,
// src/platform (except canvas-*), src/core/storage. Agent command answers (src/cli,
// src/core/cli) and the log are in English in code, without a dictionary.
import { translator, type Dictionary } from '../index.ts';

const en = {
  galleryTitle: 'Element gallery',
  galleryIconButton: 'Icon button',
  galleryLooks: 'At rest · small · medium · filled · disabled',
  gallerySectionTitle: 'Section title',
  gallerySample: 'Properties',
  galleryColorDot: 'Colour dot',
  galleryFold: 'Folding',
  galleryFoldItem: 'Item {n}',
  galleryText: 'Text: main · quiet · faint',
  galleryTextMain: 'Name',
  galleryTextQuiet: 'Value',
  galleryTextFaint: 'Empty',
  galleryButtons: 'Buttons with text',
  galleryButtonMain: 'Create',
  galleryButtonNormal: 'Duplicate',
  galleryButtonQuiet: 'Cancel',
  galleryButtonAdd: 'New',
  galleryTitles: 'Titles: section and group',
  galleryGroupSample: 'What it shows',
  galleryGroupAction: 'Hide all',
  galleryMenu: 'Menu row and window head',
  galleryMenuTitle: 'View settings',
  galleryMenuLayout: 'Layout',
  galleryMenuLayoutValue: 'List',
  galleryMenuSize: 'Size',
  galleryMenuChosen: 'Chosen',
  galleryMenuOther: 'Other',
  galleryMenuAdd: 'New property',
  gallerySegmented: 'Switch of two',
  gallerySegmentOne: 'Simple',
  gallerySegmentTwo: 'Tabs',
  galleryTabs: 'Tabs',
  galleryTabActive: 'Active',
  galleryTabOther: 'Done',
  galleryPlate: 'Plate',
  galleryPriority: 'Priority: urgent · high · medium · low · none',
  galleryFoldMarks: 'Fold mark: open · folded',
  galleryPalette: 'Palette: the top row',
  uiBack: 'Back',
  uiClose: 'Close',
  commandOpen: 'Open',
  commandAllFiles: 'All files',
  openInBuba: 'Open in Buba',
  openInNewTab: 'Open in new tab',
  importFolder: 'folder: only files can be added',
  importUnnamedNotImage: 'unnamed file — not a PNG, JPEG, WebP or GIF image',
  importNotInVault: "written to disk, but the Obsidian vault doesn't have it",
  importNoFolder: 'folder "{folder}" isn\'t in the vault',
  importNotRead: "couldn't read: {error}",
  importNotWritten: "couldn't write: {error}",
  importPartialRemoved: '{reason}; the partly written file was deleted',
  importPartialKept: '{reason}; the partly written file "{path}" wasn\'t deleted: {error}',
  importPastedImage: 'pasted image',
  fileMissing: 'file not found',
  moveNameTaken: 'A file already exists at {path}.',
  dataDirRestored:
    "The Buba data folder was deleted — Buba restored this device's records: tags, ratings and comments. " +
    "Other devices restore their own records when they're open.",
  noteName: 'About this folder',
  noteText:
    '# Buba data\n\n' +
    'The Buba plugin keeps tags, ratings, comments, folder colors and icons, file links and generation passports in ' +
    'this folder — one log per device and month. The files themselves stay in their folders; only records about ' +
    'them are here.\n\n' +
    'The inbox folder takes requests from agents: Buba reads each one and removes it; a request it refused goes to ' +
    'inbox/rejected with the reason next to it.\n\n' +
    "Don't delete or rename this folder: without it, tags, ratings and comments are lost. If it's deleted while " +
    'Obsidian is open, Buba brings it back.\n\n' +
    'To remove Buba data for good, turn Buba off first: Settings → Community plugins.\n',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    galleryTitle: 'Галерея элементов',
    galleryIconButton: 'Кнопка-значок',
    galleryLooks: 'В покое · малая · средняя · с заливкой · недоступна',
    gallerySectionTitle: 'Заголовок раздела',
    gallerySample: 'Свойства',
    galleryColorDot: 'Кружок цвета',
    galleryFold: 'Раскрытие',
    galleryFoldItem: 'Пункт {n}',
    galleryText: 'Текст: основной · вспомогательный · тусклый',
    galleryTextMain: 'Название',
    galleryTextQuiet: 'Значение',
    galleryTextFaint: 'Пусто',
    galleryButtons: 'Кнопки с текстом',
    galleryButtonMain: 'Создать',
    galleryButtonNormal: 'Дублировать',
    galleryButtonQuiet: 'Отмена',
    galleryButtonAdd: 'Новая',
    galleryTitles: 'Заголовки: раздел и группа',
    galleryGroupSample: 'Что показывает',
    galleryGroupAction: 'Скрыть все',
    galleryMenu: 'Строка меню и шапка окна',
    galleryMenuTitle: 'Настройки вида',
    galleryMenuLayout: 'Раскладка',
    galleryMenuLayoutValue: 'Список',
    galleryMenuSize: 'Размер',
    galleryMenuChosen: 'Выбранный',
    galleryMenuOther: 'Другой',
    galleryMenuAdd: 'Новое свойство',
    gallerySegmented: 'Переключатель из двух',
    gallerySegmentOne: 'Простое',
    gallerySegmentTwo: 'Вкладки',
    galleryTabs: 'Вкладки',
    galleryTabActive: 'Активные',
    galleryTabOther: 'Выполненные',
    galleryPlate: 'Плашка',
    galleryPriority: 'Приоритет: срочно · высокий · средний · низкий · нет',
    galleryFoldMarks: 'Знак сворачивания: открыто · свёрнуто',
    galleryPalette: 'Палитра: верхний ряд',
    uiBack: 'Назад',
    uiClose: 'Закрыть',
    commandOpen: 'Открыть Buba',
    commandAllFiles: 'Все файлы',
    openInBuba: 'Открыть в Buba',
    openInNewTab: 'Открыть в новой вкладке',
    importFolder: 'папка: принимаются только файлы',
    importUnnamedNotImage: 'файл без имени — не картинка PNG, JPEG, WebP или GIF',
    importNotInVault: 'записан на диск, но в хранилище Obsidian его нет',
    importNoFolder: 'папки «{folder}» нет в хранилище',
    importNotRead: 'не прочитан: {error}',
    importNotWritten: 'не записан: {error}',
    importPartialRemoved: '{reason}; недописанный файл удалён',
    importPartialKept: '{reason}; недописанный файл «{path}» не удалён: {error}',
    importPastedImage: 'картинка из буфера',
    fileMissing: 'файла нет',
    moveNameTaken: 'Файл по пути {path} уже существует.',
    dataDirRestored:
      'Папку данных Buba удалили — Buba вернула записи этого устройства: метки, рейтинг и комментарии. ' +
      'Записи других устройств возвращают они сами, когда открыты.',
    noteName: 'Что это за папка',
    noteText:
      '# Данные Buba\n\n' +
      'В этой папке плагин Buba хранит метки, рейтинг, комментарии, цвета и иконки папок, ссылки у файлов и паспорта ' +
      'генераций — по журналу на устройство и месяц. Сами файлы лежат в своих папках, здесь только записи о них.\n\n' +
      'Папка inbox принимает заявки агентов: Buba читает каждую и удаляет; отклонённая заявка уходит в inbox/rejected ' +
      'с причиной рядом.\n\n' +
      'Не удаляйте и не переименовывайте эту папку: без неё метки, рейтинг и комментарии пропадут. Если её удалить, пока ' +
      'Obsidian открыт, Buba вернёт её сама.\n\n' +
      'Чтобы убрать данные Buba насовсем, сначала выключите Buba: Настройки → Сторонние плагины.\n',
  },
};

export const t = translator(strings);
