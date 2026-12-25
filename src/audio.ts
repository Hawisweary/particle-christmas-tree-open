/**
 * 背景音乐：gift/music 里的歌。排第一的那首开场从头放、开场跟着它卡点；放完接着放其余的歌（随机或按顺序，见 gift.ts），
 * 一轮放完再来一轮，同一首不连着放。没有歌就用合成的八音盒演奏两首公版曲（平安夜，1818；铃儿响叮当，1857）。音效全部现场合成。
 */
import { GIFT } from './gift.ts';
import { GIFT_SONGS } from './media.ts';
import { nextTrack, order } from './playlist.ts';

type Note = [midi: number, beats: number];
const C = 72;
const N: Record<string, number> = { G: C - 5, A: C - 3, B: C - 1, c: C, d: C + 2, e: C + 4, f: C + 5, g: C + 7, a: C + 9, b: C + 11, C: C + 12, D: C + 14, E: C + 16, F: C + 17, '-': 0 };
const parse = (s: string): Note[] =>
  s.trim().split(/\s+/).map((t) => [N[t[0]!]!, Number(t.slice(1) || 1)] as Note);

const CHORD: Record<string, number[]> = { C: [48, 55, 64], F: [53, 57, 60], G: [43, 50, 59] };

const TUNES = [
  {
    beat: 0.62,
    bar: 3,
    notes: parse(`g1.5 a.5 g e3 g1.5 a.5 g e3 D2 D b3 C2 C g3 a2 a C1.5 b.5 a g1.5 a.5 g e3
      a2 a C1.5 b.5 a g1.5 a.5 g e3 D2 D F1.5 D.5 b C3 E3 C g e g1.5 f.5 d c3 -3`),
    chords: 'C C C C G G C C F F C C F F C C G G C C C G C C'.split(' '),
  },
  {
    beat: 0.36,
    bar: 4,
    notes: parse(`e e e2 e e e2 e g c1.5 d.5 e4 f f f1.5 f.5 f e e e.5 e.5 e d d e d2 g2
      e e e2 e e e2 e g c1.5 d.5 e4 f f f1.5 f.5 f e e e.5 e.5 g g f d c4`),
    chords: 'C C C C F C G G C C C C F C G C'.split(' '),
  },
];

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);


