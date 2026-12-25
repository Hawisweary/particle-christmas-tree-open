/** 贴纸全部用矢量画，放多大都清楚。单位：宽约为 1，中心在原点，y 向下。 */
import type { Sticker, StickerKind } from './options.ts';

type G = CanvasRenderingContext2D;
const SERIF = '"Songti SC","STSong","Noto Serif SC","SimSun",serif';
const HAND = '"Kaiti SC","STKaiti","KaiTi",cursive';

/** 每种贴纸的高宽比，用来画选框和判断点中 */
export const RATIO: Record<StickerKind, number> = {
  hat: 0.86, antlers: 0.8, bow: 0.78, star: 0.98, heart: 0.92, flake: 1, bell: 1.1, gift: 1.05, candy: 1.5, tree: 1.35, ginger: 1.15, snowman: 1.35, moon: 1.05, holly: 0.8, text: 0.2,
};
export const heightOf = (s: Sticker) => (s.kind === 'text' ? Math.max(0.1, 1.25 / Math.max(1, textUnits(s.text ?? ''))) : RATIO[s.kind]);
const textUnits = (t: string) => [...t].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.55 : 1), 0);

const grad = (g: G, x0: number, y0: number, x1: number, y1: number, ...c: string[]) => {
  const q = g.createLinearGradient(x0, y0, x1, y1);
  c.forEach((s, i) => q.addColorStop(i / (c.length - 1), s));
  return q;
};
const ball = (g: G, x: number, y: number, r: number, light: string, mid: string, dark: string) => {
  const q = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r * 1.05);
  q.addColorStop(0, light);
  q.addColorStop(0.5, mid);
  q.addColorStop(1, dark);
  g.fillStyle = q;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
};
const path = (g: G, d: string, fill: string | CanvasGradient) => {
  g.fillStyle = fill;
  g.fill(new Path2D(d));
};
const fluff = (g: G, pts: [number, number, number][]) => {
  for (const [x, y, r] of pts) ball(g, x, y + r * 0.12, r, '#d9dfe8', '#cfd6e2', '#aab4c6');
  for (const [x, y, r] of pts) ball(g, x, y, r * 0.96, '#ffffff', '#f7f9fc', '#dfe5ee');
};
const starPath = (R: number, r: number, n = 5) => {
  const p = new Path2D();
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const q = i % 2 ? r : R;
    p.lineTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  p.closePath();
  return p;
};

