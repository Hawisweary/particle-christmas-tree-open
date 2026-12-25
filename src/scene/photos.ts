import * as THREE from 'three';
import { HOOKS, SLOTS, slotKind } from './ornaments.ts';

export const MAX_PHOTOS = SLOTS;
/** 照片里人脸所在的大致区域：x、y、宽、高，0 到 1 */
export type Focus = [number, number, number, number];

const cardMaterial = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });

/** 点开后正在放的视频。带麦克风人声的优先尝试出声（被系统拦截则退回静音），可手动切换并同步通知外面压低背景音乐 */
class Clip {
  readonly mat: THREE.MeshBasicMaterial;
  private el = document.createElement('video');
  private url: string;
  private tex: THREE.VideoTexture;
  private at = -1;
  private tried = 0;
  private onMutedChange?: (muted: boolean) => void;

  constructor(blob: Blob, startUnmuted = false, onMutedChange?: (muted: boolean) => void) {
    this.url = URL.createObjectURL(blob);
    this.onMutedChange = onMutedChange;
    const el = this.el;
    el.loop = el.playsInline = true;
    el.muted = !startUnmuted;
    if (el.muted) el.setAttribute('muted', '');
    el.setAttribute('aria-hidden', 'true');
    // 放在页面里但看不见：iPhone 上不在页面里的视频可能不出画面
    el.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
    el.src = this.url;
    document.body.append(el);
    this.tex = new THREE.VideoTexture(el);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = cardMaterial(this.tex);
    // 在点击里直接开始放：iPhone 低电量模式只认用户亲手点的播放
    this.play(startUnmuted);
  }
  get muted() {
    return this.el.muted;
  }
  setMuted(muted: boolean) {
    this.el.muted = muted;
    if (muted) this.el.setAttribute('muted', '');
    else this.el.removeAttribute('muted');
    if (!muted) this.play(true);
    this.onMutedChange?.(this.el.muted);
  }
  private play(fallbackToMuted = false) {
    this.tried = performance.now();
    this.el.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (fallbackToMuted && !this.el.muted) {
        this.el.muted = true;
        this.el.setAttribute('muted', '');
        this.onMutedChange?.(true);
        this.el.play().catch(() => {});
        return;
      }
      console.warn('视频没放起来，先显示封面', e);
    });
  }
  /** 已经放出画面了；之前先显示封面，免得闪一下黑 */
  get ready() {
    return this.el.readyState >= 2 && this.el.currentTime > 0;
  }
  get aspect() {
    return this.el.videoWidth / this.el.videoHeight;
  }
  update() {
    const el = this.el;
    // 切到后台会被系统暂停，回来接着放
    if (el.paused && !document.hidden && performance.now() - this.tried > 1000) this.play();
    if (el.readyState >= 2 && el.currentTime !== this.at) {
      this.at = el.currentTime;
      this.tex.needsUpdate = true;
    }
  }
  dispose() {
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
    this.el.remove();
    URL.revokeObjectURL(this.url);
    this.tex.dispose();
    this.mat.dispose();
  }
}

interface Item {
  id: string;
  card: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** 静止的那张：照片，或者视频的封面 */
  still: THREE.MeshBasicMaterial;
  /** 录的视频；点开时才放 */
  video?: Blob;
  hasMic?: boolean;
  clip?: Clip;
  aspect: number;
  slot: number;
  /** 1 = 在镜头前，0 = 在自己的位置；新照片从 1 飞向 0 */
  birth: number;
  zoom: number;
  hover: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** 视频封面中间的播放标记，挂在树上时好认出来 */
function playMark(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.fillStyle = 'rgba(12, 14, 28, 0.55)';
  g.strokeStyle = 'rgba(255, 246, 226, 0.92)';
  g.lineWidth = r * 0.1;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = 'rgba(255, 246, 226, 0.95)';
  g.beginPath();
  g.moveTo(x - r * 0.3, y - r * 0.45);
  g.lineTo(x + r * 0.52, y);
  g.lineTo(x - r * 0.3, y + r * 0.45);
  g.closePath();
  g.fill();
}

export interface Frame {
  dt: number;
  time: number;
  rot: number;
  /** 聚散进度，0 树 1 星河 */
  e: number;
  shown: number;
  camera: THREE.PerspectiveCamera;
  hover: string | null;
  /** 星河里第 i 张照片对应的暖金色亮星世界坐标 */
  starPos?: (index: number, out: THREE.Vector3) => THREE.Vector3;
}

/** 照片：树上是小挂件或藏在饰品里，星河里对应旋臂上的暖金色亮星（photostars.ts），点开后放大到镜头前。 */
export class PhotoWall {
  readonly scene = new THREE.Scene();
  /** 正在放大播放的视频是否出声（用于外面压低背景音乐和同步静音按钮） */
  onVideoSound: ((playingSound: boolean) => void) | null = null;
  private items: Item[] = [];
  private zoomedId: string | null = null;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private maxAnisotropy: number;
  private maxEdge: number;

