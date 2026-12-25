// 把手势模型、人脸模型、抠图模型和 WASM 放进 public/models，线上从自己的服务器加载，不依赖 Google 的地址。
import { copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const MODELS = [
  {
    file: 'gesture_recognizer.task',
    url: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
    md5: '4dbf485c473207651100a1895343f35a',
  },
  {
    // Photobooth 里给脸戴道具用，只有 230 KB
    file: 'face_detector.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
    md5: 'a3dd6ec31725290770b97cec0cbf94c9',
  },
  {
    // 人像抠图：换背景、美颜、跟着身体动的特效，250 KB
    file: 'selfie_segmenter.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
    md5: '3b2e3e1cfc7d31538caf00ff4e0fba8c',
  },
  {
    // 可选/按需加载：Photobooth 启用 3D 道具与表情互动时才拉取，3.7 MB
    file: 'face_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    md5: 'b0e7274907a1644404fef66b28dd6d85',
  },
];
const out = new URL('../public/models/', import.meta.url);
const wasmSrc = new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url);

await mkdir(new URL('wasm/', out), { recursive: true });
for (const f of await readdir(wasmSrc)) {
  if (!/^vision_wasm_module_internal\.(js|wasm)$/.test(f)) continue;
  await copyFile(new URL(f, wasmSrc), new URL(`wasm/${f}`, out));
  console.log('wasm', f);
}

for (const m of MODELS) {
  const model = new URL(m.file, out);
  if (await stat(model).catch(() => null)) continue;
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`${m.file} 下载失败：HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const md5 = createHash('md5').update(buf).digest('hex');
  if (md5 !== m.md5) throw new Error(`${m.file} 校验失败：${md5}`);
  await writeFile(model, buf);
  console.log('model', m.file, buf.length, 'bytes');
}
