import { isMobile } from '../scene/quality.ts';

export type CameraError = 'denied' | 'missing' | 'unsupported';

/** 摄像头权限与视频流。只在用户点击后调用 start。 */
export class Camera {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  onChange: (() => void) | null = null;
  /** 认手势 720p 就够，1080p 会让画面掉帧；进拍照亭再换成 1080p。手机中途换分辨率怕闪黑，一直用 1080p */
  private fine = isMobile();

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  get live() {
    return this.stream !== null;
  }

  async start(): Promise<CameraError | null> {
    if (this.stream) return null;
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    const asked = this.fine;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', ...this.size() },
      });
      this.stream = stream;
      // 等授权的时候进了拍照亭
      if (this.fine !== asked) this.resize();
      // 被系统或其他应用收回时，退回鼠标和触摸
      stream.getVideoTracks()[0]?.addEventListener('ended', () => this.stop());
      this.video.srcObject = stream;
      await this.video.play();
      this.onChange?.();
      return null;
    } catch (e) {
      this.stop();
      return e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'missing';
    }
  }

  private size(): MediaTrackConstraints {
    return { width: { ideal: this.fine ? 1920 : 1280 }, height: { ideal: this.fine ? 1080 : 720 }, frameRate: { ideal: 30 } };
  }
  /** 要拍照了就用清楚的画面；换不成也不要紧，照旧用现在的 */
  setFine(on: boolean) {
    const fine = on || isMobile();
    if (fine === this.fine) return;
    this.fine = fine;
    this.resize();
  }
  private resize() {
    this.stream?.getVideoTracks()[0]?.applyConstraints({ facingMode: 'user', ...this.size() }).catch((e: unknown) => console.warn('摄像头换清晰度没成功', e));
  }

  /** 停掉所有轨道，摄像头指示灯随之熄灭 */
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.onChange?.();
  }
}
