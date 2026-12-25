import { TUNING } from '../input/interpreter.ts';

/**
 * 食指指着点：光标停在能点的东西上 dwellMs 就算点下，光标外圈转一圈进度。
 * 点下以后要先移开（或者换个东西）才会再点，免得一直指着连点。
 */
export class Dwell {
  private since = 0;
  private at: [number, number] | null = null;
  private spent = false;
  private el: HTMLElement;
  constructor(el: HTMLElement) {
    this.el = el;
  }

  /** 每帧调用：x、y 是光标的像素位置，hot 是光标下有没有能点的东西；返回 true 的那一帧算点下 */
  tick(on: boolean, hot: boolean, x: number, y: number, now: number): boolean {
    if (!on || !hot) return this.reset(), false;
    if (!this.at || Math.hypot(x - this.at[0], y - this.at[1]) > TUNING.dwellPx) {
      this.at = [x, y];
      this.since = now;
      this.spent = false;
    }
    const p = this.spent ? 0 : Math.min(1, (now - this.since) / TUNING.dwellMs);
    this.el.style.setProperty('--dwell', String(p));
    this.el.classList.toggle('dwell', p > 0.08);
    if (p >= 1) {
      this.spent = true;
      this.el.classList.remove('dwell');
      this.el.classList.add('pop');
      setTimeout(() => this.el.classList.remove('pop'), 260);
      return true;
    }
    return false;
  }
  private reset() {
    this.at = null;
    this.spent = false;
    this.el.classList.remove('dwell');
  }
}
