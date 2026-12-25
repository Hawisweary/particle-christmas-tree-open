import type { Action, Screen } from '../state.ts';

export interface Point {
  x: number;
  y: number;
}
/** 识别器的原始输出：坐标为摄像头画面比例（未镜像） */
export interface HandFrame {
  landmarks: Point[];
  gesture: string;
  score: number;
}
export interface Cursor {
  x: number;
  y: number;
  down: boolean;
  size: number;
  roll: number;
  /** 伸出食指指着（不是捏）：指着能点的东西停一会儿就算点下 */
  point?: boolean;
}
export interface Feedback {
  hand: HandFrame | null;
  label: string;
  pinching: boolean;
  /** 拇指和食指靠近时出现的光标，屏幕比例坐标；size 是手掌大小，roll 是手的倾斜角 */
  cursor: Cursor | null;
  /** 需要保持 1 秒的手势：进度和手的位置（已镜像，屏幕比例） */
  hold: { progress: number; x: number; y: number } | null;
  /** 写字模式下的笔尖，已镜像的摄像头画面比例（0–1），直接贴合取景框里的手指。
   * pending：食指写模式下疑似要抬笔（还没确认），这几帧不记点，确认抬笔后就不会拖出小尾巴 */
  pen: { x: number; y: number; down: boolean; pending?: boolean } | null;
}

/** 隔空写字怎么落笔：point 伸食指就写；pinch 拇指和食指捏住才写、松开就抬笔 */
export type PenMode = 'point' | 'pinch';

/** 防误触参数，真机调参改这里 */
export const TUNING = {
  minScore: 0.6,
  /** 模型拿不准（低于 minScore）时，至少要到这个分，再看手指关节对不对得上 */
  maybeScore: 0.4,
  /** 模型很肯定“什么手势都不是”，就不再用关节去猜 */
  noneScore: 0.8,
  quickMs: 250,
  holdMs: 1000,
  cooldownMs: 600,
  pinchOn: 0.25,
  pinchOff: 0.4,
  /** 两指近到这个程度算在瞄准：出现光标，树停止跟手转动 */
  aim: 0.72,
  /** 光标放大倍数：手不用伸到画面边缘也能够到屏幕边缘 */
  reach: 1.35,
  /** 纵向有效区 [0.16, 0.72] → 屏幕 [0, 1]，手不用垂到摄像头最底部也能轻松点到最下面一排按钮 */
  reachY0: 0.16,
  reachY1: 0.72,
  /** 识别偶尔丢一两帧，不算手势中断 */
  gapMs: 170,
  /** 手掌移动快于每秒几个掌长时，不触发张掌和握拳，避免挥手误触 */
  maxSpeed: 2.5,
  /** 低于这个位移（画面宽度比例）视为手抖 */
  deadZone: 0.0025,
  swipe: 0.15,
  /** 写字时识别不清多久才算抬笔（食指写） */
  penGapMs: 160,
  /** 捏合写：两指距离/掌长小于 on 落笔（更紧，防误触），大于 off 立刻抬笔 */
  penPinchOn: 0.2,
  penPinchOff: 0.31,
  /** 食指指着能点的东西停多久算点下，光标在这个半径（像素）里晃不算移开 */
  dwellMs: 1000,
  dwellPx: 34,
};

const LABELS: Record<string, string> = {
  Open_Palm: '🖐 张开手掌',
  Closed_Fist: '✊ 握拳',
  Victory: '✌️ 拍照',
  Thumb_Up: '👍 满意',
  Thumb_Down: '👎 重拍',
};

type Rule = { action: Action; ms: number };
const RULES: Partial<Record<Screen, Record<string, Rule>>> = {
  tree: {
    Open_Palm: { action: { type: 'burst' }, ms: TUNING.quickMs },
    Victory: { action: { type: 'booth' }, ms: TUNING.holdMs },
  },
  galaxy: {
    Closed_Fist: { action: { type: 'gather' }, ms: TUNING.quickMs },
    Victory: { action: { type: 'booth' }, ms: TUNING.holdMs },
  },
  setup: {
    Thumb_Up: { action: { type: 'shoot' }, ms: TUNING.holdMs },
  },
  preview: {
    Thumb_Up: { action: { type: 'confirm' }, ms: TUNING.holdMs },
    Thumb_Down: { action: { type: 'retake' }, ms: TUNING.holdMs },
  },
};

