// One plain-text write through the selected window's public Clipboard API. No file or native bridge access.
export class ClipboardUnavailable extends Error {
  constructor() {
    super('Clipboard is unavailable');
    this.name = 'ClipboardUnavailable';
  }
}

export async function writeClipboardText(text: string, targetWindow?: Window): Promise<void> {
  const clipboard = targetWindow ? targetWindow.navigator?.clipboard : globalThis.navigator?.clipboard;
  if (!clipboard || typeof clipboard.writeText !== 'function') throw new ClipboardUnavailable();
  await clipboard.writeText(text);
}
