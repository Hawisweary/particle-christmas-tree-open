/** 预览图上的贴纸层：鼠标、触摸、捏合手势都能抓起来移动、缩放、旋转。 */
import { $ } from '../ui/dom.ts';
import { defaultSize, makeSticker } from './say.ts';
import type { Sticker, StickerKind } from './options.ts';
import { drawSticker, heightOf } from './stickers.ts';

interface Grab {
  s: Sticker;
  dx: number;
  dy: number;
}

export class Editor {
  stickers: Sticker[] = [];
  private el = $<HTMLCanvasElement>('sticker-canvas');
  private rect = new DOMRect(0, 0, 1, 1);
  private sel: number | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private grab: Grab | null = null;
  private snapX: number | null = null;
  private snapY: number | null = null;
  private pinch: { d: number; a: number; s: number; r: number } | null = null;
  private turning = false;
  private hand: (Grab & { size: number; roll: number; s0: number; r0: number }) | null = null;
  private dirty = true;
  private before: (() => void) | null = null;
  private penId: number | null = null;
  /** 写字模式：指针事件不再抓贴纸，交给这里 */
  pen: ((type: 'down' | 'move' | 'up', x: number, y: number) => void) | null = null;
  /** 贴纸画完之后再画的东西（正在写的一笔、火星），坐标是预览图的 CSS 像素 */
  overlay: ((g: CanvasRenderingContext2D, r: DOMRect) => void) | null = null;
  /** 点在空白照片区域时回调（用于多格照片单格重拍选中） */
  onEmpty: ((x: number, y: number) => void) | null = null;

