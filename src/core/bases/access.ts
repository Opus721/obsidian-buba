import { newerBaseVersion, type BaseInfo } from './base.ts';

export type BaseAction = 'row-write' | 'structure-write' | 'view-write' | 'lock-change';
export type BaseRefusal = 'newer-format' | 'legacy-lock' | 'structure-lock';

/*                                                                                  */
export function baseRefusal(
  base: Pick<BaseInfo, 'locked' | 'lockScope' | 'version' | 'unread'> | undefined,
  action: BaseAction,
  newer = false,
): BaseRefusal | null {
  if (newer || newerBaseVersion(base)) return 'newer-format';
  if (base?.locked !== true || action === 'lock-change') return null;
  if (base.lockScope === 'structure') return action === 'row-write' ? null : 'structure-lock';
  return action === 'view-write' ? null : 'legacy-lock';
}