const DRAW: Record<Exclude<StickerKind, 'text'>, (g: G) => void> = {
  hat(g) {
    path(g, 'M-.36 .24 C-.34 -.1 -.16 -.4 .1 -.41 C.3 -.42 .42 -.24 .45 .02 C.38 -.06 .33 -.1 .27 -.1 C.32 .02 .35 .14 .36 .24 Z', grad(g, -0.3, -0.4, 0.35, 0.25, '#f0414e', '#cf1f2f', '#8f0f1f'));
    path(g, 'M.27 -.1 C.2 -.16 .1 -.16 .02 -.1 C.12 -.1 .22 -.02 .3 .12 Z', 'rgba(90,5,15,.45)');
    path(g, 'M-.24 .08 C-.2 -.12 -.08 -.3 .06 -.34 C-.06 -.2 -.14 -.06 -.16 .1 Z', 'rgba(255,255,255,.18)');
    fluff(g, [[0.45, 0.06, 0.095]]);
    fluff(g, [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4].map((x, i) => [x, 0.29 + 0.018 * Math.cos(x * 4) + (i % 2) * 0.008, 0.094]));
  },
  antlers(g) {
    g.lineCap = g.lineJoin = 'round';
    for (const s of [-1, 1]) {
      g.save();
      g.scale(s, 1);
      const bone = new Path2D('M.12 .3 C.14 .1 .3 .06 .36 -.08 C.4 -.18 .38 -.28 .42 -.36 M.2 .08 C.14 -.02 .14 -.12 .18 -.22 M.33 -.03 C.28 -.12 .28 -.2 .3 -.28 M.3 .05 C.38 .04 .44 0 .47 -.08');
      for (const [w, c] of [[0.085, '#5b3518'], [0.065, '#9a6434'], [0.02, 'rgba(255,225,180,.5)']] as const) {
        g.lineWidth = w;
        g.strokeStyle = c;
        g.stroke(bone);
      }
      path(g, 'M.16 .3 C.24 .12 .42 .12 .47 .2 C.42 .33 .28 .38 .16 .3 Z', grad(g, 0.2, 0.12, 0.4, 0.34, '#b57a45', '#7d4d26'));
      path(g, 'M.22 .28 C.28 .18 .38 .17 .42 .21 C.38 .29 .3 .32 .22 .28 Z', '#f3b9b0');
      g.restore();
    }
    g.lineWidth = 0.05;
    g.strokeStyle = '#b3202e';
    g.beginPath();
    g.ellipse(0, 0.42, 0.34, 0.12, 0, Math.PI * 1.08, Math.PI * 1.92);
    g.stroke();
    ball(g, -0.05, 0.28, 0.035, '#ff9a9a', '#d8202f', '#8a0f1a');
    ball(g, 0.04, 0.27, 0.035, '#ff9a9a', '#d8202f', '#8a0f1a');
  },
  bow(g) {
    for (const s of [-1, 1]) {
      g.save();
      g.scale(s, 1);
      path(g, 'M.02 .02 C.12 .12 .2 .26 .34 .34 L.25 .36 L.22 .39 C.12 .3 .04 .18 0 .06 Z', grad(g, 0, 0, 0.3, 0.4, '#a01626', '#d32b3c'));
      path(g, 'M0 0 C.12 -.3 .46 -.38 .48 -.12 C.5 .14 .16 .12 0 .02 Z', grad(g, 0.05, -0.3, 0.4, 0.1, '#f0505e', '#c81e30', '#8f1020'));
      path(g, 'M.09 -.04 C.18 -.2 .36 -.24 .38 -.1 C.38 .02 .2 .02 .09 -.04 Z', '#7d0d1b');
      g.restore();
    }
    path(g, 'M-.07 -.08 Q0 -.11 .07 -.08 Q.095 0 .07 .085 Q0 .11 -.07 .085 Q-.095 0 -.07 -.08 Z', grad(g, -0.07, -0.08, 0.07, 0.08, '#ff6a76', '#b81829'));
  },
  star(g) {
    g.fillStyle = grad(g, -0.4, -0.4, 0.4, 0.4, '#fff3c4', '#ffcf5a', '#e58f1c');
    g.lineJoin = 'round';
    g.lineWidth = 0.07;
    g.strokeStyle = g.fillStyle;
    const p = starPath(0.44, 0.2);
    g.stroke(p);
    g.fill(p);
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      g.fillStyle = 'rgba(160,80,0,.2)';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * 0.46, Math.sin(a) * 0.46);
      g.lineTo(Math.cos(a + 0.628) * 0.21, Math.sin(a + 0.628) * 0.21);
      g.fill();
    }
  },
  heart(g) {
    path(g, 'M0 .42 C-.62 .04 -.5 -.42 -.22 -.42 C-.08 -.42 0 -.32 0 -.24 C0 -.32 .08 -.42 .22 -.42 C.5 -.42 .62 .04 0 .42 Z', grad(g, -0.3, -0.4, 0.25, 0.4, '#ff7d90', '#e62a48', '#a30f2a'));
    path(g, 'M-.37 -.12 C-.38 -.26 -.3 -.34 -.2 -.34 C-.27 -.27 -.31 -.2 -.31 -.1 C-.32 -.06 -.36 -.06 -.37 -.12 Z', 'rgba(255,255,255,.65)');
  },
  flake(g) {
    g.lineCap = 'round';
    for (const [w, c] of [[0.075, 'rgba(60,120,200,.55)'], [0.045, '#ffffff']] as const) {
      g.strokeStyle = c;
      g.lineWidth = w;
      for (let i = 0; i < 6; i++) {
        g.save();
        g.rotate((i * Math.PI) / 3);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -0.45);
        for (const [y, l] of [[0.2, 0.1], [0.31, 0.12]] as const) for (const s of [-1, 1]) {
          g.moveTo(0, -y);
          g.lineTo(s * l, -y - l * 0.75);
        }
        g.stroke();
        g.restore();
      }
    }
  },
  bell(g) {
    ball(g, 0, 0.4, 0.085, '#ffe7a8', '#d8912a', '#7c4a0e');
    path(g, 'M-.36 .32 C-.26 .18 -.28 -.02 -.22 -.16 C-.16 -.3 -.08 -.34 0 -.34 C.08 -.34 .16 -.3 .22 -.16 C.28 -.02 .26 .18 .36 .32 Q.38 .39 .3 .39 L-.3 .39 Q-.38 .39 -.36 .32 Z', grad(g, -0.34, 0, 0.34, 0, '#b86f14', '#ffd774', '#fff0bd', '#eda52e', '#9a5a0e'));
    path(g, 'M-.3 .24 L.3 .24 L.32 .28 L-.32 .28 Z', 'rgba(120,60,0,.35)');
    g.save();
    g.translate(0, -0.37);
    g.scale(0.62, 0.62);
    DRAW.bow(g);
    g.restore();
  },
  gift(g) {
    g.fillStyle = grad(g, -0.4, 0, 0.4, 0.4, '#d83a49', '#9c1426');
    g.fillRect(-0.38, -0.06, 0.76, 0.54);
    g.fillStyle = grad(g, -0.45, -0.2, 0.45, 0, '#ef5563', '#b81d30');
    g.beginPath();
    g.roundRect(-0.43, -0.2, 0.86, 0.17, 0.03);
    g.fill();
    g.fillStyle = 'rgba(60,0,10,.25)';
    g.fillRect(-0.38, -0.03, 0.76, 0.03);
    g.fillStyle = grad(g, -0.07, 0, 0.07, 0, '#ffe9a9', '#f0b840', '#c98718');
    g.fillRect(-0.075, -0.2, 0.15, 0.68);
    g.save();
    g.translate(0, -0.28);
    for (const s of [-1, 1]) {
      g.save();
      g.scale(s, 1);
      path(g, 'M0 .08 C.04 -.2 .36 -.28 .36 -.06 C.36 .06 .14 .1 0 .08 Z', grad(g, 0, -0.2, 0.3, 0.1, '#ffe9a9', '#e3a22c'));
      path(g, 'M.07 .03 C.1 -.08 .26 -.14 .27 -.05 C.27 .02 .15 .05 .07 .03 Z', '#a86d10');
      g.restore();
    }
    ball(g, 0, 0.04, 0.065, '#fff1c2', '#eab03c', '#b1740f');
    g.restore();
  },
  candy(g) {
    const p = new Path2D('M-.02 .68 L-.02 -.32 C-.02 -.74 .44 -.74 .4 -.28');
    g.lineCap = 'round';
    g.lineWidth = 0.24;
    g.strokeStyle = 'rgba(80,0,10,.35)';
    g.stroke(p);
    g.lineWidth = 0.2;
    g.strokeStyle = '#fffaf2';
    g.stroke(p);
    g.save();
    g.lineCap = 'butt';
    g.lineWidth = 0.2;
    g.strokeStyle = '#d3212f';
    g.setLineDash([0.12, 0.13]);
    g.stroke(p);
    g.restore();
    g.lineWidth = 0.035;
    g.strokeStyle = 'rgba(255,255,255,.6)';
    g.translate(-0.05, 0);
    g.stroke(p);
  },
  tree(g) {
    g.fillStyle = '#7a4b26';
    g.fillRect(-0.07, 0.48, 0.14, 0.17);
    for (const [y, w, h] of [[0.5, 0.48, 0.42], [0.24, 0.39, 0.4], [0, 0.29, 0.4]] as const) {
      path(g, `M0 ${y - h} L${w} ${y} Q${w * 0.7} ${y + 0.05} ${w * 0.5} ${y} Q${w * 0.25} ${y + 0.06} 0 ${y} Q${-w * 0.25} ${y + 0.06} ${-w * 0.5} ${y} Q${-w * 0.7} ${y + 0.05} ${-w} ${y} Z`, grad(g, -w, y - h, w, y, '#4bb98e', '#1b7a5c', '#0c4a3a'));
      g.strokeStyle = 'rgba(235,250,255,.85)';
      g.lineWidth = 0.03;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-w * 0.94, y - 0.005);
      g.quadraticCurveTo(-w * 0.7, y + 0.045, -w * 0.5, y);
      g.quadraticCurveTo(-w * 0.25, y + 0.055, 0, y);
      g.quadraticCurveTo(w * 0.25, y + 0.055, w * 0.5, y);
      g.stroke();
    }
    for (const [x, y, c] of [[-0.2, 0.4, 0], [0.12, 0.36, 1], [0.3, 0.44, 0], [-0.1, 0.14, 1], [0.16, 0.12, 0], [0.02, -0.14, 1], [-0.28, 0.17, 0]] as const)
      ball(g, x, y, 0.045, c ? '#fff0bd' : '#ffb3b3', c ? '#f0b23a' : '#d8202f', c ? '#a86a0c' : '#860d18');
    g.save();
    g.translate(0, -0.46);
    g.scale(0.36, 0.36);
    DRAW.star(g);
    g.restore();
  },
  ginger(g) {
    const body = new Path2D('M0 -.54 C.17 -.54 .25 -.42 .24 -.29 C.23 -.21 .2 -.17 .16 -.13 C.28 -.12 .4 -.14 .46 -.05 C.5 .05 .42 .12 .32 .11 L.2 .1 C.2 .2 .26 .3 .3 .4 C.33 .52 .22 .58 .13 .54 C.06 .5 .04 .4 0 .34 C-.04 .4 -.06 .5 -.13 .54 C-.22 .58 -.33 .52 -.3 .4 C-.26 .3 -.2 .2 -.2 .1 L-.32 .11 C-.42 .12 -.5 .05 -.46 -.05 C-.4 -.14 -.28 -.12 -.16 -.13 C-.2 -.17 -.23 -.21 -.24 -.29 C-.25 -.42 -.17 -.54 0 -.54 Z');
    g.fillStyle = grad(g, -0.4, -0.5, 0.4, 0.5, '#d9964f', '#b76e2e', '#8c4c1a');
    g.fill(body);
    g.lineWidth = 0.028;
    g.strokeStyle = '#7a4016';
    g.stroke(body);
    g.strokeStyle = '#fff8ec';
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = 0.026;
    g.stroke(new Path2D('M-.43 -.09 l.04 .05 l-.04 .05 l.04 .05 M.43 -.09 l-.04 .05 l.04 .05 l-.04 .05 M-.28 .42 l.05 .035 l.045 -.04 l.05 .035 M.28 .42 l-.05 .035 l-.045 -.04 l-.05 .035 M-.09 -.25 Q0 -.17 .09 -.25'));
    for (const x of [-0.085, 0.085]) ball(g, x, -0.35, 0.028, '#5a3518', '#2c1608', '#1a0c03');
    for (const [y, c] of [[-0.03, '#d8202f'], [0.1, '#2c8f5f']] as const) ball(g, 0, y, 0.04, '#ffffff', c, '#400');
  },
  snowman(g) {
    ball(g, 0, 0.34, 0.31, '#ffffff', '#eef4fb', '#b4c6dd');
    ball(g, 0, -0.1, 0.22, '#ffffff', '#f1f6fc', '#b9cae0');
    g.fillStyle = '#23272f';
    g.beginPath();
    g.roundRect(-0.15, -0.6, 0.3, 0.27, 0.02);
    g.fill();
    g.beginPath();
    g.roundRect(-0.24, -0.36, 0.48, 0.055, 0.025);
    g.fill();
    g.fillStyle = '#c92535';
    g.fillRect(-0.15, -0.42, 0.3, 0.055);
    for (const x of [-0.075, 0.075]) ball(g, x, -0.15, 0.024, '#555', '#15181d', '#000');
    path(g, 'M-.01 -.11 L.17 -.07 L0 -.045 Z', '#f08a2c');
    path(g, 'M-.2 .02 Q0 .12 .2 .02 L.21 .1 Q0 .2 -.21 .1 Z', grad(g, -0.2, 0, 0.2, 0.15, '#e8404f', '#a81526'));
    path(g, 'M.07 .12 L.19 .1 L.22 .33 L.1 .34 Z', '#b91a2c');
    for (const y of [0.24, 0.38]) ball(g, 0, y, 0.026, '#555', '#15181d', '#000');
  },
  moon(g) {
    path(g, 'M.12 -.47 C-.3 -.47 -.48 -.2 -.46 .06 C-.44 .38 -.14 .54 .14 .48 C.28 .45 .38 .36 .44 .26 C.14 .34 -.1 .16 -.1 -.08 C-.1 -.26 0 -.4 .12 -.47 Z', grad(g, -0.4, -0.4, 0.3, 0.45, '#fff8d8', '#ffdf86', '#eab04a'));
    for (const [x, y, s] of [[0.2, -0.16, 0.22], [0.36, 0.04, 0.12]] as const) {
      g.save();
      g.translate(x, y);
      g.scale(s, s);
      DRAW.star(g);
      g.restore();
    }
  },
  holly(g) {
    for (const s of [-1, 1]) {
      g.save();
      g.scale(s, 1);
      g.rotate(0.1);
      path(g, 'M0 .06 C.04 -.06 .1 -.06 .14 -.16 C.18 -.12 .24 -.14 .29 -.22 C.33 -.16 .4 -.16 .48 -.2 C.46 -.12 .47 -.06 .5 0 C.43 0 .4 .04 .38 .11 C.32 .07 .27 .08 .23 .15 C.18 .09 .1 .12 0 .06 Z', grad(g, 0, -0.1, 0.5, 0.1, '#1d7a4b', '#35a269', '#12553a'));
      g.strokeStyle = 'rgba(220,255,230,.5)';
      g.lineWidth = 0.014;
      g.stroke(new Path2D('M.04 .04 Q.25 .02 .46 -.15'));
      g.restore();
    }
    for (const [x, y] of [[-0.07, 0.07], [0.07, 0.08], [0, -0.04]] as const) ball(g, x, y, 0.085, '#ff9d9d', '#d8202f', '#800c18');
  },
};

