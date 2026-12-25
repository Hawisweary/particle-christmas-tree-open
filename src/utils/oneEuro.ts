/**
 * 1€ Filter（CHI 2012）：自适应低通平滑滤波器。
 * 静止时截止频率低，稳住识别抖动；快速运动时按速度抬高截止频率，几乎零延迟。
 */
export interface OneEuroOpts {
  /** 静止时的最低截止频率（Hz），越小越稳 */
  minCutoff?: number;
  /** 速度增益系数，越大运动跟得越紧 */
  beta?: number;
  /** 速度估计本身的低通截止频率（Hz） */
  dCutoff?: number;
}

const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * Math.max(1e-4, cutoff));
  return 1 / (1 + tau / Math.max(1e-4, dt));
};

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor({ minCutoff = 1.4, beta = 0.04, dCutoff = 1.0 }: OneEuroOpts = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(value?: number, tSec?: number) {
    this.xPrev = value ?? null;
    this.dxPrev = 0;
    this.tPrev = tSec ?? null;
  }

  filter(x: number, tSec: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }
    const dt = tSec - this.tPrev;
    if (dt <= 1e-5) return this.xPrev;
    this.tPrev = tSec;
    const dx = (x - this.xPrev) / dt;
    const aD = alpha(this.dCutoff, dt);
    const edx = this.dxPrev + aD * (dx - this.dxPrev);
    this.dxPrev = edx;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = alpha(cutoff, dt);
    const out = this.xPrev + a * (x - this.xPrev);
    this.xPrev = out;
    return out;
  }
}

export class OneEuroVec2 {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;

  constructor(opts: OneEuroOpts = {}) {
    this.fx = new OneEuroFilter(opts);
    this.fy = new OneEuroFilter(opts);
  }
  reset(x?: number, y?: number, tSec?: number) {
    this.fx.reset(x, tSec);
    this.fy.reset(y, tSec);
  }
  filter(x: number, y: number, tSec: number): [number, number] {
    return [this.fx.filter(x, tSec), this.fy.filter(y, tSec)];
  }
}

/** 处理 ±π 环绕角的 1€ Filter，避免转过 180° 时跳变 */
export class OneEuroAngle {
  private f: OneEuroFilter;
  private prev: number | null = null;

  constructor(opts: OneEuroOpts = {}) {
    this.f = new OneEuroFilter(opts);
  }
  reset(rad?: number, tSec?: number) {
    this.prev = rad ?? null;
    this.f.reset(rad, tSec);
  }
  filter(rad: number, tSec: number): number {
    if (this.prev === null) {
      this.prev = rad;
      return this.f.filter(rad, tSec);
    }
    const delta = Math.atan2(Math.sin(rad - this.prev), Math.cos(rad - this.prev));
    const unwrapped = this.prev + delta;
    const out = this.f.filter(unwrapped, tSec);
    this.prev = out;
    return out;
  }
}
