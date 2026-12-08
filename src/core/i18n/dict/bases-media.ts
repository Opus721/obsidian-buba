import { translator, type Dictionary } from '../index.ts';
const en = {
  images: 'Allow agent images',
  description:
    'Agents can upload images for this base to the service. Buba can download and attach them on a compatible desktop device. Service backups can keep copies for up to 30 days.',
  enableTitle: 'Allow agent images in this base?',
  enable: 'Allow agent images',
  cancel: 'Cancel',
  off: 'Agent image transfers are off.',
  revokedPending: 'Image transfers have stopped on this device. The service has not confirmed deletion yet.',
  revoked: 'The service has confirmed that image access is off.',
  consentNeeded: 'Choose “Allow agent images” again for the current service connection.',
  recovery: 'GitHub settings need recovery. You can still turn off agent image transfers.',
  revoke: 'Turn off agent image transfers',
};
export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    images: 'Разрешить картинки агентов',
    description:
      'Агенты могут загружать картинки для этой базы в службу. Буба может скачать и прикрепить их на совместимом компьютере. В резервных копиях службы картинки могут храниться до 30 дней.',
    enableTitle: 'Разрешить картинки агентов в этой базе?',
    enable: 'Разрешить картинки агентов',
    cancel: 'Отмена',
    off: 'Передача картинок агентов отключена.',
    revokedPending: 'Передача картинок на устройстве остановлена. Служба ещё не подтвердила удаление.',
    revoked: 'Служба подтвердила отключение доступа к картинкам.',
    consentNeeded: 'Выберите «Разрешить картинки агентов» заново для текущего подключения службы.',
    recovery: 'Настройки GitHub ожидают восстановления. Передачу картинок можно отключить.',
    revoke: 'Отключить передачу картинок агентов',
  },
};
export const t = translator(strings);
