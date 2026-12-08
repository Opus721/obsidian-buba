//                                                                                                                    
//                                                                                                           
//                                                                                                                    
//                                                                                                                   
//                                                                                                             
//                                                                                                                 
//                                                                                                        
import type { App, Editor, TFile } from 'obsidian';

interface BasesInstance {
  createAndEmbedBase?: (editor: unknown) => Promise<void> | void;
}

interface InternalPlugins {
  internalPlugins?: { getPluginById?(id: string): { instance?: BasesInstance } | null };
}

/** The editor Obsidian hands to `createAndEmbedBase`: the editor of a Markdown view or embed. */
interface CoreEditor {
  editorComponent?: { file?: TFile | null };
}

/**
 * Takes Obsidian's «Insert new base» over for the notes `ours` accepts: `insert(editor, file)` runs instead.
 * Returns the undo (the plugin's own method put back); `null` when the method is not there.
 */
export function takeOverBaseInsert(
  app: App,
  ours: (file: TFile) => boolean,
  insert: (editor: Editor, file: TFile) => Promise<void>,
): (() => void) | null {
  const instance = (app as App & InternalPlugins).internalPlugins?.getPluginById?.('bases')?.instance;
  const original = instance?.createAndEmbedBase;
  if (!instance || typeof original !== 'function') return null;
  const own = function (this: unknown, editor: unknown): Promise<void> | void {
    const file = (editor as CoreEditor | null)?.editorComponent?.file;
    if (file && ours(file)) return insert(editor as Editor, file);
    return original.call(this, editor);
  };
  instance.createAndEmbedBase = own;
  return () => {
    if (instance.createAndEmbedBase === own) instance.createAndEmbedBase = original;
  };
}
