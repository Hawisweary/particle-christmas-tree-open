import { store, type Action } from '../state.ts';
import { isMobile } from '../scene/quality.ts';
import { GestureInterpreter, type Feedback, type PenMode } from './interpreter.ts';
import type { Face3dFrame, FaceFrame, FromWorker, Mask, ToWorker } from './recognizer.ts';

const INTERVAL_MS = 1000 / (isMobile() ? 15 : 24);
/** 送去识别的画面宽度。640 时单次识别要慢两三倍，再小又看不清远处的手 */
const INPUT_W = 480;

/** 只跟一只手。设成几只，就会一直全图找到凑够几只为止，每次识别要慢一倍 */
const HANDS = 1;

/** 和识别那一头收发消息；Worker 本身就符合 */
interface Port {
  postMessage(m: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: FromWorker }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
}
/** 识别要靠 WebGL 读画面，iOS 16 的后台线程里没有 */
function workerCanSee(): boolean {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}
/** 后台线程用不了时，直接在页面里识别：会占用画画面的时间，但总比没有手势好 */
function pagePort(): Port {
  let dead = false;
  const port: Port = {
    onmessage: null,
    onerror: null,
    terminate: () => void (dead = true),
    postMessage: (m) => void ready.then((handle) => setTimeout(() => dead || handle(m)), (e: unknown) => port.onerror?.({ message: String(e) })),
  };
  const ready = import('./recognizer.ts').then((r) => r.start((data) => dead || port.onmessage?.({ data })));
  return port;
}

/** 识别器：用户打开礼物盒之后才下载模型（歌缓冲够了就在后台先下，见 warm），之后每秒识别 24 次（手机 15 次），运算在后台线程。 */
export class Gestures {
  ready = false;
  /** 单次识别耗时，毫秒，滑动平均 */
  cost = 0;
  /** 人脸模型加载失败的原因；空字符串表示正常 */
  faceError = '';
  /** 最近一次看到几张脸 */
  faceCount = 0;
  /** 抠图模型加载失败的原因；空字符串表示正常 */
  maskError = '';
  /** 3D 人脸（FaceLandmarker）是否已加载就绪 */
  face3dReady = false;
  face3dEnabled = false;
  face3dError = '';
  private face3dWait: ((err: string) => void) | null = null;
  /** 没加载成功的原因；空字符串表示正常 */
  error = '';
  private worker: Port | null = null;
  private inPage = !workerCanSee();
  private loading: Promise<void> | null = null;
  private interpreter: GestureInterpreter;
  private video: HTMLVideoElement;
  private onFeedback: (f: Feedback) => void;
  private last = 0;
  private lastVideoTime = -1;
  private busy = false;
  private stills = new Map<number, (r: { faces: FaceFrame[]; faces3d: Face3dFrame[]; mask: Mask | null }) => void>();
  private stillId = 0;
  /** 每次识别出脸就调用；aspect 是画面宽高比；ext 为按需加载后的 3D 关键点与表情 */
  onFaces: ((faces: FaceFrame[], aspect: number, ext?: Face3dFrame[] | null) => void) | null = null;
  /** 现在要不要找脸：只有拍照时要 */
  wantFaces: () => boolean = () => false;
  /** 每次抠出人像就调用 */
  onMask: ((mask: Mask) => void) | null = null;
  /** 现在要不要抠人像：换背景、美颜、身体特效开着时才要 */
  wantMask: () => boolean = () => false;

  constructor(video: HTMLVideoElement, emit: (a: Action) => void, onFeedback: (f: Feedback) => void) {
    this.video = video;
    this.interpreter = new GestureInterpreter(emit);
    this.onFeedback = onFeedback;
  }

  private spawn(): Port {
    return (this.worker ??= this.inPage ? pagePort() : (new Worker(new URL('./recognizer.worker.ts', import.meta.url), { type: 'module' }) as unknown as Port));
  }

  /** 先在后台把识别要用的文件下好，开摄像头时就不用干等；没下成也没关系，load 会重新来 */
  warm() {
    if (this.loading || this.worker) return;
    const w = this.spawn();
    w.onerror = () => {
      w.terminate();
      if (this.worker === w) this.worker = null;
    };
    this.post({ type: 'warm', base: new URL('models/', document.baseURI).href });
  }

  /** 没下完时抛出的错误叫 NetworkError；别的名字说明这个浏览器跑不了 */
  load(onProgress: (ratio: number) => void): Promise<void> {
    this.error = '';
    this.loading ??= this.boot(onProgress)
      .catch((e: Error) => {
        // 文件都下好了，后台线程却跑不起来：换到页面里再试一次
        if (this.inPage || e.name === 'NetworkError') throw e;
        console.warn('后台线程里识别不了，改在页面里识别：', e.message);
        this.inPage = true;
        return this.boot(onProgress);
      })
      .catch((e: Error) => {
        this.error = e.message;
        this.loading = null; // 允许重试
        throw e;
      });
    return this.loading;
  }

