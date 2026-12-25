/**
 * 点开树顶的星星：一个信封从星星里飞出来，正面写着收信人，翻到背面等人来拆。
 * 按住封口往上拉（或者点一下、食指指着停一秒）就拆开，贺卡滑出来、转正、翻开。
 * 每一刻长什么样只由 t（进了这一步几秒）和 pull（封口拉开多少）决定。
 */
import { drawCover, drawFlap, drawFlapInside, drawFront, drawInside, drawPage, drawPocket, prep } from './card-art.ts';
import { $ } from './dom.ts';
import { letters, parseLetter, schedule } from './writing.ts';

export interface CardText {
  to: string;
  /** 贺卡里的抬头 */
  dear: string;
  title: string;
  message: string;
  signature: string;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** 时间 t 在 [a, b] 里走到几成，两头慢中间快 */
const ramp = (t: number, a: number, b: number) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const outCubic = (x: number) => 1 - (1 - clamp(x)) ** 3;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** 飞出来的几个时刻（秒）：开始、长到原大、开始翻面、翻完 */
const IN = { from: 0.3, big: 1.05, turn: 1.5, end: 2.1 } as const;
/** 拆开以后：贺卡抽出来、转正放大、翻开、写字 */
const OUT = { slid: 0.8, up: 1.6, turn: 1.55, end: 2.6, read: 2.15 } as const;
/** 拉过这么多松手就算拆开，不够就弹回去 */
const PULL_OPEN = 0.3;

type State = 'off' | 'arrive' | 'sealed' | 'open';

export class Envelope {
  private state: State = 'off';
  private t = 0;
  private pull = 0;
  private vel = 0;
  /** 松手后封口要去哪 */
  private goal = 0;
  private drag: { id: number; y: number; from: number; moved: boolean } | null = null;
  private wantOpen = false;
  private raf = 0;
  private last = 0;
  private text: CardText = { to: '', dear: '', title: '', message: '', signature: '' };
  private size = { w: 0, h: 0, pw: 0, ph: 0, wide: true };
  private jobs: (() => void)[] = [];
  private painted = '';
  private dust: { x: number; y: number; vx: number; vy: number; t: number; life: number; r: number; c: string }[] = [];
  private burst = false;
  /** 贺卡里的每个字，和它从开始写算起第几秒出现 */
  private chars: HTMLElement[] = [];
  private due: number[] = [];
  /** 写到第几个字了 */
  private pen = 0;
  /** 这封信写完过一遍，再打开就直接看 */
  private written = false;

  private root = $('letter');
  private hit = $<HTMLButtonElement>('env');
  private el = Object.fromEntries(['front', 'inside', 'pocket', 'flap', 'lining'].map((k) => [k, $<HTMLCanvasElement>(`env-${k}`)])) as Record<'front' | 'inside' | 'pocket' | 'flap' | 'lining', HTMLCanvasElement>;
  private glow = $('env-glow');
  private card = $('card');
  private cover = $('card-cover');
  private dustCv = $<HTMLCanvasElement>('env-dust');
  private h: { close: () => void; sound: (what: 'tear' | 'slide' | 'open') => void };

