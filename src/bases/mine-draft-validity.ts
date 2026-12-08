import type { FieldSchema } from '../core/bases/fields.ts';
import type { EditOutcome } from '../core/bases/values.ts';
import { t } from '../core/i18n/dict/bases.ts';

interface DraftFields {
  baseId: string | null;
  fields: readonly FieldSchema[];
  editableKey(field: FieldSchema): string | null;
}

export interface InvalidDraftInput {
  text: string;
  label: string;
  reason: Extract<EditOutcome, { error: string }>['error'];
}

/** The invalid edit lives as long as the draft, even when its original editor is folded or unmounted. */
const inputs = new WeakMap<DraftFields, Map<string, InvalidDraftInput>>();

export function draftFieldKey(baseId: string, field: FieldSchema): string {
  return JSON.stringify([baseId, field.id, field.type, field.prop]);
}

export function draftInputErrors(model: DraftFields): Map<string, InvalidDraftInput> {
  let invalid = inputs.get(model);
  if (!invalid) inputs.set(model, (invalid = new Map<string, InvalidDraftInput>()));
  return invalid;
}

/** A discard closes every source's draft. Submitting only considers the active source. */
export function hasInvalidMineDraftField(model: DraftFields): boolean {
  return !!inputs.get(model)?.size;
}

export function invalidMineDraftIssue(model: DraftFields): { prop: string; message: string } | null {
  const invalid = inputs.get(model);
  const baseId = model.baseId;
  if (!baseId || !invalid?.size) return null;
  for (const field of model.fields) {
    const item = invalid.get(draftFieldKey(baseId, field));
    if (item && model.editableKey(field))
      return { prop: field.prop, message: item.label + ': ' + t(item.reason) };
  }
  return null;
}

export function invalidMineDraftProperty(model: DraftFields): string | null {
  return invalidMineDraftIssue(model)?.prop ?? null;
}
