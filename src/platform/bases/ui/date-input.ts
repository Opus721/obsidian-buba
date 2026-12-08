import { editDateInput, type DateInputMask, type MaskEdit } from '../../../core/bases/date-input.ts';

/** Keep native text selection/navigation and clipboard shortcuts, mask edits before they reach the field. */
export function bindDateInput(input: HTMLInputElement, mask: DateInputMask): () => void {
  let accepted = input.value;
  let pending: { edit: MaskEdit | null } | null = null;
  input.inputMode = 'numeric';
  const edited = (insert: string, deletion: 'backward' | 'forward' | null, paste = false) =>
    editDateInput(
      input.value,
      input.selectionStart ?? input.value.length,
      input.selectionEnd ?? input.value.length,
      insert,
      deletion,
      mask,
      paste,
    );
  const take = (edit: MaskEdit | null) => {
    if (!edit) return;
    input.value = accepted = edit.text;
    input.setSelectionRange(edit.caret, edit.caret);
  };
  input.addEventListener('beforeinput', (event) => {
    pending = null;
    if (event.inputType === 'insertFromPaste') return; // The paste listener has the clipboard even on WebKit.
    const deletion =
      event.inputType === 'deleteContentBackward'
        ? 'backward'
        : event.inputType === 'deleteContentForward'
          ? 'forward'
          : null;
    if (event.inputType.startsWith('insert') || deletion) {
      if (!deletion && event.data === null) return; // Autofill/drop supplies its actual value with input.
      const edit = edited(event.data ?? '', deletion);
      if (event.cancelable === false) {
        pending = { edit };
        return;
      }
      event.preventDefault();
      take(edit);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  input.addEventListener('paste', (event) => {
    pending = null;
    event.preventDefault();
    take(edited(event.clipboardData?.getData('text/plain') ?? '', null, true));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Autofill and engines without cancellable beforeinput: validate the replacement as a whole.
  input.addEventListener('input', () => {
    if (pending) {
      const { edit } = pending;
      pending = null;
      input.value = accepted;
      take(edit);
      return;
    }
    if (input.value === accepted) return;
    const value = input.value;
    let start = 0;
    while (start < accepted.length && start < value.length && accepted[start] === value[start]) start++;
    let suffix = 0;
    while (
      suffix < accepted.length - start &&
      suffix < value.length - start &&
      accepted[accepted.length - suffix - 1] === value[value.length - suffix - 1]
    )
      suffix++;
    const edit = editDateInput(
      accepted,
      start,
      accepted.length - suffix,
      value.slice(start, value.length - suffix),
      null,
      mask,
      false,
    );
    input.value = accepted;
    take(edit);
  });
  return () => {
    accepted = input.value;
    pending = null;
  };
}
