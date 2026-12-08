//                                                                                                               
//                                                                                                              
//                                                                                                              
//                                                     
import { Notice } from 'obsidian';
import { t } from '../../../core/i18n/dict/bases.ts';
import type { BaseRefusal } from '../../../core/bases/access.ts';
import { BaseLocked, isNewerBase } from '../read-only.ts';

/* 
                                                                                                                       
                                                                    
 */
export function told(work: Promise<unknown>, what: string): Promise<void> {
  return work.then(
    () => undefined,
    (error: unknown) => {
      if (isNewerBase(error)) {
        console.warn(`Buba: ${what} not saved: the base is read-only here`, error);
        return void new Notice(t('newerBaseNotice'));
      }
      if (error instanceof BaseLocked) return void new Notice(lockNotice(error.reason));
      console.error(`Buba: ${what} not saved`, error);
      new Notice(t('saveFailed'));
    },
  );
}

/*                                                                                                              */
export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message || error.name : String(error).replace(/^\w*Error:\s*/, '');

export function lockNotice(reason: BaseRefusal | null): string {
  if (reason === 'newer-format') return t('newerBaseNotice');
  return reason === 'structure-lock' ? t('structureLockedNotice') : t('baseLockedNotice');
}
