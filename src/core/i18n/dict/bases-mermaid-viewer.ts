import { translator, type Dictionary } from '../index.ts';

const en = {
  title: 'Mermaid diagram',
  copyDiagram: 'Copy diagram',
  copySource: 'Copy Mermaid source',
  showDiagram: 'Show diagram',
  showSource: 'Show Mermaid source',
  copied: 'Copied to clipboard',
  failed: 'Could not copy to clipboard',
  close: 'Close',
  controls:
    'Scroll or pinch to zoom, drag to pan. Double-tap or double-click to fit. Keyboard: +, −, 0 and arrow keys.',
  waiting: 'The diagram preview is unavailable. You can read or copy its source.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    title: 'Диаграмма Mermaid',
    copyDiagram: 'Копировать диаграмму',
    copySource: 'Копировать исходник Mermaid',
    showDiagram: 'Показать диаграмму',
    showSource: 'Показать исходник Mermaid',
    copied: 'Скопировано в буфер обмена',
    failed: 'Не удалось скопировать в буфер обмена',
    close: 'Закрыть',
    controls:
      'Колесо мыши или жест двумя пальцами меняет масштаб. Перетаскивание сдвигает схему. Двойное нажатие вписывает её в окно. Клавиши: +, −, 0 и стрелки.',
    waiting: 'Предпросмотр схемы недоступен. Можно прочитать или скопировать исходник.',
  },
};

export const t = translator(strings);
