/**
 * 换背景用的几张场景图，全是代码画的：雪夜小镇、圣诞小屋、星空。
 * 画好后整体虚一点，像相机对焦在人身上，再叠几颗清晰的光斑。
 */
import { seeded } from './fx.ts';
import type { Bg } from './options.ts';

type G = CanvasRenderingContext2D;

const cache = new Map<string, HTMLCanvasElement>();

/** 每个背景的主环境色（RGB 0..1），给 Light Wrap 和人物色温融合用 */
export const BG_TINT: Record<Bg, [number, number, number]> = {
  none: [1, 1, 1],
  blur: [1, 1, 1],
  town: [0.58, 0.74, 0.96],
  cabin: [1.0, 0.72, 0.48],
  galaxy: [0.72, 0.56, 0.98],
  tree: [1.0, 0.84, 0.6],
};

/** w × h 的背景图；同一种、同一尺寸只画一次 */
export function bgImage(bg: Bg, w: number, h: number): HTMLCanvasElement | null {
  if (bg === 'none' || bg === 'blur' || bg === 'tree') return null;
  const [W, H] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const key = `${bg}:${W}x${H}`;
  let c = cache.get(key);
  if (!c) {
    if (cache.size > 8) cache.clear();
    c = document.createElement('canvas');
    [c.width, c.height] = [W, H];
    PAINT[bg](c.getContext('2d')!, W, H);
    cache.set(key, c);
  }
  return c;
}

/** 动态背景叠加层：让静止的背景图轻轻“活”起来（飘雪、壁炉暖光呼吸、星芒闪烁） */
export function paintBgMotion(g: CanvasRenderingContext2D, bg: Bg, w: number, h: number, t: number) {
  if (bg === 'none' || bg === 'blur' || bg === 'tree') return;
  const u = Math.min(w, h);
  g.save();
  if (bg === 'town') {
    g.fillStyle = 'rgba(255,255,255,0.72)';
    for (let i = 0; i < 24; i++) {
      const f = (i * 0.618 + t * (0.04 + (i % 5) * 0.01)) % 1;
      const x = ((i * 0.371 + Math.sin(t * 0.5 + i) * 0.025 + 1) % 1) * w;
      const y = f * h;
      g.globalAlpha = 0.25 + (i % 4) * 0.14;
      g.beginPath();
      g.arc(x, y, u * (0.004 + (i % 3) * 0.002), 0, 7);
      g.fill();
    }
  } else if (bg === 'cabin') {
    const pulse = 0.16 + 0.08 * Math.sin(t * 5.2) + 0.04 * Math.sin(t * 11.7);
    g.globalCompositeOperation = 'lighter';
    const q = g.createRadialGradient(w * 0.1, h * 0.98, 0, w * 0.1, h * 0.98, u * 0.65);
    q.addColorStop(0, `rgba(255,155,65,${pulse.toFixed(3)})`);
    q.addColorStop(1, 'rgba(255,100,20,0)');
    g.fillStyle = q;
    g.fillRect(0, 0, w, h);
  } else if (bg === 'galaxy') {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 10; i++) {
      const tw = Math.pow(0.5 + 0.5 * Math.sin(t * (1.2 + i * 0.3) + i * 2.1), 4);
      const x = ((i * 0.618 + 0.13) % 1) * w;
      const y = ((i * 0.382 + 0.09) % 1) * h;
      g.globalAlpha = tw * 0.55;
      g.fillStyle = '#e8f0ff';
      g.beginPath();
      g.arc(x, y, u * 0.008 * (0.5 + tw), 0, 7);
      g.fill();
    }
  }
  g.restore();
}

/** 缩小再放大：模糊，不依赖 ctx.filter（Safari 没有） */
function soften(g: G, w: number, h: number, k: number) {
  const s = document.createElement('canvas');
  [s.width, s.height] = [Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))];
  const q = s.getContext('2d')!;
  q.imageSmoothingQuality = 'high';
  q.drawImage(g.canvas, 0, 0, s.width, s.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(s, 0, 0, w, h);
}

