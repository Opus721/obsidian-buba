//                                                                                                                    
//                                                                                                                 
//                                                                                                                   
//                                                                                                                 
//                                                                                                                   
//                                                                                                                
//                                                                                                                  
//                                                                                                        
import type { App, TAbstractFile } from 'obsidian';

/** The copy of a running change (platform/bases/backup.ts `Backup`): hears of the files that change makes. */
export interface MadeBy {
  made(path: string): void;
}

/**
 * The module just made this file (created or copied it) for the change whose copy is `backup`: that copy counts it as
 * its own. Without a copy nothing is marked: the file is no change's.
 */
export function madeByBuba<T extends TAbstractFile | string>(_app: App, file: T, backup?: MadeBy | null): T {
  backup?.made(typeof file === 'string' ? file : file.path);
  return file;
}
