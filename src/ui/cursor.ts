import type { Cursor } from '../input/interpreter.ts';
import { OneEuroVec2 } from '../utils/oneEuro.ts';
import { $ } from './dom.ts';

/** 手势光标：用 1€ Filter 自适应平滑，静止极稳、快速挥手几乎零延迟 */
export class HandCursor {
  x = 0.5;
  y = 0.5;
  private to: Cursor | null = null;
  private el = $('cursor');
  private smooth = new OneEuroVec2({ minCutoff: 1.5, beta: 0.05 });

  set(c: Cursor | null) {
    if (c && !this.to) {
      [this.x, this.y] = [c.x, c.y];
      this.smooth.reset(c.x, c.y, performance.now() / 1000);
    }
    if (!c) this.smooth.reset();
    this.to = c;
    this.el.classList.toggle('on', c !== null);
    this.el.classList.toggle('down', c?.down ?? false);
  }
  get active() {
    return this.to;
  }
  /** 指着能点的东西时变大 */
  hot(on: boolean) {
    this.el.classList.toggle('hot', on);
  }
  tick(_dt: number) {
    if (!this.to) return;
    [this.x, this.y] = this.smooth.filter(this.to.x, this.to.y, performance.now() / 1000);
    this.el.style.transform = `translate(${this.x * innerWidth}px, ${this.y * innerHeight}px)`;
  }
}
