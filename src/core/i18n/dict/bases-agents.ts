//                                                                                                                  
// link, the «Agents' service» page of the settings.
import { translator, type Dictionary } from '../index.ts';

const en = {
  pairTitle: 'Connect device',
  pairIntro:
    'Check the vault and service address. Bases marked «Open to agents» in «Base role» are shared after connection.',
  pairVault: 'Vault',
  pairService: 'Service',
  pairWhat: 'What will go',
  pairWhatDesc:
    'To connect, Buba sends the pairing code, device ID and label, and a public key. For bases you open to agents, the service receives base settings, row values, page texts, discussions, history and the vault’s list of people. Agent images have a separate setting in each base.',
  pairConnect: 'Connect',
  pairCancel: 'Cancel',
  pairChangeTitle: 'Change service?',
  pairChange: 'Change service',
  pairChangeText:
    '«{vault}» uses the service «{current}». Disconnect its other devices before changing services. Buba will move the previous connection file to the trash after the new service confirms the connection.',
  pairChangeConfirm: 'I’ve disconnected the other devices',
  pairDone: 'This device is connected to the agents’ service {address}.',
  pairLinkVersion: 'The connection link is from a newer Buba. Update Buba and open the link again.',
  pairLinkAddress:
    'This connection link has an invalid service address. Copy a new link from the service page.',
  pairLinkDamaged: 'The connection link is damaged. Copy it again from the service page.',
  pairAlready:
    'This device is already connected to an agents’ service. Disconnect it first in Settings → Buba → Bases → Agents’ service.',
  pairOtherVault:
    'The service for «{vault}» has changed. Open the connection link again and check the vault and service address.',
  pairUnreadable: 'Buba couldn’t read the saved connection ({path}). Ask the agent in the chat to check it.',
  pairNetwork: 'The service didn’t answer. Check the connection and open the link again.',
  pairUnavailable:
    'The service can’t accept connections right now. Wait a few minutes and open the same link again.',
  pairRefused:
    'The service refused the link: it may be used already or older than 10 minutes. Make a new one on the service page.',
  pairNotService: 'The answer didn’t come from the service the link names. Nothing was connected.',
  pairKeyFailed: 'This device couldn’t keep its key. Nothing was connected.',
  pairVaultFile:
    'Buba couldn’t write {path}, so this vault isn’t connected. Check that the vault can be written and open the link again.',
  pairBasesOff: 'Turn Bases on in Settings → Buba first, then open the connection link again.',
  pairBindingRecovery:
    'Buba could not resolve a change to the service connection. Ask the agent in the chat to check {path}.',
  pairBusy: 'Connecting…',
  deviceComputer: 'Computer {id}',
  devicePhone: 'Phone {id}',
  deviceTablet: 'Tablet {id}',
  settingService: 'Agents’ service',
  settingServiceDesc: 'The link of this device with the service the agents work through.',
  serviceState: 'State',
  serviceOn: 'Connected',
  serviceOff: 'Connection off',
  serviceRefused: 'Disconnected by the service',
  serviceBindingPaused: 'Exchange paused',
  serviceOldUnreachable:
    'This device is disconnected. The old service did not confirm it and may still list the device. Ask the agent in the chat to remove it there.',
  serviceLastContact: 'Last contact',
  serviceNever: 'Not yet',
  serviceSwitch: 'Service connection',
  serviceSwitchDesc: 'Turned off, this device at once stops sending to the service and taking from it.',
  serviceDisconnect: 'Disconnect this device',
  serviceDisconnectDesc: 'Removes this device’s connection and key. Disconnect other devices separately.',
  serviceDisconnectTitle: 'Disconnect device?',
  serviceDisconnectText:
    'Buba removes the connection and key. If the service is unreachable, its list may still show this device. Open a new connection link to connect again.',
  serviceDisconnected: 'This device is disconnected from the agents’ service.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    pairTitle: 'Подключить устройство',
    pairIntro:
      'Проверьте хранилище и адрес службы. После подключения устройства служба получит базы, отмеченные «Доступна агентам» в окне «Роль базы».',
    pairVault: 'Хранилище',
    pairService: 'Служба',
    pairWhat: 'Что будет уходить',
    pairWhatDesc:
      'Для подключения Буба отправляет код, идентификатор и название устройства и открытый ключ. Для баз, открытых агентам, служба получает настройки базы, значения, тексты страниц, обсуждения, историю строк и список людей хранилища. Картинки агентов разрешаются отдельно в каждой базе.',
    pairConnect: 'Подключить',
    pairCancel: 'Отмена',
    pairChangeTitle: 'Сменить службу?',
    pairChange: 'Сменить службу',
    pairChangeText:
      '«{vault}» использует службу «{current}». Перед сменой службы отключите остальные устройства этого хранилища. Буба переместит прежний файл подключения в корзину после подтверждения новой службой.',
    pairChangeConfirm: 'Остальные устройства отключены',
    pairDone: 'Это устройство подключено к службе агентов {address}.',
    pairLinkVersion: 'Ссылка подключения — от более новой Бубы. Обновите Бубу и откройте ссылку снова.',
    pairLinkAddress:
      'В ссылке подключения неверный адрес службы. Скопируйте новую ссылку со страницы службы.',
    pairLinkDamaged: 'Ссылка подключения повреждена. Скопируйте её заново со страницы службы.',
    pairAlready:
      'Это устройство уже подключено к службе агентов. Сначала отключите его: Настройки → Буба → Базы → Служба агентов.',
    pairOtherVault:
      'Служба для «{vault}» изменилась. Откройте ссылку подключения ещё раз и проверьте хранилище и адрес службы.',
    pairUnreadable:
      'Буба не смогла прочитать сохранённое подключение ({path}). Попросите агента в чате его проверить.',
    pairNetwork: 'Служба не ответила. Проверьте связь и откройте ссылку снова.',
    pairUnavailable:
      'Служба пока не принимает подключения. Подождите несколько минут и откройте ту же ссылку снова.',
    pairRefused:
      'Служба отказала: ссылкой уже воспользовались или ей больше 10 минут. Сделайте новую на странице службы.',
    pairNotService: 'Ответ пришёл не от службы из ссылки. Ничего не подключено.',
    pairKeyFailed: 'Устройство не смогло сохранить свой ключ. Ничего не подключено.',
    pairVaultFile:
      'Буба не смогла записать {path}, поэтому хранилище не подключено. Проверьте, что в хранилище можно писать, и откройте ссылку снова.',
    pairBasesOff: 'Сначала включите Базы в Настройках → Буба, потом откройте ссылку подключения снова.',
    pairBindingRecovery:
      'Буба не смогла завершить смену подключения к службе. Попросите агента в чате проверить {path}.',
    pairBusy: 'Подключение…',
    deviceComputer: 'Компьютер {id}',
    devicePhone: 'Телефон {id}',
    deviceTablet: 'Планшет {id}',
    settingService: 'Служба агентов',
    settingServiceDesc: 'Связь этого устройства со службой, через которую работают агенты.',
    serviceState: 'Состояние',
    serviceOn: 'Подключено',
    serviceOff: 'Связь выключена',
    serviceRefused: 'Отключено службой',
    serviceBindingPaused: 'Обмен приостановлен',
    serviceOldUnreachable:
      'Устройство отключено. Прежняя служба не подтвердила отключение и может по-прежнему показывать его в списке. Попросите агента в чате удалить его там.',
    serviceLastContact: 'Последняя связь',
    serviceNever: 'Ещё не было',
    serviceSwitch: 'Связь со службой',
    serviceSwitchDesc: 'Выключено — устройство сразу перестаёт отправлять службе и забирать у неё.',
    serviceDisconnect: 'Отключить это устройство',
    serviceDisconnectDesc:
      'Удаляет подключение и ключ этого устройства. Остальные устройства отключаются отдельно.',
    serviceDisconnectTitle: 'Отключить устройство?',
    serviceDisconnectText:
      'Буба удалит подключение и ключ. Если служба недоступна, устройство может остаться в её списке. Для нового подключения возьмите ссылку со страницы службы.',
    serviceDisconnected: 'Это устройство отключено от службы агентов.',
  },
};

export const t = translator(strings);
