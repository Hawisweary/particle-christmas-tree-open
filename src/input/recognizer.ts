// 识别本身：平时由 recognizer.worker.ts 放在后台线程里跑；后台线程用不了的老系统，由 gestures.ts 直接在页面里跑。
import { FaceDetector, FaceLandmarker, GestureRecognizer, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { HandFrame } from './interpreter.ts';

/** 人脸原始结果，都是画面比例坐标（未镜像）。kp 依次是两眼、鼻尖、嘴、两耳，每个点 x、y 两个数 */
export interface FaceFrame {
  box: [number, number, number, number];
  kp: number[];
  score: number;
}
/** 人像抠图：每个像素是人的把握（0–255），和送来的画面一样大，没镜像 */
export interface Mask {
  w: number;
  h: number;
  data: Uint8Array<ArrayBuffer>;
}
export type ToWorker =
  /** 只先把文件下好，不启动识别；之后的 init 直接用 */
  | { type: 'warm'; base: string }
  | { type: 'init'; base: string; hands: number }
  /** 按需下载并启用 478 点 FaceLandmarker（3D 姿态、遮挡体与 52 表情 blendshapes） */
  | { type: 'loadFace3d'; base: string }
  /** 开关 3D 人脸识别（关闭时回退轻量 FaceDetector，保留已加载模型以便瞬时切回） */
  | { type: 'setFace3d'; enabled: boolean }
  /** hands、faces 说明这一帧要识别哪一样 */
  | { type: 'frame'; bitmap: ImageBitmap; t: number; hands: boolean; faces: boolean; mask: boolean }
  /** 上传的照片：找脸、抠人像 */
  | { type: 'still'; bitmap: ImageBitmap; id: number };
export interface Face3dFrame {
  /** 478 个归一化关键点（未镜像） */
  lm: { x: number; y: number; z: number }[];
  /** 16 元素 4×4 头部变换矩阵（若模型返回） */
  matrix?: number[];
  /** 关键表情系数：笑、左/右眨眼、张嘴、嘟嘴、挑眉 */
  bs: { smile: number; blinkL: number; blinkR: number; jawOpen: number; pucker: number; browUp: number };
}
export type FromWorker =
  | { type: 'progress'; ratio: number }
  | { type: 'ready'; faces: string; mask: string }
  | { type: 'face3dReady'; error: string }
  /** net：是文件没下完，不是这个浏览器跑不了 */
  | { type: 'error'; message: string; net: boolean }
  | { type: 'result'; hands: HandFrame[] | null; faces: FaceFrame[] | null; faces3d: Face3dFrame[] | null; mask: Mask | null; aspect: number; cost: number }
  | { type: 'still'; id: number; faces: FaceFrame[]; faces3d: Face3dFrame[]; mask: Mask | null };

const FILES = [
  { url: 'gesture_recognizer.task', size: 8_373_440 },
  { url: 'face_detector.tflite', size: 229_746 },
  { url: 'selfie_segmenter.tflite', size: 249_537 },
  { url: 'wasm/vision_wasm_module_internal.wasm', size: 14_754_828 },
];
type Post = (m: FromWorker, transfer?: Transferable[]) => void;
let post: Post = () => {};
const send = (m: FromWorker) => post(m);
/** 在页面里跑，不在后台线程 */
const inPage = typeof document !== 'undefined';
class NetError extends Error {}
let recognizer: GestureRecognizer | null = null;
let detector: FaceDetector | null = null;
let landmarker: FaceLandmarker | null = null;
let face3dEnabled = false;
let segmenter: ImageSegmenter | null = null;
let cachedWasm: ArrayBuffer | null = null;
let lastSegT = 0;
let maskError = '';
/** 视频模式要求时间戳一直变大，上传照片插在中间时也一样 */
let lastFaceT = 0;
let lastLmT = 0;
let faceError = '';

let files: Promise<ArrayBuffer[]> | null = null;
let ratio = 0;
/** 下载识别要用的文件；已经在下或者下好了就用现成的，失败了下次重新下 */
function fetchAll(base: string) {
  const got = FILES.map(() => 0);
  const total = FILES.reduce((n, f) => n + f.size, 0);
  files ??= Promise.all(
    FILES.map((f, i) =>
      download(base + f.url, (n) => {
        got[i] = n;
        ratio = Math.min(0.99, got.reduce((a, b) => a + b, 0) / total);
        send({ type: 'progress', ratio });
      }),
    ),
  ).catch((err: unknown) => {
    files = null;
    ratio = 0;
    throw err;
  });
  return files;
}

/**
 * 自己给它画布。不给的话，MediaPipe 会按浏览器名字猜后台线程能不能画图，名字里没有 “Version/17” 以上的 Safari 内核
 * （iPhone 上的 Chrome 就是）都算不能，转去找后台线程里没有的 document，直接报错。
 */
const canvas = () => (inPage ? document.createElement('canvas') : new OffscreenCanvas(1, 1));

let loads = 0;
/** 加载脚本的地址。同一个地址只会执行一次，第二个识别器就会报 "ModuleFactory not set"，所以每次换个查询参数 */
async function loader(base: string): Promise<string> {
  const url = `${base}wasm/vision_wasm_module_internal.js?${loads++}`;
  if (!inPage) return url;
  // 在页面里 MediaPipe 会把它当普通脚本载入，读不了模块格式；自己先载入好，再给个空地址让它跳过
  await new Promise<void>((ok, no) => {
    const el = document.createElement('script');
    el.type = 'module';
    el.src = url;
    el.onload = () => ok();
    el.onerror = () => no(new NetError(`${url}: 没下载下来`));
    document.head.append(el);
  });
  return '';
}

async function init(base: string, numHands: number) {
  send({ type: 'progress', ratio });
  const [model, face, seg, wasm] = await fetchAll(base);
  cachedWasm = wasm!;
  const wasmBinaryPath = URL.createObjectURL(new Blob([wasm!], { type: 'application/wasm' }));
  const fileset = async () => ({ wasmLoaderPath: await loader(base), wasmBinaryPath });
  const create = async (delegate: 'GPU' | 'CPU') =>
    GestureRecognizer.createFromOptions(await fileset(), { baseOptions: { modelAssetBuffer: new Uint8Array(model!), delegate }, canvas: canvas(), runningMode: 'VIDEO', numHands });
  // 用 CPU：GPU 正忙着画场景，抢着用时单次识别从不到 30 毫秒涨到 130 毫秒，画面也掉帧
  recognizer = await create('CPU').catch(() => create('GPU'));
  // 人脸只用来戴道具，加载不了也不影响手势
  detector = await FaceDetector.createFromOptions(await fileset(), {
    baseOptions: { modelAssetBuffer: new Uint8Array(face!), delegate: 'CPU' },
    canvas: canvas(),
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.55,
  }).catch((e: unknown) => {
    faceError = String(e);
    return null;
  });
  segmenter = await ImageSegmenter.createFromOptions(await fileset(), {
    baseOptions: { modelAssetBuffer: new Uint8Array(seg!), delegate: 'CPU' },
    canvas: canvas(),
    runningMode: 'VIDEO',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  }).catch((e: unknown) => {
    maskError = String(e);
    return null;
  });
  URL.revokeObjectURL(wasmBinaryPath);
  files = null;
  send({ type: 'ready', faces: faceError, mask: maskError });
}

/** 这么久一点数据都没来，就当断了重新下；手机切到后台再回来、网络换来换去时，连接会这样悄悄死掉 */
const STALL_MS = 12_000;
/** 一个文件最多下几次 */
const TRIES = 3;
async function download(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  for (let i = 1; ; i++) {
    try {
      return await downloadOnce(url, onBytes);
    } catch (err) {
      if (i >= TRIES) throw new NetError(`${url}: ${String(err)}`);
      onBytes(0);
      await new Promise((ok) => setTimeout(ok, 600 * i));
    }
  }
}
async function downloadOnce(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const stop = new AbortController();
  let timer = 0;
  const alive = () => {
    clearTimeout(timer);
    timer = self.setTimeout(() => stop.abort(), STALL_MS);
  };
  alive();
  try {
    const res = await fetch(url, { signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let n = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      chunks.push(value);
      onBytes((n += value.length));
    }
    return await new Blob(chunks).arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}

function faces(bitmap: ImageBitmap, t: number): FaceFrame[] {
  if (!detector) return [];
  lastFaceT = Math.max(lastFaceT + 1, t);
  const { width: W, height: H } = bitmap;
  return detector
    .detectForVideo(bitmap, lastFaceT)
    .detections.filter((d) => d.boundingBox && d.keypoints.length >= 6)
    .map((d) => {
      const b = d.boundingBox!;
      return { box: [b.originX / W, b.originY / H, b.width / W, b.height / H], kp: d.keypoints.slice(0, 6).flatMap((p) => [p.x, p.y]), score: d.categories[0]?.score ?? 0 };
    });
}

function mask(bitmap: ImageBitmap, t: number): Mask | null {
  if (!segmenter) return null;
  lastSegT = Math.max(lastSegT + 1, t);
  let out: Mask | null = null;
  segmenter.segmentForVideo(bitmap, lastSegT, (r) => {
    const m = r.confidenceMasks?.[0];
    if (!m) return;
    const f = m.getAsFloat32Array();
    const data = new Uint8Array(f.length);
    for (let i = 0; i < f.length; i++) data[i] = f[i]! * 255;
    out = { w: m.width, h: m.height, data };
  });
  return out;
}

function extractBs(list?: { categoryName: string; score: number }[]) {
  const get = (k: string) => list?.find((c) => c.categoryName === k)?.score ?? 0;
  return {
    smile: Math.max(get('mouthSmileLeft'), get('mouthSmileRight')),
    blinkL: get('eyeBlinkLeft'),
    blinkR: get('eyeBlinkRight'),
    jawOpen: get('jawOpen'),
    pucker: get('mouthPucker'),
    browUp: get('browInnerUp'),
  };
}

function faces3d(bitmap: ImageBitmap, t: number): { frames: FaceFrame[]; ext: Face3dFrame[] } {
  if (!landmarker) return { frames: [], ext: [] };
  lastLmT = Math.max(lastLmT + 1, t);
  const res = landmarker.detectForVideo(bitmap, lastLmT);
  const frames: FaceFrame[] = [];
  const ext: Face3dFrame[] = [];
  res.faceLandmarks.forEach((lm, idx) => {
    if (lm.length < 468) return;
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const p of lm) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const le = lm[33]!;
    const re = lm[263]!;
    const nose = lm[1]!;
    const mouth = lm[13]!;
    const lEar = lm[234]!;
    const rEar = lm[454]!;
    frames.push({
      box: [minX, minY, maxX - minX, maxY - minY],
      kp: [le.x, le.y, re.x, re.y, nose.x, nose.y, mouth.x, mouth.y, lEar.x, lEar.y, rEar.x, rEar.y],
      score: 1,
    });
    const mat = res.facialTransformationMatrixes[idx]?.data;
    ext.push({
      lm: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      matrix: mat ? Array.from(mat) : undefined,
      bs: extractBs(res.faceBlendshapes[idx]?.categories),
    });
  });
  return { frames, ext };
}

async function loadFace3d(base: string) {
  if (landmarker) {
    face3dEnabled = true;
    send({ type: 'face3dReady', error: '' });
    return;
  }
  try {
    const buf = await download(`${base}face_landmarker.task`, () => {});
    const wasmBinaryPath = URL.createObjectURL(new Blob([cachedWasm!], { type: 'application/wasm' }));
    landmarker = await FaceLandmarker.createFromOptions(
      { wasmLoaderPath: await loader(base), wasmBinaryPath },
      {
        baseOptions: { modelAssetBuffer: new Uint8Array(buf), delegate: 'CPU' },
        canvas: canvas(),
        runningMode: 'VIDEO',
        numFaces: 2,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      },
    );
    URL.revokeObjectURL(wasmBinaryPath);
    face3dEnabled = true;
    send({ type: 'face3dReady', error: '' });
  } catch (err) {
    send({ type: 'face3dReady', error: String(err) });
  }
}

/** 接上收发消息的两头：out 往外发，返回的函数收进来 */
export function start(out: Post): (m: ToWorker) => void {
  post = out;
  return handle;
}
function handle(m: ToWorker) {
  if (m.type === 'warm') {
    // 提前下载不成不用报错，开摄像头时会再试
    fetchAll(m.base).catch(() => {});
    return;
  }
  if (m.type === 'init') {
    init(m.base, m.hands).catch((err) => send({ type: 'error', message: String(err), net: err instanceof NetError }));
    return;
  }
  if (m.type === 'loadFace3d') {
    void loadFace3d(m.base);
    return;
  }
  if (m.type === 'setFace3d') {
    face3dEnabled = m.enabled && !!landmarker;
    return;
  }
  if (m.type === 'still') {
    let found: FaceFrame[] = [];
    let ext: Face3dFrame[] = [];
    let cut: Mask | null = null;
    try {
      if (landmarker && face3dEnabled) {
        const r = faces3d(m.bitmap, performance.now());
        found = r.frames;
        ext = r.ext;
      } else found = faces(m.bitmap, performance.now());
      cut = mask(m.bitmap, performance.now());
    } catch (err) {
      console.error(err);
    }
    m.bitmap.close();
    post({ type: 'still', id: m.id, faces: found, faces3d: ext, mask: cut }, cut ? [(cut as Mask).data.buffer] : []);
    return;
  }
  const { bitmap, t } = m;
  const aspect = bitmap.width / bitmap.height;
  const t0 = performance.now();
  let hands: HandFrame[] | null = null;
  let found: FaceFrame[] | null = null;
  let ext: Face3dFrame[] | null = null;
  let cut: Mask | null = null;
  try {
    if (m.faces) {
      if (landmarker && face3dEnabled) {
        const r = faces3d(bitmap, t);
        found = r.frames;
        ext = r.ext;
      } else found = faces(bitmap, t);
    }
    if (m.mask) cut = mask(bitmap, t);
    if (m.hands) {
      const res = recognizer!.recognizeForVideo(bitmap, t);
      hands = res.landmarks.map((lm, i) => ({
        landmarks: lm.map((p) => ({ x: p.x, y: p.y })),
        gesture: res.gestures[i]?.[0]?.categoryName ?? 'None',
        score: res.gestures[i]?.[0]?.score ?? 0,
      }));
    }
  } catch (err) {
    console.error(err);
  }
  bitmap.close();
  const msg: FromWorker = { type: 'result', hands, faces: found, faces3d: ext, mask: cut, aspect, cost: performance.now() - t0 };
  post(msg, cut ? [(cut as Mask).data.buffer] : []);
}
