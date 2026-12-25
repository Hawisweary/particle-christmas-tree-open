/**
 * 录小视频（升级版）：
 * - 自适应码率（按设备画质档位 2.5 / 4 / 6 Mbps）
 * - 支持 requestVideoFrameCallback 稳帧调度（不支持回退 rAF）
 * - 支持 Boomerang 往返循环帧序列合成与四格动态花絮同步视频合成
 */
const TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export const canRecord = () =>
  typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && TYPES.some((t) => MediaRecorder.isTypeSupported(t));

export class Recorder {
  readonly canvas = document.createElement('canvas');
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private done: Promise<Blob> | null = null;
  type = '';

  /** w × h 是录出来的尺寸，取偶数，编码器才收 */
  start(w: number, h: number, audio: MediaStream | null, bitrate = 6_000_000) {
    [this.canvas.width, this.canvas.height] = [Math.round(w / 2) * 2, Math.round(h / 2) * 2];
    const stream = this.canvas.captureStream(30);
    for (const t of audio?.getAudioTracks() ?? []) stream.addTrack(t);
    this.type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
    const rec = new MediaRecorder(stream, { mimeType: this.type, videoBitsPerSecond: bitrate });
    this.rec = rec;
    this.chunks = [];
    this.done = new Promise<Blob>((ok, no) => {
      rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      rec.onstop = () => {
        stream.getVideoTracks().forEach((t) => t.stop());
        const blob = new Blob(this.chunks, { type: this.type.split(';')[0] });
        if (blob.size) ok(blob);
        else no(new Error('没有录到画面'));
      };
      rec.onerror = () => no(new Error('录制出错'));
    });
    rec.start(250);
  }

  get recording() {
    return this.rec?.state === 'recording';
  }

  stop(): Promise<Blob> {
    if (this.rec?.state === 'recording') this.rec.stop();
    return this.done ?? Promise.reject(new Error('没有在录'));
  }

  cancel() {
    if (this.rec?.state === 'recording') this.rec.stop();
    this.done?.catch(() => {});
    this.rec = null;
  }

  get ext() {
    return this.type.startsWith('video/mp4') ? 'mp4' : 'webm';
  }
}

/** 用 requestVideoFrameCallback（若有）或 rAF 驱动录屏帧合成，降低主线程抖动 */
export function startFramePump(video: HTMLVideoElement, draw: () => void): () => void {
  let stopped = false;
  const v = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number;
    cancelVideoFrameCallback?: (id: number) => void;
  };
  let id = 0;
  const tick = () => {
    if (stopped) return;
    draw();
    if (v.requestVideoFrameCallback) id = v.requestVideoFrameCallback(tick);
    else id = requestAnimationFrame(tick);
  };
  if (v.requestVideoFrameCallback) id = v.requestVideoFrameCallback(tick);
  else id = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(id);
    else cancelAnimationFrame(id);
  };
}

/** 检测是否支持 WebCodecs + MediaStreamTrackGenerator 精确 CFR 帧时间戳合成 */
export const hasExactCfr = () =>
  typeof globalThis !== 'undefined' &&
  'VideoFrame' in globalThis &&
  'MediaStreamTrackGenerator' in globalThis;

/** 把一组画布帧按正序/往返（Boomerang）压成一段视频；优先走 WebCodecs 精确 PTS 管线 */
export async function encodeFrames(
  frames: HTMLCanvasElement[],
  w: number,
  h: number,
  fps: number,
  audio: MediaStream | null,
  boomerang: boolean,
  loops: number,
  bitrate: number,
): Promise<{ blob: Blob; ext: string }> {
  const ew = Math.round(w / 2) * 2;
  const eh = Math.round(h / 2) * 2;
  const seq = boomerang ? [...frames, ...frames.slice(1, -1).reverse()] : frames;
  const stepMs = 1000 / Math.max(1, fps);
  const stepUs = Math.round(1_000_000 / Math.max(1, fps));

  if (hasExactCfr()) {
    try {
      const TrackGen = (globalThis as unknown as {
        MediaStreamTrackGenerator: new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
      }).MediaStreamTrackGenerator;
      const track = new TrackGen({ kind: 'video' });
      const writer = track.writable.getWriter();
      const stream = new MediaStream([track]);
      for (const t of audio?.getAudioTracks() ?? []) stream.addTrack(t);
      const mime = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
      const chunks: Blob[] = [];
      const done = new Promise<Blob>((ok, no) => {
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.onstop = () => {
          track.stop();
          const blob = new Blob(chunks, { type: mime.split(';')[0] });
          if (blob.size) ok(blob);
          else no(new Error('没有录到画面'));
        };
        rec.onerror = () => no(new Error('录制出错'));
      });
      rec.start(250);
      const tmp = document.createElement('canvas');
      tmp.width = ew;
      tmp.height = eh;
      const tg = tmp.getContext('2d')!;
      let frameIdx = 0;
      for (let l = 0; l < loops; l++) {
        for (const f of seq) {
          tg.drawImage(f, 0, 0, ew, eh);
          const vf = new VideoFrame(tmp, { timestamp: frameIdx * stepUs, duration: stepUs });
          await writer.write(vf);
          vf.close();
          frameIdx++;
          await new Promise((r) => setTimeout(r, Math.max(8, stepMs * 0.85)));
        }
      }
      await writer.close();
      rec.stop();
      const blob = await done;
      return { blob, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
    } catch (e) {
      console.warn('WebCodecs 精确帧合成回退至标准模式：', e);
    }
  }

  const rec = new Recorder();
  rec.start(ew, eh, audio, bitrate);
  const g = rec.canvas.getContext('2d')!;
  for (let l = 0; l < loops; l++) {
    for (const f of seq) {
      g.drawImage(f, 0, 0, rec.canvas.width, rec.canvas.height);
      await new Promise((r) => setTimeout(r, stepMs));
    }
  }
  const blob = await rec.stop();
  return { blob, ext: rec.ext };
}
