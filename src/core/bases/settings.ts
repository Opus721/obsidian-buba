// Bases settings in Buba's `data.json`: two keys of their own, read here and kept by `normalizeSettings` as
// unknown keys, so the shared settings schema does not change. The rows for Settings → Buba are plain
// definitions; the settings tab adds them as one group.
import { t } from '../i18n/dict/bases.ts';
import { FILE_SIZE_LIMIT, FILE_SIZE_SYNC_STANDARD } from './limits.ts';
import type { DecimalSign, GroupSign } from './values.ts';

export const BASES_ENABLED_KEY = 'basesEnabled';
export const BASES_FILE_LIMIT_KEY = 'basesFileLimit';
/*                                                                                        */
export const BASES_DECIMAL_KEY = 'basesDecimalSign';
export const BASES_GROUP_KEY = 'basesGroupSign';
export const DECIMAL_CHOICES = ['auto', 'comma', 'point'] as const satisfies readonly DecimalSign[];
export const GROUP_CHOICES = [
  'auto',
  'space',
  'comma',
  'point',
  'none',
] as const satisfies readonly GroupSign[];
//                                                                                                             
//                                                                                                                
//                                        
/** The file size limit of a "Files" field: Obsidian Sync Plus (200 MB, default) or Sync Standard (5 MB). */
export const FILE_LIMIT_CHOICES = ['plus', 'standard'] as const;
export type FileLimitChoice = (typeof FILE_LIMIT_CHOICES)[number];

export interface BasesSettings {
  enabled: boolean;
  fileLimit: FileLimitChoice;
  decimalSign: DecimalSign;
  groupSign: GroupSign;
}

/* 
                                                                                                                 
                                                                                              
 */
export const BASES_DEFAULTS: Readonly<BasesSettings> = Object.freeze({
  enabled: false,
  fileLimit: 'plus',
  decimalSign: 'auto',
  groupSign: 'auto',
});

/** Bases settings from the whole settings object; a missing or wrong value gets its default. */
export function basesSettings(settings: Readonly<Record<string, unknown>>): BasesSettings {
  const enabled = settings[BASES_ENABLED_KEY];
  const limit = settings[BASES_FILE_LIMIT_KEY];
  const decimal = settings[BASES_DECIMAL_KEY];
  const group = settings[BASES_GROUP_KEY];
  return {
    enabled: typeof enabled === 'boolean' ? enabled : BASES_DEFAULTS.enabled,
    fileLimit: (FILE_LIMIT_CHOICES as readonly unknown[]).includes(limit)
      ? (limit as FileLimitChoice)
      : BASES_DEFAULTS.fileLimit,
    decimalSign: (DECIMAL_CHOICES as readonly unknown[]).includes(decimal)
      ? (decimal as DecimalSign)
      : BASES_DEFAULTS.decimalSign,
    groupSign: (GROUP_CHOICES as readonly unknown[]).includes(group)
      ? (group as GroupSign)
      : BASES_DEFAULTS.groupSign,
  };
}

/**
 * The module switch as `data.json` holds it: `null` when it was never set, so a vault from before the "off by
 * default" (its bases, pages or the prototype's data already there) can be kept on instead of losing its section
 * and views on update.
 */
export function basesSwitch(settings: Readonly<Record<string, unknown>>): boolean | null {
  const enabled = settings[BASES_ENABLED_KEY];
  return typeof enabled === 'boolean' ? enabled : null;
}

export const fileLimitBytes = (choice: FileLimitChoice): number =>
  choice === 'standard' ? FILE_SIZE_SYNC_STANDARD : FILE_SIZE_LIMIT;

/** The "Bases" group of Settings → Buba, as Obsidian 1.13+ setting definitions. */
export const basesSettingGroup = () => ({
  type: 'group' as const,
  heading: t('settingBasesGroup'),
  items: [
    {
      name: t('settingBases'),
      desc: t('settingBasesDesc'),
      control: { type: 'toggle' as const, key: BASES_ENABLED_KEY, defaultValue: BASES_DEFAULTS.enabled },
    },
    {
      name: t('settingFileLimit'),
      desc: t('settingFileLimitDesc'),
      control: {
        type: 'dropdown' as const,
        key: BASES_FILE_LIMIT_KEY,
        options: { plus: t('fileLimitPlus'), standard: t('fileLimitStandard') } as Record<string, string>,
        defaultValue: BASES_DEFAULTS.fileLimit as string,
      },
    },
    {
      name: t('settingDecimalSign'),
      desc: t('settingDecimalSignDesc'),
      control: {
        type: 'dropdown' as const,
        key: BASES_DECIMAL_KEY,
        options: { auto: t('signAuto'), comma: t('decimalComma'), point: t('decimalPoint') } as Record<
          string,
          string
        >,
        defaultValue: BASES_DEFAULTS.decimalSign as string,
      },
    },
    {
      name: t('settingGroupSign'),
      desc: t('settingGroupSignDesc'),
      control: {
        type: 'dropdown' as const,
        key: BASES_GROUP_KEY,
        options: {
          auto: t('signAuto'),
          space: t('groupSpace'),
          comma: t('groupComma'),
          point: t('groupPoint'),
          none: t('groupNone'),
        } as Record<string, string>,
        defaultValue: BASES_DEFAULTS.groupSign as string,
      },
    },
  ],
});

/** The bases keys at their defaults, for "Buba settings by default". */
export const basesDefaultsPatch = (): Record<string, unknown> => ({
  [BASES_ENABLED_KEY]: BASES_DEFAULTS.enabled,
  [BASES_FILE_LIMIT_KEY]: BASES_DEFAULTS.fileLimit,
  [BASES_DECIMAL_KEY]: BASES_DEFAULTS.decimalSign,
  [BASES_GROUP_KEY]: BASES_DEFAULTS.groupSign,
});
