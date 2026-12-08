//                                                                                                          
//                                                                                                                   
// copy; the warning row of the «Agents' service» page and its notice.
import { translator, type Dictionary } from '../index.ts';

const en = {
  revertCommand: 'Revert everything that came from the service after…',
  revertTitle: 'Revert agent changes',
  revertIntro:
    'Restores fields and page text, and moves rows created by the service to the trash. Later edits and comments stay.',
  revertBefore:
    'Buba makes a copy first. To pause new changes, turn off Settings → Buba → Bases → Agents’ service.',
  revertAfter: 'What to revert',
  revertHour: 'From the last hour',
  revertDay: 'From the last 24 hours',
  revertWeek: 'From the last 7 days',
  revertMonth: 'From the last 30 days',
  revertOwn: 'Since a time of your own…',
  revertOwnTime: 'Since',
  revertOwnHint: 'For example, 2026-11-13 09:30.',
  revertOwnBad: 'Not a date and time. Type a day and an hour, as 2026-11-13 09:30.',
  revertPickDay: 'Pick a day',
  revertCounting: 'Counting…',
  revertWill: 'Will go back',
  revertWillNothing: 'Nothing: the service changed nothing after this time that can go back.',
  revertWillFields: {
    one: '{count} field',
    other: '{count} fields',
  },
  revertWillPages: {
    one: '{count} page text',
    other: '{count} page texts',
  },
  revertWillTrash: {
    one: '{count} row the service made — to the trash',
    other: '{count} rows the service made — to the trash',
  },
  revertKept: 'Stays as it is',
  revertKeptNothing: 'Nothing.',
  revertKeptRows: {
    one: '{count} change: changed after the service, or Buba has nothing to bring it back from',
    other: '{count} changes: changed after the service, or Buba has nothing to bring it back from',
  },
  revertRows: 'Rows: {names}',
  revertMore: {
    one: 'and {count} more',
    other: 'and {count} more',
  },
  revertStay: '«{row}», {what}: {why}',
  revertWhatRow: 'the row',
  revertWhatText: 'the page text',
  revertWhatTitle: 'the title',
  revertWhatField: '«{field}»',
  revertWhyChanged: 'changed after the service',
  revertWhyClipped: 'the value is too long, the history keeps only its start',
  revertWhyGone: 'the row is gone',
  revertWhyValue: 'the value before the service no longer fits the field',
  revertWhyCopy: 'the copy of this change has not come to this device yet',
  revertCancel: 'Cancel',
  revertButton: 'Revert',
  revertBusy: 'Reverting…',
  revertBackupLabel: 'Before reverting what came from the agents’ service',
  revertDone: {
    one: 'Reverted {count} change of the agents’ service.',
    other: 'Reverted {count} changes of the agents’ service.',
  },
  revertDoneKept: {
    one: '{count} change stays as it is: it changed after the service, or Buba has nothing to bring it back from.',
    other:
      '{count} changes stay as they are: they changed after the service, or Buba has nothing to bring them back from.',
  },
  revertNothing: 'Nothing to revert: the service changed nothing after this time that can go back.',
  revertNoCopy:
    'The copy was not made, so nothing was reverted. Check that the vault can be written and try again.',
  revertFailed: 'Revert stopped. If changes were already made, use «{command}» and select «{label}».',
  revertPlanFailed: 'Couldn’t read the data for the preview. Choose the time again.',
  revertResultTitle: 'Revert result',
  revertCopyPaths: 'Copy row paths',
  revertPathsCopied: 'Row paths copied.',
  revertCopyFailed: 'Couldn’t copy row paths.',
  revertResultClose: 'Close',
  warnTitle: 'Attention',
  warnNotice: '{warning} Details in Settings → Buba → Bases → Agents’ service.',
  warnShortRefused: 'The agents’ service disconnected this device.',
  warnShortSilent: 'The agents’ service isn’t responding.',
  warnShortCopy: 'The agents’ service missed a backup.',
  warnShortDisk: 'The agents’ service is low on disk space.',
  warnShortKey: 'An agent’s key needs attention.',
  warnShortPendingCloses: 'The service hasn’t confirmed that it closed access to some bases.',
  warnPendingCloses:
    'These bases may still be accessible to the service: {bases}. Ask the agent in the chat to check that access was closed.',
  warnUploadLimited: 'Some updates are waiting to be sent to the service.',
  warnOtherService:
    'This vault has switched services. Disconnect this device and connect it to the new service.',
  warnBindingUnreadable:
    'Buba couldn’t read the vault’s service connection. Ask the agent in the chat to check it.',
  warnRefused:
    'The agents’ service no longer accepts this device: its connection was taken back. The agents’ changes do not come here and yours do not reach them. Tell the agent in the chat — it will give you a new connection link.',
  warnSilent:
    'The agents’ service has not answered since {time}: the agents’ changes do not come here and yours do not reach them. Tell the agent in the chat — it will check the service.',
  warnCopy:
    'The agents’ service has not made its daily copy: if the server breaks, the agents’ latest changes may be lost. Tell the agent in the chat — it will fix this.',
  warnCopySince:
    'The agents’ service has not made a copy since {time}: if the server breaks, the agents’ latest changes may be lost. Tell the agent in the chat — it will fix this.',
  warnDisk:
    'The agents’ server is running out of space: when it is full, the service stops taking the agents’ changes. Tell the agent in the chat — it will free up space.',
  warnKeyEnds:
    'The key of the agent «{role}» will stop working soon: then this agent cannot work with the bases. Tell the agent in the chat — it will make a new key.',
  warnKeyEndsAt:
    'The key of the agent «{role}» stops working on {time}: then this agent cannot work with the bases. Tell the agent in the chat — it will make a new key.',
  warnKeyEnded:
    'The key of the agent «{role}» no longer works: this agent cannot work with the bases. Tell the agent in the chat — it will make a new key.',
  warnKeyNoRole: 'without a role',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    revertCommand: 'Вернуть всё, что пришло от службы после…',
    revertTitle: 'Возврат правок',
    revertIntro:
      'Буба вернёт поля и тексты страниц, а созданные службой строки переместит в корзину. Более поздние правки и комментарии сохранятся.',
    revertBefore:
      'Буба сначала сделает копию. Чтобы приостановить новые правки, выключите связь в Настройки → Буба → Базы → Служба агентов.',
    revertAfter: 'Что вернуть',
    revertHour: 'За последний час',
    revertDay: 'За последние сутки',
    revertWeek: 'За последние 7 дней',
    revertMonth: 'За последние 30 дней',
    revertOwn: 'С выбранного времени…',
    revertOwnTime: 'С какого времени',
    revertOwnHint: 'Например, 2026-11-13 09:30.',
    revertOwnBad: 'Это не дата и время. Наберите день и час, например 2026-11-13 09:30.',
    revertPickDay: 'Выбрать день',
    revertCounting: 'Подсчёт…',
    revertWill: 'Вернётся',
    revertWillNothing: 'Ничего: после этого времени служба не меняла того, что можно вернуть.',
    revertWillFields: {
      one: '{count} поле',
      few: '{count} поля',
      many: '{count} полей',
      other: '{count} поля',
    },
    revertWillPages: {
      one: '{count} текст страницы',
      few: '{count} текста страниц',
      many: '{count} текстов страниц',
      other: '{count} текста страниц',
    },
    revertWillTrash: {
      one: '{count} строка, созданная службой, — в корзину',
      few: '{count} строки, созданные службой, — в корзину',
      many: '{count} строк, созданных службой, — в корзину',
      other: '{count} строки, созданной службой, — в корзину',
    },
    revertKept: 'Останется как есть',
    revertKeptNothing: 'Ничего.',
    revertKeptRows: {
      one: '{count} правка: её поменяли после службы, или Бубе нечем её вернуть',
      few: '{count} правки: их поменяли после службы, или Бубе нечем их вернуть',
      many: '{count} правок: их поменяли после службы, или Бубе нечем их вернуть',
      other: '{count} правки: их поменяли после службы, или Бубе нечем их вернуть',
    },
    revertRows: 'Строки: {names}',
    revertMore: {
      one: 'и ещё {count}',
      few: 'и ещё {count}',
      many: 'и ещё {count}',
      other: 'и ещё {count}',
    },
    revertStay: '«{row}», {what}: {why}',
    revertWhatRow: 'строка',
    revertWhatText: 'текст страницы',
    revertWhatTitle: 'название',
    revertWhatField: '«{field}»',
    revertWhyChanged: 'поменяли после службы',
    revertWhyClipped: 'значение слишком длинное, в истории только его начало',
    revertWhyGone: 'строки больше нет',
    revertWhyValue: 'прежнее значение больше не подходит к полю',
    revertWhyCopy: 'копия этой правки ещё не пришла на это устройство',
    revertCancel: 'Отмена',
    revertButton: 'Вернуть',
    revertBusy: 'Возврат…',
    revertBackupLabel: 'Перед возвратом того, что пришло от службы агентов',
    revertDone: {
      one: 'Возвращена {count} правка службы агентов.',
      few: 'Возвращено {count} правки службы агентов.',
      many: 'Возвращено {count} правок службы агентов.',
      other: 'Возвращено {count} правки службы агентов.',
    },
    revertDoneKept: {
      one: '{count} правка осталась как есть: её поменяли после службы, или Бубе нечем её вернуть.',
      few: '{count} правки остались как есть: их поменяли после службы, или Бубе нечем их вернуть.',
      many: '{count} правок остались как есть: их поменяли после службы, или Бубе нечем их вернуть.',
      other: '{count} правки остались как есть: их поменяли после службы, или Бубе нечем их вернуть.',
    },
    revertNothing: 'Возвращать нечего: после этого времени служба не меняла того, что можно вернуть.',
    revertNoCopy:
      'Копия не снята, поэтому ничего не возвращено. Проверьте, что в хранилище можно писать, и попробуйте снова.',
    revertFailed:
      'Возврат прервался. Если часть изменений уже внесена, запустите «{command}» и выберите «{label}».',
    revertPlanFailed: 'Не удалось прочитать данные для возврата. Выберите время ещё раз.',
    revertResultTitle: 'Результат возврата',
    revertCopyPaths: 'Скопировать пути строк',
    revertPathsCopied: 'Пути строк скопированы.',
    revertCopyFailed: 'Не удалось скопировать пути строк.',
    revertResultClose: 'Закрыть',
    warnTitle: 'Внимание',
    warnNotice: '{warning} Подробности в Настройки → Буба → Базы → Служба агентов.',
    warnShortRefused: 'Служба агентов отключила это устройство.',
    warnShortSilent: 'Служба агентов не отвечает.',
    warnShortCopy: 'Служба агентов пропустила резервное копирование.',
    warnShortDisk: 'На сервере службы агентов кончается место.',
    warnShortKey: 'Проверьте ключ агента.',
    warnShortPendingCloses: 'Служба не подтвердила закрытие доступа к некоторым базам.',
    warnPendingCloses:
      'У службы может сохраняться доступ к базам: {bases}. Попросите агента в чате проверить, закрыт ли доступ.',
    warnUploadLimited: 'Часть обновлений ждёт отправки в службу.',
    warnOtherService: 'Хранилище сменило службу. Отключите это устройство и подключите его к новой службе.',
    warnBindingUnreadable:
      'Буба не смогла прочитать подключение хранилища к службе. Попросите агента в чате его проверить.',
    warnRefused:
      'Служба агентов больше не принимает это устройство: его подключение отозвано. Правки агентов сюда не приходят, ваши к ним не уходят. Скажите агенту в чате — он даст новую ссылку подключения.',
    warnSilent:
      'Служба агентов не отвечает с {time}: правки агентов сюда не приходят, ваши к ним не уходят. Скажите агенту в чате — он проверит службу.',
    warnCopy:
      'Служба агентов не сняла ежедневную копию: если сервер сломается, последние правки агентов могут пропасть. Скажите агенту в чате — он починит.',
    warnCopySince:
      'Служба агентов не снимала копию с {time}: если сервер сломается, последние правки агентов могут пропасть. Скажите агенту в чате — он починит.',
    warnDisk:
      'На сервере службы агентов кончается место: когда оно кончится, служба перестанет принимать правки агентов. Скажите агенту в чате — он освободит место.',
    warnKeyEnds:
      'Ключ агента «{role}» скоро перестанет действовать: тогда этот агент не сможет работать с базами. Скажите агенту в чате — он сделает новый ключ.',
    warnKeyEndsAt:
      'Ключ агента «{role}» перестанет действовать {time}: тогда этот агент не сможет работать с базами. Скажите агенту в чате — он сделает новый ключ.',
    warnKeyEnded:
      'Ключ агента «{role}» больше не действует: этот агент не может работать с базами. Скажите агенту в чате — он сделает новый ключ.',
    warnKeyNoRole: 'без роли',
  },
};

export const t = translator(strings);
