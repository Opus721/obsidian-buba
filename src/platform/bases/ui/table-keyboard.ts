const watchers = new WeakMap<Document, { users: number; stop(): void }>();

/** Track WebView layout separately from Obsidian's keyboard report. On some phones both shrink the same viewport. */
export function watchPhoneTableKeyboard(doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  let watcher = watchers.get(doc);
  if (!watcher) {
    let width = win.innerWidth;
    let expanded = win.innerHeight;
    let reduction = 0;
    let applied = 0;
    const update = () => {
      const height = win.innerHeight;
      const native = parseFloat(
        win.getComputedStyle(doc.documentElement).getPropertyValue('--keyboard-height'),
      );
      const focused = doc.activeElement as HTMLElement | null;
      const typing =
        focused?.isContentEditable ||
        (focused?.matches('textarea, input') &&
          !focused.matches('[type="checkbox"], [type="radio"], [type="button"]'));
      // A focused cell or picker can resize the layout before Obsidian reports that the keyboard has opened.
      if (width !== win.innerWidth || height >= expanded || (!native && !reduction && !typing)) {
        width = win.innerWidth;
        expanded = height;
      }
      reduction = Math.max(0, expanded - height);
      const next = native > 0 ? reduction : 0;
      if (next === applied) return;
      applied = next;
      doc.body.toggleClass('has-buba-table-keyboard-reduction', !!applied);
      doc.body.setCssProps({
        '--buba-table-viewport-height': applied ? `${height}px` : '',
        '--buba-table-layout-reduction': applied ? `${reduction}px` : '',
      });
    };
    const Mutation = win.MutationObserver;
    const nativeStyle = Mutation && new Mutation(update);
    nativeStyle?.observe(doc.documentElement, { attributes: true, attributeFilter: ['style'] });
    win.addEventListener('resize', update);
    win.addEventListener('keyboardDidShow', update);
    win.addEventListener('keyboardDidHide', update);
    watcher = {
      users: 0,
      stop() {
        nativeStyle?.disconnect();
        doc.body.removeClass('has-buba-table-keyboard-reduction');
        win.removeEventListener('resize', update);
        win.removeEventListener('keyboardDidShow', update);
        win.removeEventListener('keyboardDidHide', update);
        doc.body.setCssProps({ '--buba-table-viewport-height': '', '--buba-table-layout-reduction': '' });
        watchers.delete(doc);
      },
    };
    watchers.set(doc, watcher);
  }
  const active = watcher;
  active.users++;
  return () => {
    if (--active.users === 0) active.stop();
  };
}
