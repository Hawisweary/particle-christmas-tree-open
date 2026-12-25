// 手势、人脸识别和人像抠图放在后台线程：单次识别要 10 毫秒以上，留在主线程会挤掉一帧画面。
import { start, type ToWorker } from './recognizer.ts';

const handle = start((m, transfer = []) => (self as unknown as Worker).postMessage(m, transfer));
self.onmessage = (e: MessageEvent<ToWorker>) => handle(e.data);