  constructor(maxAnisotropy: number, maxEdge: number) {
    this.maxAnisotropy = maxAnisotropy;
    this.maxEdge = maxEdge;
  }

  get size() {
    return this.items.length;
  }
  get count() {
    return this.items.length;
  }
  get zoomed() {
    return this.zoomedId;
  }
  get zoomedVideo(): { hasMic: boolean; muted: boolean } | null {
    const it = this.items.find((c) => c.id === this.zoomedId);
    if (!it?.video) return null;
    return { hasMic: !!it.hasMic, muted: it.clip ? it.clip.muted : true };
  }
  toggleZoomedMute(): boolean {
    const it = this.items.find((c) => c.id === this.zoomedId);
    if (!it?.video) return true;
    if (!it.clip) this.play(it, true);
    else it.clip.setMuted(!it.clip.muted);
    const muted = it.clip?.muted ?? true;
    this.onVideoSound?.(!muted);
    return muted;
  }
  idAt(index: number): string | null {
    return this.items[index]?.id ?? null;
  }
  indexOf(id: string): number {
    return this.items.findIndex((c) => c.id === id);
  }
  /** 每个位置上挂着谁 */
  slots(): (string | null)[] {
    const out: (string | null)[] = Array(SLOTS).fill(null);
    for (const c of this.items) if (c.slot < SLOTS) out[c.slot] = c.id;
    return out;
  }

