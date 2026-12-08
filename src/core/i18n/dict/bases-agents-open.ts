//                                                                                                                      
// what will go to the agents' service.
import { translator, type Dictionary } from '../index.ts';

const en = {
  agentsSwitch: 'Open to agents',
  agentsSwitchDesc:
    'Values, page texts, discussions and history of this base’s rows and the list of people go to the agents’ service. Only a person turns it on or off.',
  agentsSwitchCopy:
    'The base file says «open to agents», but no one opened this base — it is a copy. Nothing goes until you open it.',
  agentsSwitchNewer: 'Changed by a newer Buba. Update Buba to change it here.',
  agentsTitle: 'Open to agents?',
  agentsIntro:
    'While the base is open, the devices connected to the agents’ service send it there, and agents read and change its rows.',
  agentsService: 'Service',
  agentsServiceAny: 'The device of this vault that is connected to the service',
  agentsWhat: 'What will go',
  agentsWhatDesc:
    'This base’s settings, row values, page texts, discussions and history, and the vault’s list of people.',
  agentsNot: 'What will not go',
  agentsNotDesc:
    'The contents of this base’s existing attachments and other notes stay on the device. A link to a closed base’s row goes as its number, without the title. Agent images have a separate setting.',
  agentsClose: 'How to close',
  agentsCloseDesc:
    'Turn the switch off: the service deletes the base’s data; it leaves the daily copies after 30 days.',
  agentsCancel: 'Cancel',
  agentsOpen: 'Open to agents',
  agentsOpened: '«{base}» is open to agents.',
  agentsClosed: '«{base}» is closed to agents: the service deletes its data at the next contact.',
  agentsFailed: 'Couldn’t change agent access: {error}',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    agentsSwitch: 'Доступна агентам',
    agentsSwitchDesc:
      'Значения, тексты страниц, обсуждения и история строк этой базы и список людей уходят службе агентов. Включает и выключает только человек.',
    agentsSwitchCopy:
      'В файле базы стоит «доступна агентам», но её никто не открывал — это копия. Пока вы её не откроете, ничего не уходит.',
    agentsSwitchNewer: 'Изменено новой Бубой. Обновите Бубу, чтобы изменить здесь.',
    agentsTitle: 'Открыть агентам?',
    agentsIntro:
      'Пока база открыта, устройства, подключённые к службе агентов, отправляют её туда, а агенты читают и правят её строки.',
    agentsService: 'Служба',
    agentsServiceAny: 'Устройство этого хранилища, подключённое к службе',
    agentsWhat: 'Что уйдёт',
    agentsWhatDesc:
      'Настройки этой базы, значения, тексты страниц, обсуждения и история её строк и список людей хранилища.',
    agentsNot: 'Что не уйдёт',
    agentsNotDesc:
      'Содержимое существующих вложений этой базы и других заметок остаётся на устройстве. Ссылка на строку закрытой базы передаётся номером, без названия. Картинки агентов разрешаются отдельно.',
    agentsClose: 'Как закрыть',
    agentsCloseDesc:
      'Выключите переключатель: служба удалит данные базы, из ежедневных копий они уйдут через 30 дней.',
    agentsCancel: 'Отмена',
    agentsOpen: 'Открыть агентам',
    agentsOpened: '«{base}» открыта агентам.',
    agentsClosed: '«{base}» закрыта агентам: служба удалит её данные при следующей связи.',
    agentsFailed: 'Не удалось изменить доступ агентов: {error}',
  },
};

export const t = translator(strings);
