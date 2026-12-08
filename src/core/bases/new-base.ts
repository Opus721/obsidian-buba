//                                                                                                              
//                                                                                                           
//                                                                                                         
//                                                   
import type { BaseInfo } from './base.ts';
import type { FieldSchema } from './fields.ts';
import { basePaths, rowsFilter, safeName, VIEW_TYPE } from './paths.ts';

export interface NewBase {
  info: BaseInfo;
  fields: FieldSchema[];
  /** Vault path of the `.base` file. */
  file: string;
  /** Its YAML as data; the platform writes it with Obsidian's `stringifyYaml`. */
  yaml: Record<string, unknown>;
}

export interface NewBaseInput {
  id: string;
  name: string;
  created: number;
  parent: string | null;
  /** Names in the current language: the view, a base without a name. */
  viewName: string;
  untitled: string;
}

export function newBase(input: NewBaseInput): NewBase {
  const name = input.name.trim() || input.untitled;
  const info: BaseInfo = { id: input.id, name, created: new Date(input.created).toISOString() };
  if (input.parent) info.parent = input.parent;
  const yaml = {
    filters: { and: [rowsFilter(input.id)] },
    views: [{ type: VIEW_TYPE, name: input.viewName, order: ['title'] }],
  };
  return {
    info,
    fields: [],
    file: `${basePaths(input.id).dir}/${baseFileName(name, input.id)}`,
    yaml,
  };
}

/** The `.base` file name of a base called `name`: the name made safe for every system. */
export const baseFileName = (name: string, fallback: string): string => `${safeName(name, fallback)}.base`;

/** An embed of a base's `.base` file, as a page holds it: the whole path, so another file of that name never stands in. */
export const baseEmbed = (path: string): string => `![[${path}]]`;
