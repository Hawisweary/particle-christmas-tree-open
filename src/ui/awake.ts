/**
 * 不让手机自动熄屏：开场有一分多钟，之后隔空玩手势也不碰屏幕，系统会以为没人在用。
 * 打开礼物后一直亮着，IDLE 这么久没有任何动静才放开；切走再回来会重新申请。
 * 浏览器不支持（iOS 16.4 以前）时什么都不做。
 */
const IDLE = 10 * 60_000;

export class Awake {
  private lock: WakeLockSentinel | null = null;
  private asking = false;
  private started = false;
  private last = 0;

  /** 打开礼物时调用，要在点击里 */
  start() {
    this.poke();
    if (this.started || !('wakeLock' in navigator)) return;
    this.started = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.poke();
      void this.sync();
    });
    setInterval(() => void this.sync(), 5000);
    void this.sync();
  }
  /** 有动静：碰了屏幕、开场在演、摄像头里有手、在拍照 */
  poke() {
    this.last = performance.now();
  }

  private async sync() {
    const want = !document.hidden && performance.now() - this.last < IDLE;
    if (!want) {
      const l = this.lock;
      this.lock = null;
      await l?.release().catch(() => {});
      return;
    }
    if (this.lock || this.asking) return;
    this.asking = true;
    try {
      const l = await navigator.wakeLock.request('screen');
      // 省电模式或切到后台时系统会自己收回，下一轮再要
      l.addEventListener('release', () => this.lock === l && (this.lock = null));
      this.lock = l;
    } catch {
      /* 省电模式可能拒绝，过几秒再试 */
    } finally {
      this.asking = false;
    }
  }
}
