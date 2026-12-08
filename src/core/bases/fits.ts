//                                                                                                              
//                                                                                                                
//                                                                                                                 
//                                                                                                                  
//        
import { parseCivil } from './dates.ts';
import type { FieldType } from './fields.ts';
import { parseLink } from './links.ts';
import { parseRepeat } from './repeat.ts';
import { asList } from './values.ts';

export function fitsType(type: FieldType, raw: unknown): boolean {
  switch (type) {
    case 'number':
    case 'uid':
      return typeof raw === 'number' && Number.isFinite(raw);
    case 'date':
    case 'created':
    case 'edited':
      return parseCivil(raw) !== null;
    case 'checkbox':
      return typeof raw === 'boolean';
    case 'url':
    case 'email':
      return typeof raw === 'string';
    case 'phone':
      // Digits typed without a plus or spaces are read by YAML as a number: still a phone.
      return typeof raw === 'string' || (typeof raw === 'number' && Number.isFinite(raw));
    case 'relation':
      return asList(raw).some((v) => parseLink(v) !== null);
    case 'repeat':
      return parseRepeat(raw) !== null;
    default:
      return true;
  }
}

/** The values of a relation the type can read: links to rows; text and numbers left by a type change are not. */
export function relationLinks(raw: unknown): unknown[] {
  return asList(raw).filter((v) => parseLink(v) !== null);
}