  /** raw：原始照片，补一圈白边当小相片。video：录的视频，blob 是它的封面 */
  async add(id: string, blob: Blob, fly: boolean, _focus?: Focus, raw = false, video?: Blob, hasMic = false) {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, this.maxEdge / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k);
    const h = Math.round(bmp.height * k);
    const pad = raw ? Math.round(Math.min(w, h) * 0.05) : 0;
    const foot = raw ? pad * 3 : 0;
    const c = document.createElement('canvas');
    c.width = w + pad * 2;
    c.height = h + pad + (raw ? foot : 0);
    const g = c.getContext('2d')!;
    g.fillStyle = '#f7f3ea';
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, pad, pad, w, h);
    bmp.close();
    if (video) playMark(g, c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.18);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = this.maxAnisotropy;
    const still = cardMaterial(map);
    const card = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), still);
    const used = new Set(this.items.map((x) => x.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    this.scene.add(card);
    // 刚录好的视频一边放一边飞到树上（飞行时先静音，点开放大再出声）
    const it: Item = { id, card, still, video, hasMic, aspect: c.width / c.height, slot, birth: fly ? 1 : 0, zoom: 0, hover: 0 };
    this.items.push(it);
    if (fly) this.play(it, false);
  }

  remove(id: string) {
    const i = this.items.findIndex((c) => c.id === id);
    if (i < 0) return;
    const [it] = this.items.splice(i, 1);
    this.stop(it!);
    it!.still.map?.dispose();
    it!.still.dispose();
    it!.card.geometry.dispose();
    this.scene.remove(it!.card);
    if (this.zoomedId === id) this.zoomedId = null;
  }

  /** 同一时间只放一个：几个视频一起解码会把整个页面拖到 30 帧，停了也不恢复 */
  private play(it: Item, startUnmuted = false) {
    if (!it.video) return;
    if (it.clip) {
      if (startUnmuted) it.clip.setMuted(false);
      this.onVideoSound?.(this.zoomedId === it.id && !it.clip.muted);
      return;
    }
    for (const other of this.items) this.stop(other);
    it.clip = new Clip(it.video, startUnmuted, (muted) => {
      if (this.zoomedId === it.id) this.onVideoSound?.(!muted);
    });
    if (this.zoomedId === it.id) this.onVideoSound?.(!it.clip.muted);
  }
  /** 停下来，换回封面 */
  private stop(it: Item) {
    if (!it.clip) return;
    it.card.material = it.still;
    it.clip.dispose();
    it.clip = undefined;
    if (this.zoomedId === it.id) this.onVideoSound?.(false);
  }

  zoom(id: string | null) {
    const prev = this.items.find((c) => c.id === this.zoomedId);
    if (prev && prev.id !== id) prev.clip?.setMuted(true);
    this.zoomedId = id;
    const it = this.items.find((c) => c.id === id);
    if (it?.video) this.play(it, !!it.hasMic);
    else this.onVideoSound?.(false);
  }

  /** 树上离 (x, y) 最近的小相片；坐标是像素，slack 为额外容差 */
  pick(x: number, y: number, camera: THREE.PerspectiveCamera, slack: number): { id: string; d: number } | null {
    let best: { id: string; d: number } | null = null;
    const f = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    for (const it of this.items) {
      const m = it.card;
      if (!m.visible || slotKind(it.slot) !== 'card') continue;
      this.a.copy(m.position).applyMatrix4(camera.matrixWorldInverse);
      const z = -this.a.z;
      const r = (m.scale.y / 2 * f) / z;
      this.a.copy(m.position).project(camera);
      const d = Math.hypot((this.a.x * 0.5 + 0.5) * innerWidth - x, (0.5 - this.a.y * 0.5) * innerHeight - y) - r;
      if (d < slack && (!best || d < best.d)) best = { id: it.id, d };
    }
    return best;
  }

  update({ dt, time, rot, e, shown, camera, hover, starPos }: Frame) {
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const k = smooth(e);
    const anyZoom = this.zoomedId !== null;
    this.items.forEach((it, i) => {
      it.birth = Math.max(0, it.birth - dt / 1.9);
      it.zoom += ((it.id === this.zoomedId ? 1 : 0) - it.zoom) * (1 - Math.exp(-dt * 6));
      it.hover += ((it.id === hover ? 1 : 0) - it.hover) * (1 - Math.exp(-dt * 9));

      // 收回树上了就停
      if (it.birth === 0 && it.zoom < 0.02 && it.id !== this.zoomedId) this.stop(it);
      it.clip?.update();
      const playing = it.clip?.ready ? it.clip : null;
      if (playing) it.card.material = playing.mat;
      const aspect = playing?.aspect || it.aspect;

      const hook = HOOKS[it.slot]!;
      const ang = hook.a + rot;
      const isCard = slotKind(it.slot) === 'card';
      this.a.set(Math.sin(ang) * (hook.r + 0.08), -2.8 + hook.h * 5.75 - 0.06, Math.cos(ang) * (hook.r + 0.08));
      const front = Math.cos(ang);
      if (starPos && k > 0.001) starPos(i, this.b);
      else this.b.copy(this.a);

      const { card } = it;
      card.position.lerpVectors(this.a, this.b, k);
      card.position.y += Math.sin(Math.PI * k) * 0.8;
      const tall = aspect < 0.5;
      let height = (tall ? 0.8 : 0.5) * (1 + it.hover * 0.15) * (1 - k) + 0.12 * k;
      let opacity = isCard ? THREE.MathUtils.smoothstep(front, -0.05, 0.35) * Math.max(0, 1 - k * 2.5) * shown : 0;
      card.quaternion.copy(camera.quaternion);
      card.rotateZ(Math.sin(it.slot * 1.9 + time * 0.8) * 0.08 * (1 - it.zoom));
      card.rotateY(front * Math.sin(ang) * 0.6 * (1 - it.zoom) * (1 - k));

      const w = Math.max(smooth(Math.min(1, it.zoom * 1.02)), smooth(it.birth));
      if (w > 0.001) {
        const dist = 4.2;
        const fit = Math.min(2 * tan * dist * 0.78, (2 * tan * dist * camera.aspect * 0.86) / aspect);
        this.a.set(0, 0.04, -dist).applyMatrix4(camera.matrixWorld);
        card.position.lerp(this.a, w);
        height += (fit - height) * w;
        opacity += (1 - opacity) * Math.min(1, w * 3);
      }
      if (anyZoom) opacity *= 0.3 + 0.7 * it.zoom;
      card.scale.set(height * aspect, height, 1);
      card.material.opacity = opacity;
      card.visible = opacity > 0.01;
      card.renderOrder = w > 0.02 ? 1000 : Math.round(card.position.z * 10);
    });
    this.scene.visible = true;
  }
}
