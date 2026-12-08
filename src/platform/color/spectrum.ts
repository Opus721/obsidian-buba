//                                                                                                          
//                                                                                                            
// under it. A press or a drag picks; arrows move by 1 % (hue by 1°), with Shift by 10. Every change of color
// reaches `onInput` at once; the window (picker.ts) waits for a pause before it applies one, as it did for the
// system picker on an iPhone.
import { hexToHsv, hsvToHex, type Hsv } from '../../core/color/hsv.ts';
import type { HexColor } from '../../core/color/value.ts';
import { t } from '../../core/i18n/dict/color.ts';
import './spectrum.css';

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
/** The knob's size, px: `--buba-spectrum-knob` in spectrum.css; its centre stays half of it inside the edges. */
const KNOB = 14;

export class Spectrum {
  readonly el: HTMLElement;
  readonly #sv: HTMLElement;
  readonly #hue: HTMLElement;
  readonly #onInput: (hex: HexColor) => void;
  #hsv: Hsv = { h: 0, s: 0, v: 0 };
  #hex: HexColor = '#000000';

  constructor(parent: HTMLElement, onInput: (hex: HexColor) => void) {
    this.#onInput = onInput;
    this.el = parent.createDiv({ cls: 'buba-color-spectrum' });
    this.#sv = this.el.createDiv({
      cls: 'buba-color-sv',
      attr: { role: 'slider', tabindex: 0, 'aria-label': t('colorWell') },
    });
    this.#sv.createDiv({ cls: 'buba-color-spectrum-thumb' });
    this.#hue = this.el.createDiv({
      cls: 'buba-color-hue',
      attr: { role: 'slider', tabindex: 0, 'aria-label': t('colorHue') },
    });
    this.#hue.createDiv({ cls: 'buba-color-spectrum-thumb' });
    this.#track(this.#sv, (x, y) => this.#set({ ...this.#hsv, s: x, v: 1 - y }));
    this.#track(this.#hue, (x) => this.#set({ ...this.#hsv, h: x * 360 }));
    this.#keys(this.#sv, (dx, dy) =>
      this.#set({ ...this.#hsv, s: clamp01(this.#hsv.s + dx / 100), v: clamp01(this.#hsv.v - dy / 100) }),
    );
    this.#keys(this.#hue, (dx) =>
      this.#set({ ...this.#hsv, h: Math.min(360, Math.max(0, this.#hsv.h + dx)) }),
    );
    this.#draw();
  }

  get value(): HexColor {
    return this.#hex;
  }

  /** Shows `hex` without telling anyone; a grey or black keeps the hue it had. */
  setHex(hex: HexColor): void {
    if (hex === this.#hex) return;
    const next = hexToHsv(hex);
    if (next.s === 0 || next.v === 0) next.h = this.#hsv.h;
    this.#hsv = next;
    this.#hex = hex;
    this.#draw();
  }

  #set(next: Hsv): void {
    this.#hsv = next;
    this.#draw();
    const hex = hsvToHex(next);
    if (hex === this.#hex) return;
    this.#hex = hex;
    this.#sv.setAttr('aria-valuetext', hex);
    this.#onInput(hex);
  }

  #draw(): void {
    const { h, s, v } = this.#hsv;
    this.el.setCssProps({
      '--buba-spectrum-hue': `${Math.round(h * 100) / 100}`,
      '--buba-spectrum-x': `${s}`,
      '--buba-spectrum-y': `${1 - v}`,
      '--buba-spectrum-hue-x': `${h / 360}`,
      '--buba-spectrum-color': this.#hex,
    });
    this.#sv.setAttr('aria-valuetext', this.#hex);
    this.#hue.setAttr('aria-valuetext', `${Math.round(h)}°`);
  }

  /* 
                                                                                                                      
                                                                                           
   */
  #track(area: HTMLElement, apply: (x: number, y: number) => void): void {
    area.addEventListener('pointerdown', (down: PointerEvent) => {
      if (down.button !== 0) return;
      down.preventDefault();
      area.focus({ preventScroll: true });
      const r = area.getBoundingClientRect();
      const half = KNOB / 2;
      const part = (at: number, start: number, size: number) =>
        clamp01((at - start - Math.min(half, size / 2)) / Math.max(1, size - KNOB));
      const at = (e: PointerEvent) =>
        apply(part(e.clientX, r.left, r.width), part(e.clientY, r.top, r.height));
      at(down);
      area.setPointerCapture(down.pointerId);
      const up = () => {
        area.removeEventListener('pointermove', at);
        area.removeEventListener('pointerup', up);
        area.removeEventListener('pointercancel', up);
      };
      area.addEventListener('pointermove', at);
      area.addEventListener('pointerup', up);
      area.addEventListener('pointercancel', up);
    });
  }

  #keys(area: HTMLElement, move: (dx: number, dy: number) => void): void {
    area.addEventListener('keydown', (e: KeyboardEvent) => {
      const step = e.shiftKey ? 10 : 1;
      const d = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }[e.key];
      if (!d) return;
      e.preventDefault();
      move(d[0]!, d[1]!);
    });
  }
}