/**
 * 这只手比的是什么。模型对张开的手掌常常只给 0.5 几分，手稍微一斜就不算数了；
 * 它拿不准时，用手指关节再确认一次：伸直的手指，指尖到手腕比中间关节到手腕远得多，弯起来就更近。
 */
export function poseOf(h: HandFrame, aspect: number): string {
  if (h.score >= TUNING.minScore && h.gesture !== 'None') return h.gesture;
  if (h.gesture === 'None' && h.score >= TUNING.noneScore) return '';
  const p = h.landmarks;
  const d = (a: number, b: number) => Math.hypot((p[a]!.x - p[b]!.x) * aspect, p[a]!.y - p[b]!.y);
  const palm = Math.max(d(0, 9), 1e-4);
  const wide = d(5, 17) / palm;
  // 手侧着、或者拳头正对镜头时，关节叠在一起，看不准
  if (wide < 0.55 || wide > 1.4) return '';
  const reach = [d(8, 0) / d(6, 0), d(12, 0) / d(10, 0), d(16, 0) / d(14, 0), d(20, 0) / d(18, 0)];
  const [index, middle, ring, pinky] = reach.map((r) => (r > 1.18 ? 1 : r < 0.98 ? -1 : 0));
  if (index === 1 && middle === 1 && ring === 1 && pinky === 1) return d(4, 8) / palm > 0.6 ? 'Open_Palm' : '';
  if (index === 1 && middle === 1 && ring === -1 && pinky === -1) return d(8, 12) / palm > 0.35 ? 'Victory' : '';
  const closed = index === -1 && middle === -1 && ring === -1 && pinky === -1;
  const maybe = h.gesture === 'Closed_Fist' || h.gesture === 'Thumb_Up' || h.gesture === 'Thumb_Down';
  return closed && maybe && h.score >= TUNING.maybeScore ? h.gesture : '';
}

const NONE: Feedback = { hand: null, label: '', pinching: false, cursor: null, hold: null, pen: null };

export class GestureInterpreter {
  private emit: (a: Action) => void;
  private screen: Screen | null = null;
  private pose = '';
  private poseSince = 0;
  private poseSeen = 0;
  private fired = false;
  private coolUntil = 0;
  private center: (Point & { t: number }) | null = null;
  private pinching = false;
  private pinchFrames = 0;
  private swipe = 0;
  private penDown = false;
  private penFrames = 0;
  private penSeen = 0;
  /** 两次识别隔多久，毫秒，滑动平均。设备慢时会超过 gapMs，断没断要按它放宽，不然手一直举着也会被当成放下 */
  private beat = 0;
  private seenAt = 0;
  private gap(base: number) {
    return Math.max(base, Math.min(600, this.beat * 2.2));
  }
  /** Photobooth 打开写字时为真：食指当笔，挥手不再换道具 */
  drawing = false;
  penMode: PenMode = 'point';

  constructor(emit: (a: Action) => void) {
    this.emit = emit;
  }

