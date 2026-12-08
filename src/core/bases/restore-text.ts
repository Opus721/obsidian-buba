//                                                                                                                    
//                                                                                                                  
//                                                                                                    
import { t } from '../i18n/dict/bases.ts';
import { planFolders, type RestorePlan } from './backup.ts';

/* 
                                                                                                                  
                                                                                              
 */
export function keptBasesNote(plan: Pick<RestorePlan, 'keptBases'>): string | null {
  const kept = plan.keptBases ?? [];
  if (!kept.length) return null;
  const names = kept.map(({ dir, name, kept: files }) => {
    const file = files.find((f) => f.endsWith('.base') && !f.slice(dir.length + 1).includes('/'));
    return `«${name ?? (file ? file.slice(dir.length + 1, -'.base'.length) : dir)}»`;
  });
  return t('restoreBaseKept', { count: kept.length, names: names.join(', ') });
}

/**
 * The confirmation's lines for `plan`. `hold` — the words on the pause a restore of a start-up change sets (`null` —
 * the copy is not of one); `folders` — the folders the restore touches, as the window lists them.
 */
export function confirmLines(
  plan: RestorePlan,
  hold: string | null,
  folders: (dirs: readonly string[]) => string,
): string[] {
  const partial = plan.partial ?? [];
  const arrived = plan.arrived ?? [];
  const kept = keptBasesNote(plan);
  return [
    t('restoreText', { write: plan.write.length, trash: plan.trash.length }),
    ...(plan.move.length ? [t('restoreMoved', { count: plan.move.length })] : []),
    ...(partial.length ? [t('restorePartial', { count: partial.length })] : []),
    t('restoreFolders', { folders: folders(planFolders(plan)) }),
    // Bases the change made that keep rows or files added since stay, with their fields and views (S2-1).
    ...(kept ? [kept] : []),
    ...(plan.blind ? [t('restoreBlind')] : []),
    ...(hold !== null ? [hold] : []),
    ...(plan.later.length ? [t('restoreLater', { count: plan.later.length })] : []),
    ...(arrived.length ? [t('restoreArrived', { count: arrived.length })] : []),
  ];
}

/** What a restore did, as the notice after it reads it (platform/bases/backup.ts `RestoreResult`). */
export interface Restored extends Pick<RestorePlan, 'keptBases'> {
  written: number;
  moved: number;
  trashed: number;
  partly: readonly string[];
  later: readonly string[];
  arrived: readonly string[];
}

/**
 * The notice after a restore: what it did, then what it left and why. `sticky` — it names something left, so it stays
 * until closed. `names` — the files as the person knows them, joined.
 */
export function restoredNotice(
  r: Restored,
  names: (paths: readonly string[]) => string,
): { text: string; sticky: boolean } {
  const kept = keptBasesNote(r);
  const told = [
    ...(kept ? [kept] : []),
    ...(r.partly.length ? [t('restoreDonePartly', { count: r.partly.length, names: names(r.partly) })] : []),
    ...(r.later.length ? [t('restoreDoneLater', { count: r.later.length, names: names(r.later) })] : []),
    ...(r.arrived.length
      ? [t('restoreArrivedLeft', { count: r.arrived.length, names: names(r.arrived) })]
      : []),
  ];
  const done = t('restoreDone', { written: r.written, moved: r.moved, trashed: r.trashed });
  return { text: [done, ...told].join(' '), sticky: told.length > 0 };
}