  private boot(onProgress: (ratio: number) => void): Promise<void> {
    return new Promise<void>((ok, no) => {
      const w = this.spawn();
      const fail = (msg: string, net = false) => {
        w.terminate();
        this.worker = null;
        const e = new Error(msg);
        if (net) e.name = 'NetworkError';
        no(e);
      };
      w.onerror = (e) => fail(e.message || '识别线程启动失败');
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') onProgress(m.ratio);
        else if (m.type === 'error') fail(m.message, m.net);
        else if (m.type === 'ready') {
          this.ready = true;
          this.faceError = m.faces;
          this.maskError = m.mask;
          if (m.mask) console.warn('人像抠图没加载成功，换背景和身体特效用不了：', m.mask);
          if (m.faces) console.warn('人脸识别没加载成功，道具不会跟着脸走：', m.faces);
          w.onerror = (err) => console.error(err);
          ok();
        } else if (m.type === 'face3dReady') {
          this.face3dReady = !m.error;
          this.face3dEnabled = !m.error;
          this.face3dError = m.error;
          this.face3dWait?.(m.error);
          this.face3dWait = null;
        } else if (m.type === 'still') {
          this.stills.get(m.id)?.({ faces: m.faces, faces3d: m.faces3d, mask: m.mask });
          this.stills.delete(m.id);
        } else {
          this.busy = false;
          this.cost += (m.cost - this.cost) * 0.1;
          // 结果回来时摄像头可能已经关了
          if (!this.video.srcObject) return;
          if (m.faces) {
            this.faceCount = m.faces.length;
            this.onFaces?.(m.faces, m.aspect, m.faces3d);
          }
          if (m.mask) this.onMask?.(m.mask);
          if (m.hands) this.onFeedback(this.interpreter.update(m.hands, m.aspect, performance.now(), store.screen));
        }
      };
      this.post({ type: 'init', base: new URL('models/', document.baseURI).href, hands: HANDS });
    });
  }

  private post(m: ToWorker, transfer: Transferable[] = []) {
    this.worker?.postMessage(m, transfer);
  }

  /** 写字模式：食指当笔 */
  set drawing(on: boolean) {
    this.interpreter.drawing = on;
  }
  /** 落笔方式：伸食指写 / 捏合写 */
  set penMode(m: PenMode) {
    this.interpreter.penMode = m;
  }

  /** 按需加载 FaceLandmarker（3D 头部姿态、遮挡体、唇腮妆与表情互动） */
  async loadFace3d(): Promise<boolean> {
    if (this.face3dReady) {
      this.setFace3dEnabled(true);
      return true;
    }
    if (!this.ready || !this.worker) return false;
    const err = await new Promise<string>((ok) => {
      this.face3dWait = ok;
      this.post({ type: 'loadFace3d', base: new URL('models/', document.baseURI).href });
    });
    return !err;
  }
  /** 开关已加载的 3D 人脸模式；关闭时即时回退轻量检测器，节省 CPU */
  setFace3dEnabled(on: boolean) {
    if (!this.face3dReady && on) return;
    this.face3dEnabled = on && this.face3dReady;
    this.post({ type: 'setFace3d', enabled: this.face3dEnabled });
  }

  /** 在一张图里找脸、抠人像（上传的照片用）。模型还没加载时直接返回空 */
  async analyze(src: CanvasImageSource & { width: number; height: number }): Promise<{ faces: FaceFrame[]; faces3d: Face3dFrame[]; mask: Mask | null; aspect: number }> {
    const aspect = src.width / src.height;
    if (!this.ready || !this.worker) return { faces: [], faces3d: [], mask: null, aspect };
    const k = Math.min(1, 640 / Math.max(src.width, src.height));
    const bitmap = await createImageBitmap(src, { resizeWidth: Math.max(1, Math.round(src.width * k)), resizeHeight: Math.max(1, Math.round(src.height * k)) });
    const id = ++this.stillId;
    const r = await new Promise<{ faces: FaceFrame[]; faces3d: Face3dFrame[]; mask: Mask | null }>((ok) => {
      this.stills.set(id, ok);
      setTimeout(() => this.stills.has(id) && (this.stills.delete(id), ok({ faces: [], faces3d: [], mask: null })), 3000);
      this.post({ type: 'still', bitmap, id }, [bitmap]);
    });
    return { ...r, aspect };
  }

  /** 每帧调用，自己控制频率 */
  tick(now: number) {
    const v = this.video;
    // 在页面里识别时，至少留三分之二的时间画画面
    const gap = this.inPage ? Math.max(INTERVAL_MS, this.cost * 3) : INTERVAL_MS;
    if (!this.ready || this.busy || now - this.last < gap - 2 || v.readyState < 2 || !v.videoWidth) return;
    if (store.screen === 'intro' || store.screen === 'story') return;
    // 倒计时期间不看手，只找脸，道具得一直戴着
    const hands = store.screen !== 'countdown';
    const faces = this.wantFaces();
    const mask = this.wantMask() && !this.maskError;
    if (!hands && !faces && !mask) return;
    if (v.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = v.currentTime;
    this.last = now;
    this.busy = true;
    const k = Math.min(1, INPUT_W / v.videoWidth);
    createImageBitmap(v, { resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k) })
      .then((bitmap) => this.post({ type: 'frame', bitmap, t: now, hands, faces, mask }, [bitmap]))
      .catch(() => (this.busy = false));
  }
}
