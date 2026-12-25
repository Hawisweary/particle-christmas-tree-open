/** 性能分档：启动时按设备选一档，连续 3 秒达不到目标就先降清晰度，再不行才降档。 */
export type Tier = 'high' | 'mid' | 'low';

export interface TierConfig {
  particles: number;
  snow: number;
  bloom: number;
  minFps: number;
  pixelRatio: number;
  /** 整个画面最多画多少像素。高清大屏按满清晰度要画五百万以上，显卡一帧画不完，还会拖慢手势识别 */
  maxPixels: number;
  dof: boolean;
  ribbons: boolean;
  curl: boolean;
  /** 拍照亭开启时背后 #stage 节流帧率；0 表示不节流 */
  boothBgFps: number;
  videoMaxBps: number;
}

export const TIERS: Record<Tier, TierConfig> = {
  high: { particles: 56000, snow: 4200, bloom: 0.34, minFps: 54, pixelRatio: 2, maxPixels: 2_800_000, dof: true, ribbons: true, curl: true, boothBgFps: 15, videoMaxBps: 6_000_000 },
  mid: { particles: 28000, snow: 2400, bloom: 0.28, minFps: 45, pixelRatio: 1.75, maxPixels: 1_900_000, dof: true, ribbons: true, curl: true, boothBgFps: 15, videoMaxBps: 4_000_000 },
  low: { particles: 12000, snow: 1000, bloom: 0, minFps: 40, pixelRatio: 1.25, maxPixels: 1_200_000, dof: false, ribbons: false, curl: false, boothBgFps: 12, videoMaxBps: 2_500_000 },
};

export interface Quality {
  tier: Tier;
  /** 在这一档的清晰度上再打几折 */
  scale: number;
}
/** 再省一级：先降清晰度（几乎看不出来），再减粒子和特效；到底了返回 null */
export function lower({ tier, scale }: Quality): Quality | null {
  if (scale > 0.9) return { tier, scale: 0.8 };
  if (tier === 'high') return { tier: 'mid', scale: 0.8 };
  if (scale > 0.7) return { tier, scale: 0.65 };
  return tier === 'mid' ? { tier: 'low', scale: 0.8 } : null;
}
/** 画布每个 CSS 像素对应几个真实像素 */
export function pixelRatio(w: number, h: number, dpr: number, { tier, scale }: Quality): number {
  const q = TIERS[tier];
  return Math.min(dpr, q.pixelRatio, Math.sqrt(q.maxPixels / Math.max(1, w * h))) * scale;
}
/** world.calm 时，离上一次画过去这么多毫秒才画下一帧：120、144 赫兹的屏幕隔一帧画一次，60、90 赫兹不受影响 */
export const MIN_FRAME_MS = 9.5;

export const isMobile = () =>
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

export function pickTier(gl: WebGLRenderingContext | WebGL2RenderingContext): Tier {
  const forced = new URLSearchParams(location.search).get('tier');
  if (forced === 'high' || forced === 'mid' || forced === 'low') return forced;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  // iPhone、iPad 为了防追踪，再新的机型也只报 2 到 4 个核，看不出快慢：先给中档，带不动 Governor 会往下降
  if (isMobile() && !/Android/i.test(navigator.userAgent)) return 'mid';
  if (isMobile()) return cores >= 6 && memory >= 4 ? 'mid' : 'low';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  if (/SwiftShader|llvmpipe|Basic Render/i.test(gpu)) return 'low';
  if (/Intel/i.test(gpu) && !/Arc/i.test(gpu)) return 'mid';
  return cores >= 8 ? 'high' : 'mid';
}

export type Verdict = 'ok' | 'down' | 'undo';

export class Governor {
  private frames = 0;
  private time = 0;
  private slow = 0;
  private warmup = 4;
  /** 降档前的帧率；降完没变快，说明瓶颈是屏幕或省电模式锁帧，应当还原 */
  private before = 0;
  private locked = false;
  fps = 60;

  /** 加载模型、编译着色器时的卡顿不代表设备慢，这段时间不计。之后负担变了（比如开了摄像头），以前判断的“降了也没用”作废 */
  hold(seconds: number) {
    this.warmup = Math.max(this.warmup, seconds);
    this.locked = false;
    this.before = 0;
    this.slow = 0;
  }

  tick(rawDt: number, minFps: number): Verdict {
    // 切到后台或主线程长时间卡住的那一帧不算数
    if (rawDt > 0.4) {
      this.frames = this.time = 0;
      return 'ok';
    }
    this.frames++;
    this.time += rawDt;
    if (this.time < 1) return 'ok';
    this.fps = this.frames / this.time;
    this.frames = this.time = 0;
    if (this.warmup > 0) {
      this.warmup--;
      return 'ok';
    }
    if (this.before) {
      const gained = this.fps > this.before * 1.06;
      this.before = 0;
      if (!gained) {
        this.locked = true;
        return 'undo';
      }
    }
    if (this.locked) return 'ok';
    this.slow = this.fps < minFps ? this.slow + 1 : 0;
    if (this.slow < 3) return 'ok';
    this.slow = 0;
    this.before = this.fps;
    this.warmup = 1;
    return 'down';
  }
}