  /** 每次改动前调用，外面用它存撤销记录 */
  constructor(onBefore: () => void) {
    this.before = onBefore;
    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* 指针已经释放 */
      }
      if (this.pen) {
        if (this.penId === null) {
          this.penId = e.pointerId;
          this.pen('down', e.clientX, e.clientY);
        }
        return;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) return this.startPinch();
      const s = this.selected;
      if (s) {
        const h = this.handles(s);
        if (Math.hypot(e.clientX - h.del.x, e.clientY - h.del.y) < 22) return this.remove(s.id);
        if (Math.hypot(e.clientX - h.turn.x, e.clientY - h.turn.y) < 24) {
          this.before?.();
          this.turning = true;
          this.startTurn(e.clientX, e.clientY, s);
          return;
        }
      }
      const hit = this.at(e.clientX, e.clientY, 8);
      this.select(hit?.id ?? null);
      if (hit) {
        this.before?.();
        this.grab = this.hold(hit, e.clientX, e.clientY);
      } else this.onEmpty?.(e.clientX, e.clientY);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.pen && e.pointerId === this.penId) return this.pen('move', e.clientX, e.clientY);
      if (this.pen) return;
      if (!this.pointers.has(e.pointerId)) {
        if (!this.pen) el.style.cursor = this.at(e.clientX, e.clientY, 8) ? 'grab' : '';
        return;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const s = this.selected;
      if (this.pinch && s && this.pointers.size === 2) {
        const [p, q] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        this.resize(s, (this.pinch.s * Math.hypot(q.x - p.x, q.y - p.y)) / this.pinch.d, this.pinch.r + Math.atan2(q.y - p.y, q.x - p.x) - this.pinch.a);
      } else if (this.turning && s && this.pinch) {
        const c = this.center(s);
        this.resize(s, (this.pinch.s * Math.hypot(e.clientX - c.x, e.clientY - c.y)) / this.pinch.d, this.pinch.r + Math.atan2(e.clientY - c.y, e.clientX - c.x) - this.pinch.a);
      } else if (this.grab) this.move(this.grab, e.clientX, e.clientY);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.penId) {
        this.penId = null;
        this.pen?.('up', e.clientX, e.clientY);
        return;
      }
      this.pointers.delete(e.pointerId);
      if (this.grab) this.settle(this.grab.s);
      this.grab = null;
      this.snapX = this.snapY = null;
      this.dirty = true;
      this.pinch = null;
      this.turning = false;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener(
      'wheel',
      (e) => {
        const s = this.selected;
        if (!s) return;
        e.preventDefault();
        this.resize(s, s.s * Math.exp(-e.deltaY * 0.0016), s.r);
      },
      { passive: false },
    );
  }

  get selected() {
    return this.stickers.find((s) => s.id === this.sel) ?? null;
  }
  select(id: number | null) {
    this.sel = id;
    this.dirty = true;
  }
  set(list: Sticker[]) {
    this.stickers = list;
    this.hand = null;
    this.grab = null;
    if (!this.selected) this.sel = null;
    this.dirty = true;
  }
  add(kind: StickerKind, clientX?: number, clientY?: number) {
    this.before?.();
    const n = this.stickers.length;
    const s = makeSticker(kind, 0.5 + (((n * 5) % 7) - 3) * 0.06, 0.34 + (((n * 3) % 5) - 2) * 0.06, defaultSize(kind));
    if (clientX !== undefined && clientY !== undefined) [s.x, s.y] = this.local(clientX, clientY);
    this.stickers.push(s);
    this.select(s.id);
    return s;
  }
  remove(id: number) {
    this.before?.();
    this.stickers = this.stickers.filter((s) => s.id !== id);
    this.select(null);
  }

  place(r: DOMRect) {
    this.rect = r;
    this.dirty = true;
  }
  get box() {
    return this.rect;
  }
  /** 外面画的东西变了，下一帧重画 */
  touch() {
    this.dirty = true;
  }
  /** 写字时光标换成十字 */
  set writing(on: boolean) {
    this.el.style.cursor = on ? 'crosshair' : '';
    if (on) this.select(null);
  }

  // ---- 坐标 ----
  private get unit() {
    return Math.min(this.rect.width, this.rect.height);
  }
  private local = (x: number, y: number): [number, number] => [(x - this.rect.x) / this.rect.width, (y - this.rect.y) / this.rect.height];
  private center = (s: Sticker) => ({ x: this.rect.x + s.x * this.rect.width, y: this.rect.y + s.y * this.rect.height });
  private at(x: number, y: number, slack: number): Sticker | null {
    for (let i = this.stickers.length - 1; i >= 0; i--) {
      const s = this.stickers[i]!;
      const c = this.center(s);
      const [dx, dy] = [x - c.x, y - c.y];
      const [co, si] = [Math.cos(-s.r), Math.sin(-s.r)];
      const w = s.s * this.unit;
      if (Math.abs(dx * co - dy * si) < w / 2 + slack && Math.abs(dx * si + dy * co) < (w * heightOf(s)) / 2 + slack) return s;
    }
    return null;
  }
  private handles(s: Sticker) {
    const c = this.center(s);
    const w = (s.s * this.unit) / 2 + 10;
    const h = (s.s * this.unit * heightOf(s)) / 2 + 10;
    const at = (x: number, y: number) => ({ x: c.x + x * Math.cos(s.r) - y * Math.sin(s.r), y: c.y + x * Math.sin(s.r) + y * Math.cos(s.r) });
    return { del: at(-w, -h), turn: at(w, h) };
  }

  // ---- 操作 ----
  private hold(s: Sticker, x: number, y: number): Grab {
    const c = this.center(s);
    return { s, dx: c.x - x, dy: c.y - y };
  }
  private move(g: Grab, x: number, y: number) {
    let [nx, ny] = this.local(x + g.dx, y + g.dy);
    const SNAP = 0.018;
    const guides = [1 / 3, 0.5, 2 / 3];
    this.snapX = this.snapY = null;
    for (const q of guides) {
      if (Math.abs(nx - q) < SNAP) {
        nx = q;
        this.snapX = q;
      }
      if (Math.abs(ny - q) < SNAP) {
        ny = q;
        this.snapY = q;
      }
    }
    [g.s.x, g.s.y] = [nx, ny];
    this.dirty = true;
  }
  private resize(s: Sticker, size: number, r: number) {
    s.s = Math.min(1.2, Math.max(0.05, size));
    s.r = r;
    this.dirty = true;
  }
  /** 放手时如果拖到照片外面，就当作扔掉 */
  private settle(s: Sticker) {
    if (s.x < -0.04 || s.x > 1.04 || s.y < -0.04 || s.y > 1.04) {
      this.stickers = this.stickers.filter((q) => q !== s);
      this.select(null);
    }
  }
  private startPinch() {
    const s = this.selected;
    this.grab = null;
    if (!s) return;
    const [p, q] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
    this.pinch = { d: Math.max(20, Math.hypot(q.x - p.x, q.y - p.y)), a: Math.atan2(q.y - p.y, q.x - p.x), s: s.s, r: s.r };
  }
  private startTurn(x: number, y: number, s: Sticker) {
    const c = this.center(s);
    this.pinch = { d: Math.max(8, Math.hypot(x - c.x, y - c.y)), a: Math.atan2(y - c.y, x - c.x), s: s.s, r: s.r };
  }

  // ---- 手势：捏住抓起，手往镜头靠近会变大，手腕转动会旋转 ----
  handDown(x: number, y: number, size: number, roll: number, fresh?: Sticker) {
    const s = fresh ?? this.at(x, y, 34);
    if (!s) return false;
    if (!fresh) this.before?.();
    this.select(s.id);
    this.hand = { ...this.hold(s, x, y), size, roll, s0: s.s, r0: s.r };
    if (fresh) this.hand.dx = this.hand.dy = 0;
    return true;
  }
  handMove(x: number, y: number, size: number, roll: number) {
    const h = this.hand;
    if (!h) return;
    this.move(h, x, y);
    // 小幅晃动不算，免得只想移动时忽大忽小
    const k = size / h.size;
    const grow = k > 1.12 ? k / 1.12 : k < 0.88 ? k / 0.88 : 1;
    const turn = roll - h.roll;
    const spin = Math.abs(turn) < 0.16 ? 0 : turn - Math.sign(turn) * 0.16;
    this.resize(h.s, h.s.s + (h.s0 * grow ** 1.3 - h.s.s) * 0.25, h.s.r + (h.r0 + spin - h.s.r) * 0.25);
  }
  handUp() {
    if (this.hand) this.settle(this.hand.s);
    this.hand = null;
    this.snapX = this.snapY = null;
    this.dirty = true;
  }
  get holding() {
    return this.hand !== null;
  }
  hovering(x: number, y: number) {
    return this.at(x, y, 34) !== null;
  }

  draw() {
    if (!this.dirty) return;
    this.dirty = false;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const c = this.el;
    // 画布比照片大一圈，拖出边缘也看得见
    const m = 60;
    const r = this.rect;
    const w = Math.round((r.width + m * 2) * dpr);
    const h = Math.round((r.height + m * 2) * dpr);
    if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
    Object.assign(c.style, { left: `${r.x - m}px`, top: `${r.y - m}px`, width: `${r.width + m * 2}px`, height: `${r.height + m * 2}px` });
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.translate(m, m);
    for (const s of this.stickers) {
      g.save();
      g.translate(s.x * r.width, s.y * r.height);
      g.rotate(s.r);
      drawSticker(g, s.kind, s.s * this.unit, s.text);
      g.restore();
    }
    if (this.overlay) {
      g.save();
      this.overlay(g, r);
      g.restore();
    }
    // 贴纸磁吸对齐参考线（居中与三分线）
    if (this.snapX !== null || this.snapY !== null) {
      g.save();
      g.strokeStyle = 'rgba(255,214,122,0.85)';
      g.lineWidth = 1.2;
      g.setLineDash([5, 5]);
      if (this.snapX !== null) {
        g.beginPath();
        g.moveTo(this.snapX * r.width, 0);
        g.lineTo(this.snapX * r.width, r.height);
        g.stroke();
      }
      if (this.snapY !== null) {
        g.beginPath();
        g.moveTo(0, this.snapY * r.height);
        g.lineTo(r.width, this.snapY * r.height);
        g.stroke();
      }
      g.restore();
    }
    const s = this.selected;
    if (!s) return;
    const bw = s.s * this.unit + 20;
    const bh = s.s * this.unit * heightOf(s) + 20;
    g.save();
    g.translate(s.x * r.width, s.y * r.height);
    g.rotate(s.r);
    g.lineWidth = 1.5;
    g.setLineDash([5, 5]);
    g.strokeStyle = 'rgba(0,0,0,.45)';
    g.strokeRect(-bw / 2 + 1, -bh / 2 + 1, bw, bh);
    g.strokeStyle = '#fff';
    g.strokeRect(-bw / 2, -bh / 2, bw, bh);
    g.setLineDash([]);
    const knob = (x: number, y: number, draw: () => void) => {
      g.save();
      g.translate(x, y);
      g.fillStyle = '#fff';
      g.shadowColor = 'rgba(0,0,0,.4)';
      g.shadowBlur = 5;
      g.beginPath();
      g.arc(0, 0, 12, 0, 7);
      g.fill();
      g.shadowColor = 'transparent';
      g.strokeStyle = '#1b2233';
      g.lineWidth = 2;
      g.lineCap = 'round';
      g.beginPath();
      draw();
      g.stroke();
      g.restore();
    };
    knob(-bw / 2, -bh / 2, () => {
      g.moveTo(-4, -4);
      g.lineTo(4, 4);
      g.moveTo(4, -4);
      g.lineTo(-4, 4);
    });
    knob(bw / 2, bh / 2, () => {
      g.arc(0, 0, 5, -0.6, 4);
      g.moveTo(4.5, -6.5);
      g.lineTo(4.6, -2.6);
      g.lineTo(0.8, -2.8);
    });
    g.restore();
  }
}