/** w 是贴纸宽度，单位和画布一致 */
export function drawSticker(g: G, kind: StickerKind, w: number, text = '') {
  g.save();
  if (kind === 'text') {
    const n = Math.max(1, textUnits(text));
    const size = w / n;
    g.font = `${size * 0.94}px ${/^[\x20-\x7e]+$/.test(text) ? `"Pinyon Script",${HAND}` : `${HAND},${SERIF}`}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = size * 0.16;
    g.strokeStyle = 'rgba(40,16,20,.55)';
    g.strokeText(text, 0, 0, w);
    g.fillStyle = '#fffaf0';
    g.fillText(text, 0, 0, w);
  } else {
    g.shadowColor = 'rgba(10,12,30,.35)';
    g.shadowBlur = w * 0.05;
    g.shadowOffsetY = w * 0.02;
    // 先整体画到小画布再贴，阴影只有一层
    const c = document.createElement('canvas');
    const px = Math.ceil(w * 1.12);
    c.width = px;
    c.height = Math.ceil(w * RATIO[kind] * 1.16);
    const q = c.getContext('2d')!;
    q.translate(c.width / 2, c.height / 2);
    q.scale(w, w);
    DRAW[kind](q);
    g.drawImage(c, -c.width / 2, -c.height / 2);
  }
  g.restore();
}

const sprites = new Map<string, HTMLCanvasElement>();
/**
 * 逐帧画贴纸用：按宽度分档缓存成小图，不用每帧重画矢量。
 * 返回的图里贴纸宽度正好是 w 档位；画的时候按比例缩放。
 */
export function stickerSprite(kind: Exclude<StickerKind, 'text'>, w: number): { img: HTMLCanvasElement; w: number } {
  const bucket = Math.max(32, Math.min(1024, 2 ** Math.ceil(Math.log2(Math.max(1, w)))));
  const key = `${kind}:${bucket}`;
  let img = sprites.get(key);
  if (!img) {
    img = document.createElement('canvas');
    img.width = Math.ceil(bucket * 1.12);
    img.height = Math.ceil(bucket * RATIO[kind] * 1.16);
    const q = img.getContext('2d')!;
    q.translate(img.width / 2, img.height / 2);
    q.scale(bucket, bucket);
    DRAW[kind](q);
    sprites.set(key, img);
  }
  return { img, w: bucket };
}
/** 用缓存小图画一张贴纸，中心在原点；没有阴影，适合逐帧画 */
export function blitSticker(g: G, kind: Exclude<StickerKind, 'text'>, w: number) {
  const s = stickerSprite(kind, w);
  const k = w / s.w;
  g.drawImage(s.img, (-s.img.width * k) / 2, (-s.img.height * k) / 2, s.img.width * k, s.img.height * k);
}
