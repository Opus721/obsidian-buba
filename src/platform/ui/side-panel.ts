import './side-panel.css';

/** The two desktop page panels share their entrance and exit, without changing the page's width. */
export function sidePanelMotion(el: HTMLElement, open: boolean, done?: () => void): void {
  if (!open) {
    el.inert = true;
    el.addClass('is-exiting');
  }
  if (typeof el.animate !== 'function' || el.win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    done?.();
    return;
  }
  const frames = [
    { transform: 'translateX(100%)', opacity: 0.6 },
    { transform: 'translateX(0)', opacity: 1 },
  ];
  const anim = el.animate(open ? frames : frames.reverse(), {
    duration: 220,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    fill: 'forwards',
  });
  if (done) {
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      done();
    };
    anim.onfinish = finish;
    el.win.setTimeout(finish, 270);
  }
}
