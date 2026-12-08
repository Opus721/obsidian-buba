const running = new WeakMap<HTMLElement, Animation[]>();
const timing = { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

/** Measure the old page before replacing it, then reveal the new one after placement. */
export function prepareSettingsPage(el: HTMLElement, transition: boolean): () => void {
  const doc = el.ownerDocument;
  const ownedFocus = transition && el.contains(doc.activeElement);
  const before =
    transition &&
    typeof el.animate === 'function' &&
    !el.win.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? el.offsetHeight
      : 0;
  // The old motion may still be partway through a resize when Back is pressed.
  for (const animation of running.get(el) ?? []) animation.cancel();
  running.delete(el);

  return () => {
    const focused = doc.activeElement;
    if (ownedFocus && (!focused?.isConnected || focused === doc.body)) {
      const back = el.querySelector<HTMLElement>('.buba-base-pop-head button');
      if (!back) el.tabIndex = -1;
      (back ?? el).focus({ preventScroll: true });
    }
    if (!before) return;
    const after = el.offsetHeight;
    const animations: Animation[] = [];
    if (after !== before)
      animations.push(el.animate([{ height: `${before}px` }, { height: `${after}px` }], timing));
    for (const child of Array.from(el.children))
      if (!child.hasClass('buba-base-pop-head') && !child.hasClass('buba-base-pop-head-rule'))
        animations.push(child.animate([{ opacity: 0 }, { opacity: 1 }], timing));
    running.set(el, animations);
  };
}