  update(hands: HandFrame[], aspect: number, now: number, screen: Screen): Feedback {
    const dt = now - this.seenAt;
    this.seenAt = now;
    if (dt < 1000) this.beat += (dt - this.beat) * (this.beat ? 0.2 : 1);
    if (screen !== this.screen) {
      this.screen = screen;
      this.pose = '';
      this.swipe = 0;
      this.pinching = false;
      this.pinchFrames = 0;
      this.penDown = false;
    }
    // 倒计时期间忽略所有手势：大家拍照爱比 ✌️
    if (screen === 'countdown' || screen === 'intro' || screen === 'story') {
      this.center = null;
      return NONE;
    }

    const dist = (p: Point, q: Point) => Math.hypot((p.x - q.x) * aspect, p.y - q.y);
    const palmOf = (h: HandFrame) => dist(h.landmarks[0]!, h.landmarks[9]!);
    // 多人入镜时只认最大的一只手
    let hand: HandFrame | null = null;
    for (const h of hands) if (h.landmarks.length >= 21 && (!hand || palmOf(h) > palmOf(hand))) hand = h;
    if (!hand) {
      // 手离开画面：保持当前状态
      this.center = null;
      this.pinchFrames = 0;
      this.penFrames = 0;
      if (now - this.poseSeen > this.gap(TUNING.gapMs)) this.pose = '';
      if (now - this.penSeen > this.gap(TUNING.penGapMs)) this.penDown = false;
      return NONE;
    }

    const lm = hand.landmarks;
    const palm = Math.max(palmOf(hand), 1e-4);
    const c = { x: 0, y: 0 };
    for (const i of [0, 5, 9, 13, 17]) {
      c.x += (1 - lm[i]!.x) / 5;
      c.y += lm[i]!.y / 5;
    }
    const prev = this.center;
    this.center = { ...c, t: now };
    let dx = 0;
    let speed = 0;
    if (prev && now > prev.t) {
      const jump = Math.hypot((c.x - prev.x) * aspect, c.y - prev.y);
      // 突然跳很远说明换了一只手，不当成移动
      if (jump < palm * 1.6) {
        dx = c.x - prev.x;
        speed = jump / palm / ((now - prev.t) / 1000);
      }
    }

    const gesture = poseOf(hand, aspect);

    // ---- 捏合：两指距离除以手掌长度，和离镜头远近无关 ----
    const ratio = dist(lm[4]!, lm[8]!) / palm;
    const indexOut = dist(lm[8]!, lm[0]!) / palm > 1.1; // 握拳时食指尖贴着掌心，排除掉
    const canPinch = true;
    const reach = (v: number) => Math.min(1, Math.max(0, 0.5 + (v - 0.5) * TUNING.reach));
    const reachY = (v: number) => Math.min(1, Math.max(0, (v - TUNING.reachY0) / (TUNING.reachY1 - TUNING.reachY0)));
    const tip = { x: reach(1 - (lm[4]!.x + lm[8]!.x) / 2), y: reachY((lm[4]!.y + lm[8]!.y) / 2) };
    if (this.pinching) {
      if (ratio > TUNING.pinchOff) {
        this.pinching = false;
        this.pinchFrames = 0;
      }
    } else if (ratio < TUNING.pinchOn && indexOut && gesture !== 'Closed_Fist') {
      if (++this.pinchFrames >= 2 && now >= this.coolUntil) {
        this.pinching = true;
        if (screen === 'tree' || screen === 'galaxy') this.emit({ type: 'tap', ...tip, hand: true });
      }
    } else this.pinchFrames = 0;
    const thumb = gesture === 'Thumb_Up' || gesture === 'Thumb_Down';

    // ---- 写字 ----
    // 落笔要求明确：食指伸直，中指、无名指收起，拇指没捏上。
    // 写起来以后放宽：食指还伸着就一直算在写，手转个角度、中指松一点都不断笔；
    // 食指弯回去、张开整只手，或者看不清超过 penGapMs，才算抬笔。
    let pen: Feedback['pen'] = null;
    const canDraw = this.drawing && (screen === 'setup' || screen === 'preview');
    const pinchPen = canDraw && this.penMode === 'pinch';
    const d0 = (i: number) => dist(lm[i]!, lm[0]!);
    const ext = (tip: number, pip: number) => d0(tip) / Math.max(1e-4, d0(pip));
    if (pinchPen) {
      // 捏合写：笔尖在拇指和食指中间；捏住连续 2 帧落笔，松开到 off 立刻抬笔，不等超时
      if (this.penDown) {
        if (ratio > TUNING.penPinchOff || gesture === 'Closed_Fist') {
          this.penDown = false;
          this.penFrames = 0;
        } else this.penSeen = now;
      } else if (ratio < TUNING.penPinchOn && indexOut && gesture !== 'Closed_Fist') {
        if (++this.penFrames >= 2) {
          this.penDown = true;
          this.penSeen = now;
        }
      } else this.penFrames = 0;
      pen = { x: 1 - (lm[4]!.x + lm[8]!.x) / 2, y: (lm[4]!.y + lm[8]!.y) / 2, down: this.penDown };
    } else if (canDraw) {
      const open = ext(12, 10) > 1.12 && ext(16, 14) > 1.12 && ext(20, 18) > 1.12;
      const start = (gesture === 'Pointing_Up' || (ext(8, 6) > 1.12 && ext(12, 10) < 1.05 && ext(16, 14) < 1.05)) && ratio > 0.45 && !this.pinching;
      const keep = ext(8, 6) > 1.0 && !open && gesture !== 'Closed_Fist' && !this.pinching;
      let pending = false;
      if (this.penDown ? keep : start) {
        this.penSeen = now;
        if (this.penDown || ++this.penFrames >= 2) this.penDown = true;
      } else {
        this.penFrames = 0;
        if (now - this.penSeen > this.gap(TUNING.penGapMs)) this.penDown = false;
        // 还在缓冲期：笔不抬，但这几帧不记点
        else pending = this.penDown;
      }
      pen = { x: 1 - lm[8]!.x, y: lm[8]!.y, down: this.penDown, pending };
    } else this.penDown = false;

    // 伸出食指、其余手指收起：食指尖当光标，停在能点的东西上就算点下（见 ui/dwell.ts）
    const other = gesture === 'Open_Palm' || gesture === 'Closed_Fist' || gesture === 'Victory' || gesture === 'Thumb_Up' || gesture === 'Thumb_Down';
    const pointing = !canDraw && !this.pinching && !other && ratio > 0.45 && (gesture === 'Pointing_Up' || (ext(8, 6) > 1.12 && ext(12, 10) < 1.05 && ext(16, 14) < 1.05));
    const aiming = !pinchPen && !pointing && !this.penDown && (this.pinching || (ratio < TUNING.aim && indexOut && gesture !== 'Closed_Fist' && gesture !== 'Victory' && !thumb && !(canDraw && ratio > 0.5)));
    const roll = Math.atan2(-(lm[9]!.x - lm[0]!.x) * aspect, lm[0]!.y - lm[9]!.y);
    const cursor: Cursor | null = pointing
      ? { x: reach(1 - lm[8]!.x), y: reachY(lm[8]!.y), down: false, size: palm, roll, point: true }
      : aiming
        ? { ...tip, down: this.pinching, size: palm, roll }
        : null;

    // 捏着或快要捏上时，其余三指张开会被认成张掌，这里一律不算
    const nearPinch = canPinch && indexOut && (this.pinching || ratio < 0.32);
    const pose = nearPinch || this.penDown || pointing || pinchPen ? '' : gesture;

    // ---- 静态手势：持续够久才触发 ----
    if (pose && pose !== 'None' && pose === this.pose && now - this.poseSeen <= this.gap(TUNING.gapMs)) {
      this.poseSeen = now;
    } else if (pose && pose !== 'None') {
      this.pose = pose;
      this.poseSince = this.poseSeen = now;
      this.fired = false;
    } else if (now - this.poseSeen > this.gap(TUNING.gapMs)) this.pose = '';

    const rule = this.pose ? RULES[screen]?.[this.pose] : undefined;
    let hold: Feedback['hold'] = null;
    if (rule && !this.fired) {
      const quick = rule.ms < TUNING.holdMs;
      if (quick && speed > TUNING.maxSpeed) this.poseSince = now;
      const held = now - this.poseSince;
      if (now < this.coolUntil) this.poseSince = Math.max(this.poseSince, now - rule.ms / 2);
      else if (held >= rule.ms) {
        this.fired = true;
        this.coolUntil = now + TUNING.cooldownMs;
        this.emit(rule.action);
      }
      if (!quick && !this.fired && held > 120) hold = { progress: Math.min(1, held / rule.ms), x: c.x, y: c.y };
    }

    // ---- 左右移动 ----
    if (Math.abs(dx) > TUNING.deadZone && !aiming && !pointing && !hold) {
      if (screen === 'tree' || screen === 'galaxy') this.emit({ type: 'rotate', dx });
      else if (screen === 'setup' && !this.drawing && now >= this.coolUntil) {
        this.swipe = this.swipe * 0.9 + dx;
        if (Math.abs(this.swipe) > TUNING.swipe) {
          this.emit({ type: 'cycle', dir: this.swipe > 0 ? 1 : -1 });
          this.swipe = 0;
          this.coolUntil = now + TUNING.cooldownMs;
        }
      }
    }

    const label = this.penDown ? '✍️ 正在写' : pointing ? '☝️ 指着停一秒就点下' : this.pinching ? '🤏 点一下' : (screen === 'setup' && this.pose === 'Thumb_Up' ? '👍 拍照' : LABELS[this.pose] ?? (canDraw ? '☝️ 伸出食指写字' : '看到你的手了'));
    return { hand, label, pinching: this.pinching, cursor, hold, pen };
  }
}
