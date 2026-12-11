// Labels of the canvas bridge (src/canvas): tiles dropped onto an Obsidian canvas, the canvas map.
import { translator, type Dictionary } from '../index.ts';

const en = {
  confirmTitle: 'Add to canvas',
  confirmBody: 'Cards: {count}. Add them all to the canvas?',
  confirmButton: 'Add',
  cancel: 'Cancel',
  dropFilesOnly: 'Drop files to add cards to the canvas.',
  otherVault: "Tiles from another vault can't be added to this canvas",
  notAdded: "Cards weren't added: {reason}",
  reasonNotJson: "canvas text isn't a JSON Canvas object",
  reasonNodes: "canvas nodes isn't a list",
  reasonNoId: "couldn't pick a card id: 100 collisions in a row with existing ones",
  reasonNotFound: 'canvas is not in the vault: {path}',
  mapToggle: 'Canvas map',
  mapLabel: 'Canvas map: click to go there, drag to move, scroll to zoom',
  mapCommand: 'Show or hide the canvas map',
  mapZoom: 'Zoom',
  mapZoomHint: 'Zoom in percent: type a number and press Enter',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    confirmTitle: 'Положить на холст',
    confirmBody: 'Карточек: {count}. Положить все на холст?',
    confirmButton: 'Положить',
    cancel: 'Отмена',
    dropFilesOnly: 'Чтобы добавить карточки на холст, перетащите файлы.',
    otherVault: 'Плитки из другого хранилища на этот холст не кладутся',
    notAdded: 'Карточки не положены: {reason}',
    reasonNotJson: 'Текст холста — не объект JSON Canvas',
    reasonNodes: 'В холсте nodes — не массив',
    reasonNoId: 'Не подобрать id карточки: 100 совпадений с лежащими подряд',
    reasonNotFound: 'Холста нет в хранилище: {path}',
    mapToggle: 'Карта холста',
    mapLabel: 'Карта холста: клик — перейти, перетащить — двигать, колесо — масштаб',
    mapCommand: 'Показать или скрыть карту холста',
    mapZoom: 'Масштаб',
    mapZoomHint: 'Масштаб в процентах: впишите число и нажмите Enter',
  },
};

export const t = translator(strings);
