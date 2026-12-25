import type { Feedback } from '../input/interpreter.ts';
import { store, type Screen } from '../state.ts';
import { THEMES } from '../themes.ts';
import { $ } from './dom.ts';

const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export const HINTS: Record<Screen, string> = {
  intro: '',
  story: '',
  tree: '🖐 散开　☝️ 指一秒点开　✌️ 拍照',
  galaxy: '✊ 聚拢　☝️ 点亮星 / 流星　✌️ 拍照',
  setup: '👍 拍照　↔️ 换道具\n☝️ 指一秒点按钮',
  countdown: '看镜头',
  preview: '🤏 抓贴纸　👍 挂上\n👎 重拍',
};

/** 右下角手势小窗：骨架、当前手势名、手边的进度环 */
export class Hud {
  private canvas = $<HTMLCanvasElement>('hud-canvas');
  private g = this.canvas.getContext('2d')!;
  private label = $('hud-label');
  private ring = $('ring');
  private arc = this.ring.querySelector<SVGCircleElement>('.arc')!;
  private video: HTMLVideoElement;
  private showVideo = false;
  private lastSeen = 0;
  private nagged = false;
  onLost: (() => void) | null = null;

  constructor(video: HTMLVideoElement) {
    this.video = video;
    const btn = $('hud-video');
    btn.addEventListener('click', () => {
      this.showVideo = !this.showVideo;
      btn.setAttribute('aria-pressed', String(this.showVideo));
      btn.textContent = this.showVideo ? '隐藏画面' : '显示画面';
    });
    store.subscribe(() => {
      $('hud-hint').textContent = HINTS[store.screen];
      if (store.screen === 'countdown') this.draw({ hand: null, label: '', pinching: false, cursor: null, hold: null, pen: null });
    });
  }

  status(text: string) {
    this.label.textContent = text;
    this.lastSeen = 0;
  }

  draw(f: Feedback) {
    const now = performance.now();
    const { g, canvas } = this;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    g.clearRect(0, 0, w, h);
    const v = this.video;
    const k = v.videoWidth ? Math.max(w / v.videoWidth, h / v.videoHeight) : 1;
    const vw = v.videoWidth * k;
    const vh = v.videoHeight * k;
    const ox = (w - vw) / 2;
    const oy = (h - vh) / 2;
    if (this.showVideo && v.videoWidth) {
      g.save();
      g.translate(w, 0);
      g.scale(-1, 1);
      g.globalAlpha = 0.75;
      g.drawImage(v, ox, oy, vw, vh);
      g.restore();
    }
    if (f.hand) {
      const pt = (i: number): [number, number] => {
        const p = f.hand!.landmarks[i]!;
        return [ox + (1 - p.x) * vw, oy + p.y * vh];
      };
      const tint = THEMES[store.settings.theme].accent;
      g.strokeStyle = tint;
      g.lineWidth = 1.6 * dpr;
      g.lineCap = 'round';
      g.globalAlpha = 0.7;
      g.beginPath();
      for (const [a, b] of BONES) {
        g.moveTo(...pt(a));
        g.lineTo(...pt(b));
      }
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      for (let i = 0; i < 21; i++) {
        g.beginPath();
        g.arc(...pt(i), (i % 4 === 0 && i ? 2.4 : 1.7) * dpr, 0, 7);
        g.fill();
      }
    }

    if (f.hand) {
      this.lastSeen = now;
      this.nagged = false;
    } else if (!this.lastSeen) this.lastSeen = now;
    const lost = now - this.lastSeen;
    this.label.textContent = f.hand ? f.label : store.screen === 'countdown' ? '先不看手势' : lost > 8000 ? '请靠近或开灯' : '把手举到镜头前';
    if (lost > 8000 && !this.nagged) {
      this.nagged = true;
      this.onLost?.();
    }

    this.ring.classList.toggle('on', f.hold !== null);
    if (f.hold) {
      this.ring.style.transform = `translate(${f.hold.x * innerWidth}px, ${f.hold.y * innerHeight}px)`;
      this.arc.style.strokeDashoffset = String(100 * (1 - f.hold.progress));
    }
  }
}
