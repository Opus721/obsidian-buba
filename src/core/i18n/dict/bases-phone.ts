// Labels of the bases module on a phone added after its main dictionary (bases.ts) was frozen for other work: the way
//                                                                                                                    
// Shared by the core and the interface.
import { translator, type Dictionary } from '../index.ts';

const en = {
  cmdShowInTree: 'Bases — show in the tree',
  treeTab: 'Bases',
  sortedGroupOnly: 'The view is sorted: the row moved to the group, and the sort sets its place there.',
  rowMovedToGroup: 'The row moved to another group.',
  sortedGroupsOnly:
    'The view is sorted: a row moves to another group only, and the sort sets its place there.',
};

export const strings: Dictionary<typeof en> = {
  en,
  ru: {
    cmdShowInTree: 'Базы — показать в дереве',
    treeTab: 'Базы',
    sortedGroupOnly: 'Вид отсортирован: строка перенесена в группу, место в ней задаёт сортировка.',
    rowMovedToGroup: 'Строка перенесена в другую группу.',
    sortedGroupsOnly:
      'Вид отсортирован: строку можно перенести только в другую группу, место в ней задаёт сортировка.',
  },
};

export const t = translator(strings);