  constructor(h: { close: () => void; sound: (what: 'tear' | 'slide' | 'open') => void }) {
    this.h = h;
    const b = this.hit;
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.drag || (this.state !== 'sealed' && this.state !== 'arrive')) return;
      this.drag = { id: e.pointerId, y: e.clientY, from: this.pull, moved: false };
      b.setPointerCapture(e.pointerId);
    });
    b.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const up = d.y - e.clientY;
      if (Math.abs(up) > 8) d.moved = true;
      if (this.state !== 'sealed' || !d.moved) return;
      // 封口的尖儿大致跟着手指走；往下拽只会松一点点
      this.pull = clamp(d.from + up / (this.size.h * 1.05), 0, 1);
      if (this.pull > 0.94) this.release(true);
    });
    const up = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      if (e.type === 'pointercancel') this.release(false);
      else this.release(!d.moved || this.pull > PULL_OPEN);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    // 键盘：回车或空格
    b.addEventListener('click', (e) => e.detail === 0 && this.open());
    this.card.addEventListener('click', () => this.state === 'open' && this.t > OUT.read && !this.skip() && this.h.close());
    let timer = 0;
    addEventListener('resize', () => {
      if (this.state === 'off') return;
      clearTimeout(timer);
      timer = window.setTimeout(() => this.layout(), 120);
      this.place();
    });
  }

  setText(t: CardText) {
    if ((Object.keys(t) as (keyof CardText)[]).every((k) => t[k] === this.text[k])) return;
    if (t.message !== this.text.message || t.dear !== this.text.dear) this.written = false;
    this.text = t;
    this.compose();
    if (this.state !== 'off') this.layout();
  }

  /** 把话拆成一个个字摆好位置，先都看不见；写的时候只是一个个亮出来，不会挤来挤去 */
  private compose() {
    const { dear, to, message, signature } = this.text;
    const { paras, closing, short } = parseLetter(message);
    this.chars = [];
    const lines: string[][] = [];
    const fill = (el: HTMLElement, line: string) => {
      const cs = letters(line);
      if (cs.length) lines.push(cs);
      const spans = cs.map((c, i) => {
        const s = document.createElement('span');
        s.textContent = c;
        // 汉字和字母数字挨着的地方留一点空
        const next = cs[i + 1] ?? '';
        if ((/[a-z0-9]/i.test(c) && /[\u4e00-\u9fff]/.test(next)) || (/[\u4e00-\u9fff]/.test(c) && /[a-z0-9]/i.test(next))) s.className = 'gap';
        return s;
      });
      this.chars.push(...spans);
      const tail = document.createElement('em');
      tail.append(...spans.slice(-4));
      el.replaceChildren(...spans.slice(0, -4), tail);
      return el;
    };
    const head = dear || to;
    $('l-to').toggleAttribute('data-zh', /[\u4e00-\u9fff]/.test(head));
    fill($('l-to'), head);
    const p = (line: string, end = false) => {
      const el = document.createElement('p');
      if (end) el.className = 'end';
      return fill(el, line);
    };
    $('l-message').replaceChildren(...paras.map((l) => p(l)), ...closing.map((l) => p(l, true)));
    fill($('l-sign'), signature);
    $('card-text').toggleAttribute('data-short', short);
    this.due = schedule(lines, closing.length + (signature ? 1 : 0));
    this.rewind();
  }
  private rewind() {
    this.pen = this.written ? this.chars.length : 0;
    this.chars.forEach((c) => c.classList.toggle('on', this.written));
  }
  /** 写到现在这一刻该有的字 */
  private write() {
    const t = this.t - OUT.read - 0.3;
    const from = this.pen;
    while (this.pen < this.chars.length && this.due[this.pen]! <= t) this.chars[this.pen++]!.classList.add('on');
    if (this.pen === from) return;
    // 字多到要滑动时，跟着写到的地方往下走
    const box = $('card-text');
    const c = this.chars[this.pen - 1]!;
    if (box.hasAttribute('data-more')) box.scrollTop = Math.max(box.scrollTop, c.offsetTop + c.offsetHeight * 2.5 - box.clientHeight * 0.88);
    if (this.pen === this.chars.length) this.done();
  }
  private done() {
    this.written = true;
    $('close-hint').textContent = '点任意处关闭';
  }
  get writing() {
    return this.state === 'open' && !this.written;
  }
  /** 正在写的时候点一下：剩下的一起显示。刚开始写的那一秒多半是误点，不算。返回要不要拦下这一下 */
  skip() {
    if (!this.writing) return false;
    if (this.t > OUT.read + 1.2) {
      for (const c of this.chars.slice(this.pen)) c.classList.add('on');
      this.pen = this.chars.length;
      this.done();
    }
    return true;
  }

  /** 信封到了、还没拆 */
  get sealed() {
    return this.state === 'arrive' || this.state === 'sealed';
  }

  show() {
    this.state = 'arrive';
    this.t = this.pull = this.vel = this.goal = 0;
    this.drag = null;
    this.wantOpen = this.burst = false;
    this.dust = [];
    this.root.removeAttribute('data-read');
    this.rewind();
    this.root.dataset.step = 'arrive';
    $('env-hint').lastElementChild!.textContent = $('app').dataset.camera === 'on' ? '往上拉开，或用食指指着停一秒' : '按住封口，往上拉开';
    $('close-hint').textContent = '点旁边关闭';
    this.layout();
    cancelAnimationFrame(this.raf);
    this.last = 0;
    this.raf = requestAnimationFrame(this.loop);
  }
  hide() {
    if (this.state === 'off') return;
    this.state = 'off';
    this.drag = null;
    this.hit.blur();
    delete this.root.dataset.step;
    $('close-hint').textContent = '点任意处关闭';
  }
  /** 拆开；还在飞的时候先记着，到了就拆 */
  open() {
    if (this.state === 'arrive') this.wantOpen = true;
    else if (this.state === 'sealed') this.release(true);
  }
  /** 手指着屏幕某处停了一秒：在信封附近就拆开；正在拆就等它拆完。返回要不要拦下这一下 */
  tap(x: number, y: number) {
    if (this.sealed) {
      const { w, h } = this.size;
      if (Math.abs(x - 0.5) * innerWidth > w * 0.62 || Math.abs(y - 0.5) * innerHeight > h * 0.72) return false;
      this.open();
      return true;
    }
    // 写字的时候手多半还举着，不算
    return this.writing || (this.state === 'open' && this.t < OUT.end);
  }

  private release(open: boolean) {
    this.drag = null;
    if (this.state === 'arrive') {
      this.wantOpen ||= open;
      return;
    }
    if (this.state !== 'sealed') return;
    if (open && this.goal !== 1) this.h.sound('tear');
    this.goal = open ? 1 : 0;
  }

  // ---------- 大小和画面 ----------

  private measure() {
    const [vw, vh] = [innerWidth, innerHeight];
    const w = Math.min(vw * 0.86, vh * 0.66, 700);
    const wide = vw / vh > 1.05;
    // 竖着的手机上只看得到一页，卡片做长一点，字能大一号
    const ratio = wide ? 1.4 : 1.56;
    const ph = Math.min(vh * 0.8, vw * (wide ? 0.44 : 0.9) * ratio, 820);
    this.size = { w: Math.round(w), h: Math.round(w / 1.42), pw: Math.round(ph / ratio), ph: Math.round(ph), wide };
  }
  private layout() {
    this.measure();
    const { w, h, pw, ph } = this.size;
    const s = this.root.style;
    s.setProperty('--ew', `${w}px`);
    s.setProperty('--eh', `${h}px`);
    s.setProperty('--pw', `${pw}px`);
    s.setProperty('--ph', `${ph}px`);
    this.fit();
    const key = [w, h, pw, ph, devicePixelRatio, this.text.to, this.text.title].join('|');
    if (key === this.painted) return;
    this.painted = key;
    // 一帧画一样，不让镜头推近的时候卡一下
    const paint = (cv: HTMLCanvasElement, cw: number, ch: number, fn: (g: CanvasRenderingContext2D, w: number, h: number) => void) => () => fn(prep(cv, cw, ch), cw, ch);
    const e = this.el;
    this.jobs = [
      paint(e.front, w, h, (g) => drawFront(g, w, h, this.text.to.replace(/[,，]\s*$/, ''))),
      paint(e.pocket, w, h, drawPocket),
      paint(e.flap, w, h, drawFlap),
      paint(e.inside, w, h, drawInside),
      paint(e.lining, w, h, drawFlapInside),
      paint($<HTMLCanvasElement>('card-front'), pw, ph, (g) => drawCover(g, pw, ph, this.text.title)),
      paint($<HTMLCanvasElement>('card-right'), pw, ph, (g) => drawPage(g, pw, ph, 'left')),
      paint($<HTMLCanvasElement>('card-left'), pw, ph, (g) => drawPage(g, pw, ph, 'right')),
    ];
  }
  /** 放得下的最大字号；缩到底还放不下就能上下滑 */
  private fit() {
    const box = $('card-text');
    const { ph } = this.size;
    const set = (px: number) => box.style.setProperty('--fs', `${px.toFixed(2)}px`);
    const over = () => box.scrollHeight > box.clientHeight + 1;
    box.removeAttribute('data-tail');
    let lo = Math.min(ph * 0.047, Math.max(12, ph * 0.0215));
    let hi = ph * 0.047;
    set(hi);
    if (over()) {
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        set(mid);
        if (over()) hi = mid;
        else lo = mid;
      }
      hi = lo;
    }
    // 哪一段最后一行只剩一两个字：小一丁点能避开就小一丁点，不行就让段尾四个字一起换行
    const lonely = (px: number) =>
      [...box.querySelectorAll<HTMLElement>('#l-message p:not(.end)')].some((p) => {
        const c = [...p.querySelectorAll('span')].at(-1);
        return !!c && p.offsetHeight > px * 2.5 && c.offsetLeft + c.offsetWidth - p.offsetLeft < px * 3.6;
      });
    let px = hi;
    set(px);
    while (lonely(px) && px > hi * 0.96) set((px -= hi * 0.01));
    if (lonely(px)) {
      box.setAttribute('data-tail', '');
      for (set((px = hi)); over() && px > lo * 0.94; ) set((px -= hi * 0.01));
    }
    box.toggleAttribute('data-more', over());
    box.scrollTop = 0;
  }

  // ---------- 每一帧 ----------

  private loop = (now: number) => {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
    this.last = now;
    this.jobs.shift()?.();
    // 关掉以后等淡出放完再停
    if (this.state === 'off') {
      if (getComputedStyle(this.root).opacity === '0') return this.stow();
    } else this.step(dt);
    this.place();
    this.drawDust(dt);
    this.raf = requestAnimationFrame(this.loop);
  };

  /** 淡出以后把每一层都收起来：不挡着点星星，也不占显卡 */
  private stow() {
    for (const el of [...Object.values(this.el), this.card, $('card-left'), $('card-front')]) el.style.visibility = 'hidden';
    this.dustCv.width = 0;
    this.dust = [];
    this.root.removeAttribute('data-read');
  }

  private step(dt: number) {
    // 等不及先点了，就飞快一点
    this.t += dt * (this.state === 'arrive' && (this.wantOpen || this.drag) ? 2.6 : 1);
    if (this.state === 'arrive' && this.t >= IN.end) {
      this.state = 'sealed';
      this.root.dataset.step = 'sealed';
      this.t = 0;
      if (this.drag) this.drag = { ...this.drag, moved: false };
      if (this.wantOpen) this.release(true);
    }
    if (this.writing) this.write();
    if (this.state !== 'sealed') return;
    if (!this.drag) {
      // 弹簧：拉开时利落，没拉够就轻轻弹回去
      this.vel += ((this.goal - this.pull) * 70 - this.vel * 13) * dt;
      this.pull = clamp(this.pull + this.vel * dt, 0, 1);
    } else this.vel = 0;
    if (this.goal === 1 && this.pull > 0.975) {
      this.pull = 1;
      this.state = 'open';
      this.root.dataset.step = 'open';
      // 写字的时候不提示，免得抢眼
      $('close-hint').textContent = this.written ? '点任意处关闭' : '';
      this.t = 0;
      this.h.sound('slide');
    }
  }

  private place() {
    const { w, h, pw, ph, wide } = this.size;
    if (!w) return;
    const { state, t } = this;
    const e = this.el;
    const arriving = state === 'arrive';
    const out = state === 'open' || (state === 'off' && this.pull === 1) ? t : -1;
    // 飞出来：从星星那么小转着长大，先给看正面，再翻到背面
    const grow = arriving ? outCubic((t - IN.from) / (IN.big - IN.from)) : 1;
    const turn = arriving ? -200 * (1 - grow) + 180 * ramp(t, IN.turn, IN.end) : 180;
    // 贺卡抽出来以后，信封整个往下滑出画面
    const sink = out < 0 ? 0 : ramp(out, 0, OUT.slid) * 0.42 + ramp(out, OUT.slid - 0.05, OUT.up + 0.1) * (innerHeight / 2 / h + 0.75);
    const bob = arriving || out >= 0 ? 0 : Math.sin(t * 1.5) * h * 0.012;
    const base = `perspective(${Math.round(w * 2.6)}px) translate3d(0,${(sink * h + bob).toFixed(2)}px,0) rotateZ(${(-6 * (1 - grow)).toFixed(2)}deg) scale(${(0.06 + 0.94 * grow).toFixed(4)})`;
    const front = Math.cos((turn * Math.PI) / 180) > 0;
    const gone = out < 0 ? 0 : ramp(out, OUT.slid, OUT.up);
    const seen = arriving ? clamp((t - IN.from) / 0.2) : out > OUT.up + 0.1 ? 0 : 1;
    const put = (el: HTMLElement, on: boolean, extra: string, z: number) => {
      el.style.visibility = on && seen > 0 ? 'visible' : 'hidden';
      if (!on) return;
      el.style.transform = base + extra;
      el.style.opacity = String(seen);
      el.style.zIndex = String(z);
    };
    put(e.front, front, ` rotateY(${turn.toFixed(2)}deg)`, 3);
    const rear = ` rotateY(${(turn - 180).toFixed(2)}deg)`;
    put(e.inside, !front, rear, 0);
    put(e.pocket, !front, rear, 3);
    // 没人动的时候，封口隔一会儿自己掀起一点，提示能拉
    const hint = state === 'sealed' && !this.drag && this.goal === 0 ? 0.075 * Math.max(0, Math.sin(t * 2.1 - 0.6)) ** 4 : 0;
    const lift = Math.max(this.pull, hint) * 180;
    const flap = `${rear} translateY(${-h / 2}px) rotateX(${lift.toFixed(2)}deg) translateY(${h / 2}px)`;
    put(e.flap, !front && lift < 90, flap, 4);
    put(e.lining, !front && lift >= 90, flap, 1);
    e.flap.style.filter = `brightness(${(1 + 0.35 * Math.sin((lift * Math.PI) / 180)).toFixed(3)})`;
    e.lining.style.filter = `brightness(${(0.55 + 0.45 * (lift / 180)).toFixed(3)})`;
    // 袋口透出的光
    const lit = clamp(this.pull * 1.6) * (1 - gone);
    this.glow.style.opacity = lit.toFixed(3);
    this.glow.style.transform = `translate3d(0,${(sink * h - h * 0.42).toFixed(1)}px,0) scale(${(0.6 + 0.5 * lit).toFixed(3)})`;

    // 贺卡：横着躺在信封里，抽出来以后转正、放大到眼前，再翻开
    const c = this.card.style;
    const inside = !front && (out >= 0 || this.pull > 0.02);
    c.visibility = inside ? 'visible' : 'hidden';
    if (!inside) return;
    const small = (w * 0.93) / ph;
    const slide = out < 0 ? 0 : ramp(out, 0.02, OUT.slid);
    const rise = out < 0 ? 0 : ramp(out, OUT.slid - 0.12, OUT.up);
    const open = out < 0 ? 0 : ramp(out, OUT.turn, OUT.end);
    const y = mix(sink * h - slide * h * 1.02, 0, rise);
    const x = wide ? (open * pw) / 2 : 0;
    const flat = open > 0.999 ? '' : `perspective(${Math.round(w * 2.6)}px) `;
    c.transform = `${flat}translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) rotateZ(${(-90 * (1 - rise)).toFixed(2)}deg) scale(${mix(small, 1, rise).toFixed(4)})`;
    c.zIndex = rise > 0 ? '6' : '2';
    // 封口刚掀开一条缝时，里面是暗的
    c.filter = out < 0 ? `brightness(${mix(0.3, 1, ramp(this.pull, 0.15, 0.95)).toFixed(3)})` : '';
    const deg = open * 180;
    this.cover.style.transform = `perspective(${pw * 5}px) rotateY(${(-deg).toFixed(2)}deg)`;
    $('card-front').style.visibility = deg < 90 ? '' : 'hidden';
    $('card-left').style.visibility = deg < 90 ? 'hidden' : 'visible';
    this.cover.style.filter = open > 0 && open < 1 ? `brightness(${(1 - 0.3 * Math.sin((deg * Math.PI) / 180)).toFixed(3)})` : '';
    if (state !== 'open') return;
    if (out > OUT.read && !this.root.hasAttribute('data-read')) {
      this.root.setAttribute('data-read', '');
      this.h.sound('open');
    }
  }

  /** 拆开那一下从袋口扬起的金粉 */
  private drawDust(dt: number) {
    const cv = this.dustCv;
    if (!this.burst && this.pull > 0.55) {
      this.burst = true;
      const { w, h } = this.size;
      for (let i = 0; i < 90; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2;
        const v = h * (0.5 + 1.5 * Math.random());
        this.dust.push({ x: innerWidth / 2 + (Math.random() - 0.5) * w * 0.7, y: innerHeight / 2 - h * (0.2 + 0.25 * Math.random()), vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, life: 1 + 1.6 * Math.random(), r: 0.8 + 1.9 * Math.random() ** 2, c: Math.random() < 0.7 ? '#ffd97a' : '#fff6dc' });
      }
    }
    if (!this.dust.length) {
      if (cv.width) cv.width = 0;
      return;
    }
    if (cv.width !== innerWidth || cv.height !== innerHeight) [cv.width, cv.height] = [innerWidth, innerHeight];
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, cv.width, cv.height);
    g.globalCompositeOperation = 'lighter';
    this.dust = this.dust.filter((p) => (p.t += dt) < p.life);
    for (const p of this.dust) {
      const drag = Math.exp(-dt * 2.4);
      p.vx = p.vx * drag + Math.sin(p.t * 3 + p.r * 9) * 8 * dt;
      p.vy = p.vy * drag + 46 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const k = p.t / p.life;
      const a = Math.min(1, p.t * 8) * (1 - k) * (0.55 + 0.45 * Math.sin(p.t * 14 + p.r * 20));
      g.fillStyle = p.c;
      for (const [m, q] of [[1, 1], [3.2, 0.16]] as const) {
        g.globalAlpha = a * q;
        g.beginPath();
        g.arc(p.x, p.y, p.r * m, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
}