export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private fx!: GainNode;
  private noise!: AudioBuffer;
  private muted = false;
  private tune = 0;
  private nextAt = 0;
  /** 页面一打开就开始缓冲，点开礼物时能马上从中间放起 */
  private song: HTMLAudioElement | null = GIFT_SONGS[0] ? Object.assign(new window.Audio(GIFT_SONGS[0]), { preload: 'auto' }) : null;
  /** 现在放的是第几首（GIFT_SONGS 里的下标），0 是开场那首 */
  private track = 0;
  /** 接下来要放的几首 */
  private queue: number[] = [];
  /** 下一首提前缓冲，切歌时不用等 */
  private warm: HTMLAudioElement | null = null;
  /** 打不开的歌，放的时候跳过 */
  private bad = new Set<number>();
  private retry = 0;
  /** 开场那首真的出过声 */
  private played = false;
  private songGain: GainNode | null = null;
  private mixVol = 1;
  private ducked = false;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private avgEnergy = 0.08;
  private limiter: DynamicsCompressorNode | null = null;
  private tapped: MediaStreamAudioDestinationNode | null = null;
  /** 开场歌放不出来、回退到自带八音盒时通知外面切换时间线 */
  onFallback: (() => void) | null = null;

  private applyMixGain() {
    if (!this.ctx) return;
    const duck = this.ducked ? 0.14 : 1;
    if (this.songGain) this.songGain.gain.setTargetAtTime(0.55 * this.mixVol * duck, this.ctx.currentTime, 0.12);
    if (this.music) this.music.gain.setTargetAtTime(0.5 * this.mixVol * duck, this.ctx.currentTime, 0.12);
  }
  /** 调整背景音乐相对音量（0..1），录制视频时也会同步生效 */
  setMixVolume(v: number) {
    this.mixVol = Math.max(0, Math.min(1, v));
    this.applyMixGain();
  }
  /** 播放带人声的视频或试听时压低背景音乐，避免叠音 */
  setDuck(on: boolean) {
    if (this.ducked === on) return;
    this.ducked = on;
    this.applyMixGain();
  }
  get mixVolume() {
    return this.mixVol;
  }
  start(muted: boolean, from = 0, fade = 2.5) {
    if (this.ctx) return;
    const ctx = (this.ctx = new AudioContext());
    void ctx.resume();
    this.muted = muted;
    this.master = ctx.createGain();
    this.master.gain.value = muted ? 0 : 0.85;
    const limiter = (this.limiter = ctx.createDynamicsCompressor());
    this.master.connect(limiter).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const reverb = ctx.createConvolver();
    const ir = ctx.createBuffer(2, ctx.sampleRate * 2.4, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const b = ir.getChannelData(c);
      for (let i = 0; i < b.length; i++) b[i] = (Math.random() * 2 - 1) * (1 - i / b.length) ** 3.2;
    }
    reverb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    reverb.connect(wet).connect(this.master);

    this.music = ctx.createGain();
    this.music.gain.value = 0.5;
    this.fx = ctx.createGain();
    this.fx.gain.value = 0.8;
    for (const bus of [this.music, this.fx]) {
      bus.connect(this.master);
      bus.connect(reverb);
    }
    this.nextAt = ctx.currentTime + 1.2;
    let fellBack = false;
    const box = () => {
      if (fellBack) return;
      fellBack = true;
      setInterval(() => this.schedule(), 500);
      this.schedule();
    };
    const el = this.song;
    if (el) {
      const g = (this.songGain = ctx.createGain());
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.55, ctx.currentTime + Math.max(0.03, fade));
      const analyser = (this.analyser = ctx.createAnalyser());
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      this.freqBuf = new Uint8Array(analyser.frequencyBinCount);
      ctx.createMediaElementSource(el).connect(g).connect(analyser).connect(this.master);
      // 只有一首就循环那首；有好几首就放完接下一首
      el.loop = GIFT_SONGS.length < 2;
      el.addEventListener('ended', () => this.next());
      el.addEventListener('playing', () => (this.played = true));
      el.addEventListener('error', () => this.broken());
      // 快放完（剩 40 秒）时才缓冲下一首，免得和正在放的抢网速
      el.addEventListener('timeupdate', () => el.duration - el.currentTime < 40 && this.prefetch());
      // iOS 不预先缓冲，还不知道歌多长时设 currentTime 会被忽略，要等拿到时长再跳
      if (el.readyState >= 1) el.currentTime = from;
      else el.addEventListener('loadedmetadata', () => (el.currentTime = from), { once: true });
      el.play().catch((e) => {
        console.warn('背景音乐放不出来，改用八音盒', e);
        this.song = null;
        this.onFallback?.();
        box();
      });
    } else box();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.song?.pause();
        void ctx.suspend();
      } else {
        void ctx.resume();
        void this.song?.play().catch(() => {});
      }
    });
  }

  /** 录视频时把正在放的音乐一起录进去；静音或还没出声时返回 null */
  tap(): MediaStream | null {
    if (!this.ctx || !this.limiter || this.muted) return null;
    if (!this.tapped) {
      this.tapped = this.ctx.createMediaStreamDestination();
      this.limiter.connect(this.tapped);
    }
    return this.tapped.stream;
  }

  /** 录视频时把麦克风人声（及可选的背景音乐）混到独立录音轨；绝不连到扬声器，防止啸叫 */
  tapWithMic(mic: MediaStream | null): { stream: MediaStream | null; close: () => void } {
    if (!mic) return { stream: this.tap(), close: () => {} };
    const stopMic = () => mic.getTracks().forEach((t) => t.stop());
    if (!this.ctx || !this.limiter) {
      return { stream: mic, close: stopMic };
    }
    const ctx = this.ctx;
    void ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    const micSrc = ctx.createMediaStreamSource(mic);
    const micGain = ctx.createGain();
    micGain.gain.value = 1.0;
    micSrc.connect(micGain).connect(dest);
    let bgmGain: GainNode | null = null;
    if (!this.muted) {
      bgmGain = ctx.createGain();
      // 录音时压低背景音乐，保证人声清晰
      bgmGain.gain.value = 0.52;
      this.limiter.connect(bgmGain).connect(dest);
    }
    let closed = false;
    return {
      stream: dest.stream,
      close: () => {
        if (closed) return;
        closed = true;
        try {
          micSrc.disconnect();
          micGain.disconnect();
          if (bgmGain) {
            this.limiter?.disconnect(bgmGain);
            bgmGain.disconnect();
          }
        } catch {
          /* ignore */
        }
        stopMic();
      },
    };
  }

  /** 实时三频段能量（bass/mid/treble ∈ [0, 1]），静音或未播放时全为 0 */
  levels(): { bass: number; mid: number; treble: number } {
    if (!this.analyser || !this.freqBuf || this.muted || !this.ctx || this.ctx.state !== 'running') {
      return { bass: 0, mid: 0, treble: 0 };
    }
    this.analyser.getByteFrequencyData(this.freqBuf);
    const d = this.freqBuf;
    const band = (a: number, b: number) => {
      let s = 0;
      for (let i = a; i < b; i++) s += d[i]!;
      return s / Math.max(1, b - a) / 255;
    };
    const rawB = band(0, 8);
    const rawM = band(8, 48);
    const rawT = band(48, 128);
    const total = rawB * 0.5 + rawM * 0.35 + rawT * 0.15;
    if (total < 0.01) return { bass: 0, mid: 0, treble: 0 };
    this.avgEnergy += (total - this.avgEnergy) * 0.025;
    const norm = Math.max(0.18, this.avgEnergy * 2.2);
    return {
      bass: Math.min(1, Math.max(0, rawB / norm - 0.15)),
      mid: Math.min(1, Math.max(0, rawM / norm - 0.1)),
      treble: Math.min(1, Math.max(0, rawT / (norm * 0.75) - 0.1)),
    };
  }

  /** 有没有那首歌（开场按它卡点） */
  get hasSong() {
    return !!this.song;
  }
  /** 开场那首歌现在放到第几秒；没在出声（还在缓冲、暂停、被拦），或者正在放别的歌时是 null */
  songTime(): number | null {
    const el = this.song;
    if (!el || this.track !== 0 || !this.ctx || this.ctx.state !== 'running' || el.paused || el.seeking || el.readyState < 3) return null;
    return el.currentTime;
  }
  /** 正在放的歌后面还缓冲好了几秒；整首都好了或者没有歌时是无穷大 */
  get ahead(): number {
    const el = this.song;
    if (!el) return Infinity;
    for (let i = 0; i < el.buffered.length; i++) {
      const end = el.buffered.end(i);
      if (el.buffered.start(i) > el.currentTime + 0.5 || end < el.currentTime) continue;
      return end >= el.duration - 1 ? Infinity : end - el.currentTime;
    }
    return 0;
  }
  /** 跳到开场那首歌的第几秒（正在放别的歌就先换回来），先压一下音量免得咔一声 */
  seek(to: number) {
    const el = this.song;
    const g = this.songGain;
    if (!el || !g || !this.ctx) return;
    clearTimeout(this.retry);
    const t = this.ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.12);
    if (this.track !== 0 || el.error) {
      this.load(0);
      this.queue = [];
      if (el.readyState >= 1) el.currentTime = to;
      else el.addEventListener('loadedmetadata', () => (el.currentTime = to), { once: true });
    } else el.currentTime = to;
    void el.play().catch(() => {});
  }

  /** 一首放完：接下一首，淡入一点 */
  private next() {
    const el = this.song;
    if (!el || GIFT_SONGS.length < 2) return;
    clearTimeout(this.retry);
    const i = nextTrack(GIFT_SONGS.length, this.track, this.queue, this.bad, GIFT.music === 'shuffle');
    if (i === null) {
      // 一首都打不开，多半是断网，过一会儿从头再试
      this.bad.clear();
      this.retry = window.setTimeout(() => this.next(), 15_000);
      return;
    }
    // 只剩开场那首能放时先放它，放完再给其他歌一次机会
    if (i === 0) this.bad.clear();
    this.load(i);
    const g = this.songGain;
    if (g && this.ctx) {
      const t = this.ctx.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.55, t + 0.8);
    }
    void el.play().catch(() => {});
  }
  /** 正在放的这首放不下去（文件坏了、断网）：记下来，接着放下一首。开场那首一开始就放不出来时走八音盒，见 start() */
  private broken() {
    if (!this.song || !this.played) return;
    console.warn('这首歌放不出来，换下一首', GIFT_SONGS[this.track]);
    this.bad.add(this.track);
    this.next();
  }
  private load(i: number) {
    const el = this.song!;
    this.track = i;
    el.src = GIFT_SONGS[i]!;
    el.load();
  }
  /** 开始放一首时，悄悄缓冲接下来那首 */
  private prefetch() {
    if (GIFT_SONGS.length < 2) return;
    this.queue = this.queue.filter((i) => !this.bad.has(i));
    if (!this.queue.length) this.queue = order(GIFT_SONGS.length, this.track, GIFT.music === 'shuffle').filter((i) => !this.bad.has(i));
    if (!this.queue.length) return;
    const url = GIFT_SONGS[this.queue[0]!]!;
    if (this.warm?.src.endsWith(url)) return;
    this.warm = Object.assign(new window.Audio(), { preload: 'auto', muted: true });
    this.warm.src = url;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.06);
  }
  get isMuted() {
    return this.muted;
  }

  /** 一次排好一整首，快放完时再排下一首 */
  private schedule() {
    const ctx = this.ctx!;
    if (ctx.state !== 'running' || ctx.currentTime < this.nextAt - 2) return;
    const t = TUNES[this.tune % TUNES.length]!;
    this.tune++;
    let at = Math.max(this.nextAt, ctx.currentTime + 0.1);
    const begin = at;
    for (const [m, beats] of t.notes) {
      if (m) this.pluck(m, at + Math.random() * 0.012, 0.3, 2.2, this.music);
      at += beats * t.beat;
    }
    t.chords.forEach((name, i) => {
      const ch = CHORD[name]!;
      for (let b = 0; b < t.bar; b++) {
        const n = ch[b === 0 ? 0 : 1 + ((b - 1) % 2)]!;
        this.pluck(n + 12, begin + (i * t.bar + b) * t.beat, b === 0 ? 0.13 : 0.075, 1.8, this.music);
      }
    });
    this.nextAt = at + 1.6;
  }

  /** 八音盒音色：基音加两个不谐和的高次泛音，起音快、自然衰减 */
  private pluck(midi: number, at: number, vol: number, decay: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const f = hz(midi);
    for (const [ratio, amp, d] of [[1, 1, 1], [3.01, 0.22, 0.4], [6.27, 0.07, 0.16]] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f * ratio;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(vol * amp, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + decay * d);
      o.connect(g).connect(bus);
      o.start(at);
      o.stop(at + decay * d + 0.05);
    }
  }

  private whoosh(from: number, to: number, dur: number, vol: number, delay = 0) {
    const ctx = this.ctx!;
    const at = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.9;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f).connect(g).connect(this.fx);
    s.start(at, Math.random());
    s.stop(at + dur);
  }

  burst() {
    if (!this.ctx) return;
    this.whoosh(300, 3200, 1.1, 0.32);
    const t = this.ctx.currentTime + 0.16;
    for (let i = 0; i < 9; i++) this.pluck([84, 88, 91, 96, 100, 103][Math.floor(Math.random() * 6)]!, t + i * 0.05 + Math.random() * 0.04, 0.07, 1, this.fx);
  }
  gather() {
    if (!this.ctx) return;
    this.whoosh(2400, 350, 1.7, 0.16);
    const t = this.ctx.currentTime;
    [72, 76, 79, 84, 88, 91, 96].forEach((m, i) => this.pluck(m, t + 0.2 + i * 0.22, 0.08, 1.2, this.fx));
  }
  shutter() {
    if (!this.ctx) return;
    this.whoosh(3200, 1400, 0.06, 0.7);
    this.whoosh(1800, 800, 0.09, 0.6, 0.09);
  }
  /** 拍照倒计时递进提示音（3 → 2 → 1 音高逐步抬升，清脆柔和） */
  countdownTick(step: '3' | '2' | '1') {
    if (!this.ctx) return;
    const midi = step === '3' ? 76 : step === '2' ? 79 : 84;
    this.pluck(midi, this.ctx.currentTime, 0.22, 0.42, this.fx);
  }
  /** 小鹿登场、化成雪花、长成树 */
  beat(name: 'deer' | 'shatter' | 'flake' | 'tree') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // 放着真歌时不再弹八音盒的音，免得和歌不在一个调上
    if (this.song) {
      if (name === 'shatter') this.whoosh(500, 3600, 1.2, 0.1);
      if (name === 'tree') this.whoosh(260, 2600, 2.4, 0.09);
      return;
    }
    if (name === 'deer') for (let i = 0; i < 12; i++) this.jingle(t + 0.15 + i * 0.3, 0.05);
    if (name === 'shatter') {
      this.whoosh(500, 3600, 1.2, 0.2);
      for (let i = 0; i < 12; i++) this.pluck(84 + [0, 2, 4, 7, 9, 12, 14, 16][Math.floor(Math.random() * 8)]!, t + i * 0.07, 0.05, 1.2, this.fx);
    }
    if (name === 'flake') [96, 91, 88, 84, 91, 100].forEach((m, i) => this.pluck(m, t + i * 0.16, 0.07, 1.8, this.fx));
    if (name === 'tree') {
      this.whoosh(260, 2600, 2, 0.2);
      [60, 64, 67, 72, 76, 79, 84, 88, 91, 96].forEach((m, i) => this.pluck(m, t + 0.1 + i * 0.2, 0.09, 1.6, this.fx));
    }
  }
  private jingle(at: number, vol: number) {
    for (const m of [101, 104, 108]) this.pluck(m + Math.random() * 0.4, at + Math.random() * 0.02, vol, 0.28, this.fx);
  }
  /** 点到铃铛、挂件 */
  chime() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [88, 95, 100].forEach((m, i) => this.pluck(m, t + i * 0.07, 0.12, 1.6, this.fx));
  }
  /** 拆信封：封口掀开、贺卡抽出来，都是轻轻的纸声 */
  paper(slide = false) {
    if (!this.ctx) return;
    if (slide) this.whoosh(900, 3400, 0.5, 0.16);
    else this.whoosh(2200, 5600, 0.28, 0.2);
  }
  /** 烟花：低沉的一声，接一阵细碎的噼啪 */
  boom(delay: number, vol: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const at = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(95, at);
    o.frequency.exponentialRampToValueAtTime(38, at + 0.4);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.22 * vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    o.connect(g).connect(this.fx);
    o.start(at);
    o.stop(at + 0.6);
    this.whoosh(900, 240, 0.5, 0.09 * vol, delay);
    for (let i = 0; i < 9; i++) this.whoosh(5200, 3800, 0.03, 0.025 * vol, delay + 0.5 + Math.random() * 1.1);
  }
}
