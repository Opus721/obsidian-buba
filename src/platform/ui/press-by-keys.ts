/** Enter and Space on a focused element that is a button by its role press it, as on a `<button>`. */
export function pressByKeys(el: HTMLElement): void {
  el.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.isComposing || e.target !== el) return;
    e.preventDefault();
    el.click();
  });
}