/** 光斑：中间淡、边上一圈亮，像镜头里虚掉的灯 */
function bokeh(g: G, x: number, y: number, r: number, color: string, a: number) {
  const q = g.createRadialGradient(x, y, 0, x, y, r);
  q.addColorStop(0, `${color}55`);
  q.addColorStop(0.78, `${color}88`);
  q.addColorStop(0.92, `${color}cc`);
  q.addColorStop(1, `${color}00`);
  g.globalAlpha = a;
  g.fillStyle = q;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
  g.globalAlpha = 1;
}

function glowDot(g: G, x: number, y: number, r: number, color: string, a = 1) {
  const q = g.createRadialGradient(x, y, 0, x, y, r);
  q.addColorStop(0, '#ffffff');
  q.addColorStop(0.2, color);
  q.addColorStop(1, `${color}00`);
  g.globalAlpha = a;
  g.fillStyle = q;
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.globalAlpha = 1;
}

function pine(g: G, x: number, base: number, hgt: number, body: string, snow: string) {
  const layers = 5;
  for (let i = 0; i < layers; i++) {
    const t = i / layers;
    const top = base - hgt * (0.25 + t * 0.75) - hgt * 0.1;
    const wid = hgt * (0.42 - t * 0.27);
    const bot = base - hgt * t * 0.72;
    g.fillStyle = body;
    g.beginPath();
    g.moveTo(x, top);
    g.lineTo(x + wid, bot);
    g.lineTo(x - wid, bot);
    g.fill();
    g.fillStyle = snow;
    g.beginPath();
    g.moveTo(x, top);
    g.lineTo(x + wid * 0.55, top + (bot - top) * 0.55);
    g.quadraticCurveTo(x, top + (bot - top) * 0.7, x - wid * 0.55, top + (bot - top) * 0.55);
    g.fill();
  }
  g.fillStyle = '#2a1a12';
  g.fillRect(x - hgt * 0.03, base - hgt * 0.04, hgt * 0.06, hgt * 0.08);
}

