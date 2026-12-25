import type { Action } from '../state.ts';
import { $, wait } from './dom.ts';

type Step = { id: 'point' | 'open' | 'fist' | 'booth'; icon: string; title: string; note: string };
const STEPS: Step[] = [
  { id: 'point', icon: '☝️', title: '伸出食指，指着一个挂件停一秒', note: '外圈转满就点开了；捏一下也行' },
  { id: 'open', icon: '🖐', title: '张开手掌', note: '树会散成一片星河' },
  { id: 'fist', icon: '✊', title: '握拳', note: '星河会聚回成树' },
  { id: 'booth', icon: '✌️', title: '比个耶，保持一秒', note: '去拍一张照片，挂到树上' },
];
const SEEN = 'tree-guide-seen';

/**
 * 第一次打开摄像头时的手势引导：一次只教一个，做对了亮一下、响一声，接着教下一个。
 * 同一个浏览器只教一次，随时可以跳过。
 */
export class Guide {
  private el = $('guide');
  private card = this.el.querySelector<HTMLElement>('.card')!;
  private at = 0;
  private busy = false;
  private onDone: (booth: boolean) => void = () => {};
  /** 每做对一步调一次，用来响一声 */
  onPass: () => void = () => {};

  constructor() {
    $('guide-skip').addEventListener('click', () => this.finish());
  }
  get active() {
    return !this.el.hidden;
  }
  /** 教过了就不再教，直接返回 false */
  show(onDone: (booth: boolean) => void): boolean {
    try {
      if (localStorage.getItem(SEEN)) return false;
    } catch {
      /* 隐私模式读不了，照样教 */
    }
    this.onDone = onDone;
    this.at = 0;
    this.busy = false;
    this.el.hidden = false;
    this.render();
    return true;
  }
  feed(a: Action) {
    if (!this.active || this.busy) return;
    const want = STEPS[this.at]!.id;
    const ok = (want === 'point' && a.type === 'tap' && a.hand) || (want === 'open' && a.type === 'burst') || (want === 'fist' && a.type === 'gather') || (want === 'booth' && a.type === 'booth');
    if (a.type === 'booth') return this.finish(true);
    if (!ok) return;
    this.busy = true;
    this.card.classList.add('ok');
    this.onPass();
    void wait(1100).then(() => {
      if (!this.active) return;
      this.busy = false;
      this.at++;
      if (this.at >= STEPS.length) this.finish();
      else this.render();
    });
  }
  private render() {
    const s = STEPS[this.at]!;
    this.card.classList.remove('ok', 'in');
    void this.card.offsetWidth;
    this.card.classList.add('in');
    this.card.querySelector('b')!.textContent = s.icon;
    this.card.querySelector('strong')!.textContent = s.title;
    this.card.querySelector('small')!.textContent = s.note;
    this.el.querySelector('.dots')!.replaceChildren(
      ...STEPS.map((_, i) => Object.assign(document.createElement('i'), { className: i <= this.at ? 'on' : '' })),
    );
  }
  finish(booth = false) {
    if (!this.active) return;
    this.el.hidden = true;
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* 存不了就下次再教 */
    }
    this.onDone(booth);
  }
}