const PAINT: Record<Exclude<Bg, 'none' | 'blur' | 'tree'>, (g: G, w: number, h: number) => void> = {
  town(g, w, h) {
    const u = Math.min(w, h);
    const rnd = seeded(31);
    const horizon = h * 0.64;
    const sky = g.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#081530');
    sky.addColorStop(0.6, '#1d3768');
    sky.addColorStop(1, '#4a6aa0');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < (w * h) / 2600; i++) {
      g.globalAlpha = 0.2 + rnd() * 0.7;
      g.beginPath();
      g.arc(rnd() * w, rnd() * horizon * 0.85, 0.6 + Math.pow(rnd(), 5) * 2.2, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    // 月亮
    const [mx, my, mr] = [w * 0.8, h * 0.15, u * 0.055];
    const halo = g.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 5);
    halo.addColorStop(0, 'rgba(255,244,214,.45)');
    halo.addColorStop(1, 'rgba(255,244,214,0)');
    g.fillStyle = halo;
    g.fillRect(mx - mr * 5, my - mr * 5, mr * 10, mr * 10);
    g.fillStyle = '#fff6dc';
    g.beginPath();
    g.arc(mx, my, mr, 0, 7);
    g.fill();
    // 远处的雪山
    g.fillStyle = '#7d97c4';
    g.beginPath();
    g.moveTo(0, horizon);
    for (let x = 0; x <= w; x += 8) g.lineTo(x, horizon - u * (0.06 + 0.05 * Math.sin(x / u * 5 + 1) + 0.03 * Math.sin(x / u * 13)));
    g.lineTo(w, horizon);
    g.fill();
    // 一排小房子，窗户亮着
    let x = -u * 0.05;
    while (x < w) {
      const bw = u * (0.12 + rnd() * 0.1);
      const bh = u * (0.09 + rnd() * 0.09);
      const base = horizon + u * 0.015;
      g.fillStyle = rnd() < 0.5 ? '#1b2a4a' : '#24345a';
      g.fillRect(x, base - bh, bw, bh);
      g.fillStyle = '#eef4ff';
      g.beginPath();
      g.moveTo(x - u * 0.012, base - bh);
      g.lineTo(x + bw / 2, base - bh - u * 0.06);
      g.lineTo(x + bw + u * 0.012, base - bh);
      g.fill();
      for (let wy = base - bh + u * 0.02; wy < base - u * 0.025; wy += u * 0.035)
        for (let wx = x + u * 0.02; wx < x + bw - u * 0.03; wx += u * 0.04)
          if (rnd() < 0.7) {
            g.fillStyle = '#ffd58a';
            g.fillRect(wx, wy, u * 0.016, u * 0.018);
            glowDot(g, wx + u * 0.008, wy + u * 0.009, u * 0.03, '#ffb347', 0.5);
          }
      x += bw + u * (0.01 + rnd() * 0.04);
    }
    // 雪地
    const snow = g.createLinearGradient(0, horizon, 0, h);
    snow.addColorStop(0, '#c9d8f0');
    snow.addColorStop(1, '#f2f6ff');
    g.fillStyle = snow;
    g.fillRect(0, horizon + u * 0.01, w, h);
    // 两边的松树
    for (const [px, ph] of [[0.04, 0.62], [0.16, 0.42], [0.88, 0.55], [0.98, 0.7], [0.75, 0.32]] as const)
      pine(g, w * px, horizon + u * 0.1 + ph * u * 0.12, u * ph, '#123a35', '#e6f0ff');
    soften(g, w, h, 5);
    // 一串彩灯挂在上面，清晰些
    g.globalCompositeOperation = 'lighter';
    const colors = ['#ffcf6b', '#ff6b6b', '#7be0ff', '#a6ff8f'];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      glowDot(g, t * w, h * 0.06 + Math.sin(t * Math.PI) * h * 0.07, u * 0.025, colors[i % 4]!, 0.9);
    }
    for (let i = 0; i < 14; i++) bokeh(g, rnd() * w, rnd() * h * 0.6, u * (0.03 + rnd() * 0.05), '#ffe2a8', 0.35);
    g.globalCompositeOperation = 'source-over';
  },

  cabin(g, w, h) {
    const u = Math.min(w, h);
    const rnd = seeded(47);
    const wall = g.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#4a2a19');
    wall.addColorStop(1, '#2a170e');
    g.fillStyle = wall;
    g.fillRect(0, 0, w, h);
    // 木板墙
    for (let x = 0; x < w; x += u * 0.11) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '255,200,150' : '0,0,0'},${0.04 + rnd() * 0.05})`;
      g.fillRect(x, 0, u * 0.11, h);
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.fillRect(x, 0, u * 0.006, h);
    }
    // 窗户，外面下着雪
    const [wx, wy, ww, wh] = [w * 0.06, h * 0.1, u * 0.36, u * 0.42];
    const night = g.createLinearGradient(0, wy, 0, wy + wh);
    night.addColorStop(0, '#0d1c3c');
    night.addColorStop(1, '#3d5d8e');
    g.fillStyle = night;
    g.fillRect(wx, wy, ww, wh);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 90; i++) {
      g.globalAlpha = 0.4 + rnd() * 0.6;
      g.beginPath();
      g.arc(wx + rnd() * ww, wy + rnd() * wh, 1 + rnd() * 2.5, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#e8eef8';
    g.fillRect(wx, wy + wh - u * 0.05, ww, u * 0.05);
    g.strokeStyle = '#8a5a34';
    g.lineWidth = u * 0.022;
    g.strokeRect(wx, wy, ww, wh);
    g.beginPath();
    g.moveTo(wx + ww / 2, wy);
    g.lineTo(wx + ww / 2, wy + wh);
    g.moveTo(wx, wy + wh / 2);
    g.lineTo(wx + ww, wy + wh / 2);
    g.stroke();
    // 壁炉的火光，左下角
    const fire = g.createRadialGradient(w * 0.1, h * 1.02, 0, w * 0.1, h * 1.02, u * 0.6);
    fire.addColorStop(0, 'rgba(255,170,70,.85)');
    fire.addColorStop(0.4, 'rgba(255,110,40,.35)');
    fire.addColorStop(1, 'rgba(255,90,30,0)');
    g.fillStyle = fire;
    g.fillRect(0, 0, w, h);
    // 地板
    g.fillStyle = '#1f120b';
    g.fillRect(0, h * 0.9, w, h * 0.1);
    // 右边一棵圣诞树
    const [tx, tb, th] = [w * 0.86, h * 0.95, Math.min(h * 0.8, u * 0.95)];
    for (let i = 0; i < 5; i++) {
      const t = i / 5;
      const top = tb - th * (0.2 + t * 0.8);
      const wid = th * (0.34 - t * 0.22);
      g.fillStyle = i % 2 ? '#1c5a3a' : '#16492f';
      g.beginPath();
      g.moveTo(tx, top - th * 0.05);
      g.lineTo(tx + wid, tb - th * t * 0.75);
      g.lineTo(tx - wid, tb - th * t * 0.75);
      g.fill();
    }
    const lights: [number, number, string][] = [];
    const colors = ['#ffd36b', '#ff5f6d', '#7fd8ff', '#ffffff', '#ff9bd2'];
    for (let i = 0; i < 46; i++) {
      const t = rnd();
      const y = tb - th * 0.05 - t * th * 0.85;
      const half = th * 0.34 * (1 - t) * 0.95;
      lights.push([tx + (rnd() * 2 - 1) * half, y, colors[i % 5]!]);
    }
    for (const [x, y, c] of lights) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(x, y, u * 0.008, 0, 7);
      g.fill();
    }
    // 顶上一条松枝彩灯
    g.strokeStyle = '#1d4b30';
    g.lineWidth = u * 0.035;
    g.beginPath();
    g.moveTo(0, h * 0.04);
    g.quadraticCurveTo(w / 2, h * 0.16, w, h * 0.04);
    g.stroke();
    soften(g, w, h, 6);
    g.globalCompositeOperation = 'lighter';
    for (const [x, y, c] of lights) glowDot(g, x, y, u * 0.03, c, 0.8);
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const [x, y] = [t * w, h * 0.04 + 4 * t * (1 - t) * h * 0.06];
      glowDot(g, x, y + u * 0.02, u * 0.028, colors[i % 5]!, 0.9);
      bokeh(g, x + (rnd() - 0.5) * u * 0.08, y + u * (0.05 + rnd() * 0.08), u * (0.03 + rnd() * 0.04), colors[i % 5]!, 0.3);
    }
    for (let i = 0; i < 10; i++) bokeh(g, rnd() * w, h * (0.2 + rnd() * 0.6), u * (0.04 + rnd() * 0.06), '#ffcf8a', 0.22);
    g.globalCompositeOperation = 'source-over';
  },

  galaxy(g, w, h) {
    const u = Math.min(w, h);
    const rnd = seeded(59);
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#060818');
    bg.addColorStop(0.55, '#170d3a');
    bg.addColorStop(1, '#2a0f3e');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    // 星云
    for (const [x, y, r, c] of [
      [0.25, 0.3, 0.6, 'rgba(120,80,255,.22)'],
      [0.75, 0.55, 0.7, 'rgba(255,90,170,.16)'],
      [0.55, 0.15, 0.45, 'rgba(80,190,255,.16)'],
      [0.15, 0.85, 0.5, 'rgba(255,190,110,.12)'],
    ] as const) {
      const q = g.createRadialGradient(w * x, h * y, 0, w * x, h * y, u * r);
      q.addColorStop(0, c);
      q.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = q;
      g.fillRect(0, 0, w, h);
    }
    // 斜着的一条银河：密密的小星星
    for (let i = 0; i < (w * h) / 300; i++) {
      const t = rnd();
      const off = (rnd() + rnd() + rnd() - 1.5) * u * 0.22;
      const [x, y] = [t * w * 1.2 - w * 0.1, h * 0.9 - t * h * 0.8 + off];
      g.globalAlpha = 0.15 + rnd() * 0.5;
      g.fillStyle = rnd() < 0.2 ? '#ffd9f2' : '#dfe8ff';
      g.fillRect(x, y, 1.2, 1.2);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    soften(g, w, h, 2.5);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#ffffff';
    for (let i = 0; i < (w * h) / 1800; i++) {
      g.globalAlpha = 0.3 + rnd() * 0.7;
      g.beginPath();
      g.arc(rnd() * w, rnd() * h, 0.6 + Math.pow(rnd(), 6) * 2.6, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 12; i++) {
      const [x, y] = [rnd() * w, rnd() * h];
      const r = u * (0.012 + rnd() * 0.02);
      glowDot(g, x, y, r * 2.4, rnd() < 0.5 ? '#bcd6ff' : '#ffd6f0', 0.9);
      g.strokeStyle = 'rgba(255,255,255,.55)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x - r * 2.6, y);
      g.lineTo(x + r * 2.6, y);
      g.moveTo(x, y - r * 2.6);
      g.lineTo(x, y + r * 2.6);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};
