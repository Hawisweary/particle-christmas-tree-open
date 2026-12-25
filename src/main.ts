import '@fontsource/pinyon-script/latin-400.css';
import '@fontsource/bodoni-moda/latin-600.css';
import './style.css';
import { Album } from './album.ts';
import { Audio } from './audio.ts';
import { Booth } from './booth/capture.ts';
import { toFace } from './booth/face.ts';
import { Camera } from './input/camera.ts';
import { Gestures } from './input/gestures.ts';
import { bindPointer } from './input/pointer.ts';
import { chapters, SONG_CUE } from './scene/cue.ts';
import { MAX_PHOTOS } from './scene/photos.ts';
import { World } from './scene/world.ts';
import { isAllowed, store, type Action, type ThemeId } from './state.ts';
import { loadSettings, photoStore, saveSettings, type PhotoRecord } from './storage.ts';
import { THEMES } from './themes.ts';
import { Awake } from './ui/awake.ts';
import { $, toast, wait } from './ui/dom.ts';
import { Guide } from './ui/guide.ts';
import { isMobile } from './scene/quality.ts';
import { HandCursor } from './ui/cursor.ts';
import { Dwell } from './ui/dwell.ts';
import { Envelope } from './ui/envelope.ts';
import { Hud } from './ui/hud.ts';
import { GIFT_PHOTOS } from './media.ts';
import { GIFT } from './gift.ts';
import { Panel } from './ui/panel.ts';
import { savePhoto, saveVideo, closeLongpress } from './ui/save.ts';

const app = $('app');
const stage = $<HTMLCanvasElement>('stage');
store.settings = loadSettings();

let world: World;
try {
  world = new World(stage, store.settings.theme, store.settings.topper);
} catch (e) {
  $('intro').innerHTML = '<p class="fatal">这个浏览器画不出粒子树，请换新版 Chrome、Edge 或 Safari 打开。</p>';
  throw e;
}
// 歌名那句粒子拼成的字，见 gift.ts
world.setWord(GIFT.word);
const audio = new Audio();
audio.onFallback = () => {
  world.dropCue();
  buildChapters();
};
const awake = new Awake();
const camera = new Camera($<HTMLVideoElement>('cam'));
const hud = new Hud(camera.video);
const guide = new Guide();
guide.onPass = () => audio.chime();
let photos: PhotoRecord[] = [];

// ---------- 动作层：手势、鼠标、触摸都从这里进 ----------

let toldFirstShot = false;
let toldMorph = false;
let lastTreeTap: { t: number; x: number; y: number } | null = null;
const SLACK = { hand: 64, mouse: 10, touch: 22 };
const coarse = matchMedia('(pointer: coarse)').matches;
const slack = (isHand: boolean) => (isHand ? SLACK.hand : coarse ? SLACK.touch : SLACK.mouse);

let meteorOpen = false;
const envelope = new Envelope({
  close: () => dispatch({ type: 'close' }),
  sound: (what) => (what === 'open' ? audio.chime() : audio.paper(what === 'slide')),
});
function closeAll() {
  const open = world.photos.zoomed !== null || world.letterOpen || meteorOpen;
  world.photos.zoom(null);
  world.openLetter(false);
  envelope.hide();
  meteorOpen = false;
  sync();
  return open;
}

function tap(x: number, y: number, hand: boolean) {
  $('savebar').hidden = true;
  if (world.letterOpen && (hand ? envelope.tap(x, y) : envelope.skip())) return;
  if (closeAll()) return;
  const hit = world.pick(x, y, slack(hand));
  if (hit?.type !== 'tree') lastTreeTap = null;
  if (hit?.type === 'star') {
    audio.chime();
    world.openLetter(true);
    envelope.show();
    sync();
  } else if (hit?.type === 'photo') {
    audio.chime();
    const slot = world.photos.slots().indexOf(hit.id);
    if (store.screen === 'tree' && slot >= 0) world.sparkleSlot(slot);
    world.photos.zoom(hit.id);
    sync();
  } else if (hit?.type === 'charm') {
    audio.chime();
    world.sparkleSlot(hit.slot);
    if (!toldFirstShot) {
      toldFirstShot = true;
      toast(camera.live ? '这个挂件还空着。比 ✌️ 一秒拍张照，就会藏进去' : '这个挂件还空着。拍一张或上传一张，就会藏进去');
    }
  } else if (hit?.type === 'meteor') {
    audio.chime();
    world.meteor.hold();
    $('meteor-text').textContent = world.meteor.currentLine;
    meteorOpen = true;
    sync();
  } else if (store.screen === 'galaxy') {
    if (!hand) return dispatch({ type: 'gather' });
    // 手指得不那么准，适当放大容差就近打开一颗亮星
    const near = world.pick(x, y, 110);
    if (near?.type === 'photo') {
      audio.chime();
      world.photos.zoom(near.id);
      sync();
    }
  } else if (hit?.type === 'tree' && !hand) {
    const now = performance.now();
    const px = x * innerWidth;
    const py = y * innerHeight;
    if (lastTreeTap && now - lastTreeTap.t < 380 && Math.hypot(px - lastTreeTap.x, py - lastTreeTap.y) < 48) {
      lastTreeTap = null;
      dispatch({ type: 'burst' });
      return;
    }
    lastTreeTap = { t: now, x: px, y: py };
    world.sparkleAt(x, y);
    if (!toldMorph) {
      toldMorph = true;
      toast('双击树身或点下方“散成星河”，就能散成星河');
    }
  } else world.firework(x, y);
}

function dispatch(a: Action) {
  if (!isAllowed(store.screen, a.type)) return;
  switch (a.type) {
    case 'burst':
      $('savebar').hidden = true;
      closeAll();
      world.burst();
      audio.burst();
      store.setScreen('galaxy');
      break;
    case 'gather':
      closeAll();
      world.gather();
      audio.gather();
      store.setScreen('tree');
      break;
    case 'rotate':
      // 竖屏的银河是斜着立起来的，上下划也能转
      if (!world.photos.zoomed && !world.letterOpen) world.rotate((a.dx + (store.screen === 'galaxy' ? (a.dy ?? 0) * world.galaxyLean : 0)) * 4.6);
      break;
    case 'tap':
      tap(a.x, a.y, a.hand);
      break;
    case 'close':
      closeAll();
      break;
    case 'booth':
      if (!camera.live) return;
      closeAll();
      $('savebar').hidden = true;
      panel.close();
      guide.finish();
      toast('');
      booth.enter();
      break;
    case 'cycle':
      booth.cycle(a.dir);
      break;
    case 'shoot':
      void booth.shoot();
      break;
    case 'confirm':
      void booth.confirm();
      break;
    case 'retake':
      booth.retake();
      break;
  }
}

const cursor = new HandCursor();
const dwell = new Dwell($('cursor'));
let cursorDown = false;
const gestures = new Gestures(
  camera.video,
  (a) => {
    guide.feed(a);
    dispatch(a);
  },
  (f) => {
    hud.draw(f);
    cursor.set(f.cursor);
    booth.handFeedback(f.pen);
  },
);
gestures.wantFaces = () => booth.wantsFaces;
gestures.onFaces = (list, aspect, ext) => booth.seeFaces(list.map((f, i) => toFace(f, aspect, true, ext?.[i])), aspect);
gestures.wantMask = () => booth.wantsMask;
gestures.onMask = (m) => booth.seeMask(m);
hud.onLost = () => !booth.active && $('guide').hidden && toast('看不清你的手：请靠近一点，或者开盏灯');

const point = (x: number, y: number, hand: boolean) => {
  const on = store.screen === 'tree' || store.screen === 'galaxy';
  const overlay = world.photos.zoomed !== null || world.letterOpen || meteorOpen;
  world.hover = on && !overlay ? world.pick(x, y, slack(hand)) : null;
  // 放大照片或贺卡时允许食指停一秒关闭，信封没拆就是拆开（Dwell 会等手移开再重新计时）
  const hot = on && (overlay ? hand : world.hover !== null && world.hover.type !== 'tree');
  cursor.hot(hand && hot);
  stage.style.cursor = !overlay && hot ? 'pointer' : '';
  return hot;
};
bindPointer(stage, dispatch, (x, y) => point(x, y, false));
stage.addEventListener('pointerleave', () => (world.hover = null));

// ---------- 照片 ----------

let saveTimer = 0;

const save = (p: { blob: Blob; video?: Blob }) => void (p.video ? saveVideo(p.video, p.video.type === 'video/mp4' ? 'mp4' : 'webm') : savePhoto(p.blob));

async function hang(blob: Blob, focus?: PhotoRecord['focus'], edit?: PhotoRecord['edit'], video?: Blob, hasMic = false): Promise<boolean> {
  if (photos.length >= MAX_PHOTOS) {
    toast(`树上已经挂满 ${MAX_PHOTOS} 张。先保存这张，或者在设置里摘掉一张`, 7000);
    return false;
  }
  const rec: PhotoRecord = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, blob, focus, createdAt: Date.now(), edit, video, hasMic };
  photos.push(rec);
  await world.photos.add(rec.id, blob, true, focus, false, video, hasMic);
  photoStore.put(rec).catch(() => toast(`${video ? '视频' : '照片'}挂上了，但浏览器没让保存，刷新后会消失。记得先下载`));
  // 等它飞到树上再传，压缩那一下不会让画面顿住
  setTimeout(() => void album.sync(), 2500);
  panel.render();
  $('savebar').hidden = false;
  $('savebar-btn').textContent = video ? '保存视频' : '保存照片';
  $('savebar-btn').onclick = () => save(rec);
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => ($('savebar').hidden = true), 12_000);
  return true;
}

function takeDown(id: string) {
  photos = photos.filter((p) => p.id !== id);
  world.photos.remove(id);
  void photoStore.remove(id);
  panel.render();
}

// ---------- 两个人的树 ----------

const localStore = (() => {
  try {
    return localStorage;
  } catch {
    return null;
  }
})();
/** 开场和拍照时不往树上加东西，免得顿一下 */
const calm = () => store.screen === 'intro' || store.screen === 'tree' || store.screen === 'galaxy';
async function untilCalm() {
  if (calm()) return;
  while (!calm()) await wait(500);
  await wait(3000);
}
/** 传到网上的版本：最长边 2400 的 JPEG，一张一两兆，照片条打印也够清楚 */
async function forAlbum(blob: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#f7f3ea';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const small = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  c.width = c.height = 0; // iPhone 的画布内存要主动还
  const fits = blob.type === 'image/jpeg' || blob.type === 'image/png';
  return small && (small.size < blob.size || !fits) ? small : blob;
}
const album = new Album(
  {
    photos: () => photos.filter((p) => !p.gift),
    room: () => photos.length < MAX_PHOTOS,
    add: async (p) => {
      await untilCalm();
      await world.photos.add(p.id, p.blob, false, p.focus, false, p.video);
      photos.push(p);
      photoStore.put(p).catch(() => {}); // 存不下也没关系，网上有
      panel.render();
    },
    drop: takeDown,
    shrink: forAlbum,
    changed: () => panel.renderAlbum(),
    arrived: (n) => calm() && toast(`树上新挂了 ${n} 张照片`),
  },
  import.meta.env.BASE_URL,
  localStore,
);
// 开着网页时每分钟对一次；十分钟没碰过就改成五分钟一次，免得一直开着把每天的免费次数用完
let touchedAt = Date.now();
let minutes = 0;
setInterval(() => {
  minutes++;
  if (!document.hidden && calm() && (Date.now() - touchedAt < 600_000 || minutes % 5 === 0)) void album.sync();
}, 60_000);
addEventListener('online', () => void album.sync());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && calm()) void album.sync();
});

const panel = new Panel(
  () => photos.map((p) => ({ id: p.id, blob: p.blob, video: p.video, gift: p.gift, hasEdit: !!p.edit })),
  {
    save,
    edit: (id) => {
      const rec = photos.find((p) => p.id === id);
      if (rec?.edit) {
        closeAll();
        void booth.reedit(rec.edit);
      }
    },
    remove: (id) => {
      takeDown(id);
      album.removed([id]);
    },
    clear: () => {
      const mine = photos.filter((p) => !p.gift).map((p) => p.id);
      mine.forEach((id) => world.photos.remove(id));
      photos = photos.filter((p) => p.gift);
      void photoStore.clear();
      $('savebar').hidden = true;
      panel.render();
      album.removed(mine);
    },
  },
  album,
);

const booth = new Booth({
  world,
  camera,
  audio,
  onHang: hang,
  analyze: async (img) => {
    const { faces, faces3d, mask, aspect } = await gestures.analyze(img);
    return { faces: faces.map((f, i) => toFace(f, aspect, false, faces3d[i])), mask };
  },
  onWriting: (on) => (gestures.drawing = on),
  onPenMode: (m) => (gestures.penMode = m),
  modelsReady: () => gestures.ready,
  loadFace3d: () => gestures.loadFace3d(),
  face3dReady: () => gestures.face3dReady,
  face3dEnabled: () => gestures.face3dEnabled,
  setFace3d: (on) => gestures.setFace3dEnabled(on),
  videoBitrate: () => (world.tier === 'high' ? 6_000_000 : world.tier === 'mid' ? 4_000_000 : 2_500_000),
});

// 先挂随网页送出的照片，再挂这台设备上存着的
void (async () => {
  for (const url of GIFT_PHOTOS.slice(0, MAX_PHOTOS)) {
    try {
      const blob = await (await fetch(url)).blob();
      const id = `gift-${url}`;
      await world.photos.add(id, blob, false, undefined, true);
      photos.push({ id, blob, createdAt: 0, gift: true });
    } catch (e) {
      console.warn('gift/photos 里有一张图打不开', url, e);
    }
  }
  // 无痕模式可能禁用 IndexedDB，照片只在本次有效
  const saved = await photoStore.all().catch(() => []);
  for (const p of saved) {
    if (photos.length >= MAX_PHOTOS) break;
    await world.photos.add(p.id, p.blob, false, p.focus, false, p.video, p.hasMic).then(() => photos.push(p), () => {});
  }
  panel.render();
  void album.sync();
})();

// ---------- 开场与摄像头 ----------

const inApp = /MicroMessenger|xhsdiscover|XiaoHongShu/i.test(navigator.userAgent);
const CAMERA_HELP = {
  denied: '没有开启摄像头，用鼠标或触摸也能玩：拖动旋转，点星星和挂件有惊喜',
  missing: '没找到可用的摄像头，用鼠标或触摸也能玩：拖动旋转，点星星和挂件有惊喜',
  unsupported: '这里打不开摄像头，用鼠标或触摸也能玩：拖动旋转，点星星和挂件有惊喜',
};

let askTimer = 0;
async function startCamera(first: boolean) {
  asked = true;
  clearTimeout(askTimer);
  askTimer = 0;
  const err = await camera.start();
  if (err) {
    toast(inApp ? '想用手势和拍照，请点右上角 ···，选择用系统浏览器打开' : CAMERA_HELP[err], 8000);
    return;
  }
  if (!gestures.ready) {
    hud.status('正在准备手势 0%');
    try {
      await gestures.load((r) => {
        world.governor.hold(4);
        hud.status(`正在准备手势 ${Math.round(r * 100)}%`);
      });
      world.governor.hold(4);
    } catch (e) {
      console.error(e);
      hud.status('手势没加载成功');
      toast((e as Error).name === 'NetworkError' ? '网络不太好，手势还没下载完，拍照照常能用。换个网络，重开摄像头可以再试' : '这个浏览器认不了手势，拍照和点按照常能用。把系统升级一下，或换个浏览器打开（iPhone 用 Safari）再试', 9000);
      return;
    }
  }
  if (first && camera.live && !booth.active) guide.show((toBooth) => {
    if (narrow.matches) rewrite();
    if (!toBooth && !booth.active) toast('比 ✌️ 保持一秒，拍张照藏进挂件里', 7000);
  });
}

// 有那首歌时开场跟着歌卡点，见 scene/cue.ts
world.clock = () => audio.songTime();
const cue = SONG_CUE;
const chaptersEl = $('chapters');
let chapterSegs: { at: number; end: number; btn: HTMLButtonElement }[] = [];
function buildChapters() {
  const list = chapters(world.cue);
  chapterSegs = list.map((ch) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = ch.label;
    const bar = document.createElement('i');
    bar.append(document.createElement('em'));
    const txt = document.createElement('span');
    txt.textContent = ch.label;
    btn.append(txt, bar);
    btn.addEventListener('click', () => {
      if (!world.telling) return;
      if (world.cue) audio.seek(world.cue.start + ch.at);
      world.seekStory(ch.at);
    });
    return { at: ch.at, end: ch.end, btn };
  });
  chaptersEl.replaceChildren(...chapterSegs.map((s) => s.btn));
}
function updateChapters() {
  const st = world.storyState;
  if (!st.active) return;
  for (const seg of chapterSegs) {
    const p = st.real <= seg.at ? 0 : st.real >= seg.end ? 1 : (st.real - seg.at) / Math.max(0.01, seg.end - seg.at);
    seg.btn.style.setProperty('--p', p.toFixed(3));
    if (st.real >= seg.at && st.real < seg.end) seg.btn.setAttribute('aria-current', 'step');
    else seg.btn.removeAttribute('aria-current');
  }
}

function tellStory(first: boolean) {
  world.cue = audio.hasSong ? cue : null;
  buildChapters();
  // 第一次看不露章节名，免得提前知道后面有什么；“再看一遍”时才能跳着看
  chaptersEl.hidden = first;
  if (first) world.openGift();
  else {
    clearTimeout(askTimer);
    askTimer = 0;
    audio.seek(cue.start);
    world.replay();
  }
  panel.close();
  $('savebar').hidden = true;
  store.setScreen('story');
  wake();
}
$('open-gift').addEventListener('click', () => {
  awake.start();
  // 开场跟着歌卡点，开头八音盒那几下不能被淡入吃掉
  audio.start(store.settings.muted, audio.hasSong ? cue.start : 0, audio.hasSong ? 0.03 : 2.5);
  tellStory(true);
  // 歌先缓冲够 40 秒（或者开场放完了），再趁看开场的工夫把手势识别的文件下好：网慢时开了摄像头要干等近一分钟
  if (!navigator.mediaDevices?.getUserMedia) return;
  const timer = window.setInterval(() => {
    if (world.telling && audio.ahead < 40) return;
    clearInterval(timer);
    gestures.warm();
  }, 1000);
});
function skipStory() {
  if (!world.telling) return;
  const at = audio.songTime() ?? 0;
  if (world.cue && at < cue.skip) audio.seek(cue.skip);
  world.skipStory();
}
$('skip-story').addEventListener('click', skipStory);
$('btn-replay').addEventListener('click', () => (store.screen === 'tree' || store.screen === 'galaxy') && tellStory(false));

let asked = false;
world.onBeat = (beat) => {
  if (beat !== 'end') return audio.beat(beat);
  store.setScreen('tree');
  if (asked) return;
  asked = true;
  // 等星星两边的字写完、第一轮烟花看过一会儿，再弹摄像头授权；如果用户已切走或打开面板就取消
  clearTimeout(askTimer);
  askTimer = window.setTimeout(() => {
    askTimer = 0;
    if (store.screen !== 'tree' || camera.live || panel.isOpen || booth.active) return;
    void startCamera(true);
  }, 6200);
};
world.onFirework = (delay, size) => audio.boom(delay, size);

// 显卡中断后一般一两秒就自己恢复；等不到就请人点一下重开。切到后台的时间不算
let lostFor = 0;
let lostTimer = 0;
world.onLost = (lost) => {
  clearInterval(lostTimer);
  lostFor = 0;
  if (!lost) return void ($('lost').hidden = true);
  lostTimer = window.setInterval(() => {
    if (document.hidden || ++lostFor < 4) return;
    clearInterval(lostTimer);
    $('lost').hidden = false;
  }, 1000);
};
$('lost-reload').addEventListener('click', () => location.reload());

// ---------- 控件 ----------

for (const [id, t] of Object.entries(THEMES)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.theme = id;
  b.title = t.name;
  b.setAttribute('aria-label', `${t.name}主题`);
  b.style.background = `linear-gradient(135deg, ${t.particles[0]} 0 50%, ${t.particles[2]} 50%)`;
  b.addEventListener('click', () => store.patch({ theme: id as ThemeId }));
  $('themes').append(b);
}
$('btn-topper').addEventListener('click', () => store.patch({ topper: store.settings.topper === 'star' ? 'heart' : 'star' }));
$('btn-mute').addEventListener('click', () => store.patch({ muted: !store.settings.muted }));
$('btn-panel').addEventListener('click', () => (panel.isOpen ? panel.close() : panel.open()));
$('btn-shoot').addEventListener('click', () => dispatch({ type: 'booth' }));
$('btn-morph').addEventListener('click', () => dispatch({ type: store.screen === 'galaxy' ? 'gather' : 'burst' }));
const syncVideoSound = () => {
  const btn = $('video-sound');
  const zv = world.photos.zoomedVideo;
  if (!zv) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  const on = !zv.muted;
  btn.setAttribute('aria-pressed', String(on));
  btn.textContent = on ? '🔊 静音' : '🔇 开声音';
};
world.photos.onVideoSound = (playing) => {
  if (!booth.active) audio.setDuck(playing);
  syncVideoSound();
};
$('video-sound').addEventListener('click', (e) => {
  e.stopPropagation();
  world.photos.toggleZoomedMute();
  syncVideoSound();
});
$('close-hint').addEventListener('click', () => envelope.skip() || closeAll());
$('btn-camera').addEventListener('click', () => {
  if (camera.live) {
    camera.stop();
    guide.finish();
    toast('摄像头已关闭');
  } else void startCamera(false);
});
const file = $<HTMLInputElement>('file');
$('btn-upload').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  const list = [...(file.files ?? [])];
  file.value = '';
  if (list.length && (store.screen === 'tree' || store.screen === 'galaxy')) {
    world.photos.zoom(null);
    void booth.upload(list);
  }
});

camera.onChange = () => {
  app.dataset.camera = camera.live ? 'on' : 'off';
  world.calm = camera.live || isMobile();
  $('btn-camera').setAttribute('aria-label', camera.live ? '关闭摄像头' : '开启摄像头');
  $('btn-camera').title = camera.live ? '关闭摄像头' : '开启摄像头';
  if (!camera.live) {
    $('ring').classList.remove('on');
    cursor.set(null);
  }
  // 选相框时摄像头没了就退回树；倒计时里由拍照流程自己处理
  if (!camera.live && store.screen === 'setup') booth.exit();
};

// 3 秒无操作，控件自动隐藏
let idleTimer = 0;
function wake() {
  awake.poke();
  touchedAt = Date.now();
  app.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if (panel.isOpen || $('controls').matches(':focus-within, :hover') || $('dock').matches(':hover')) return wake();
    app.classList.add('idle');
  }, 3000);
}
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'focusin'] as const) addEventListener(ev, wake, { passive: true });

// 点设置面板外部关闭；点在画布上时拦住穿透，避免同时触发背后的树或烟花
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!panel.isOpen || !$('longpress').hidden) return;
    const target = e.target as Node | null;
    if (target && ($('panel').contains(target) || $('btn-panel').contains(target))) return;
    panel.close();
    if (target === stage) e.stopPropagation();
  },
  true,
);

addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('longpress').hidden) closeLongpress();
  else if (panel.isOpen) panel.close();
  else if (booth.active) booth.exit();
  else if (closeAll()) return;
  else if (guide.active) guide.finish();
  else if (store.screen === 'story') skipStory();
  else dispatch({ type: 'close' });
});

// ---------- 状态同步到界面 ----------

let seen = store.settings;
/** 量出字在屏幕上占的地方，告诉烟花 */
const measure = () => {
  const box = (ids: string[]) => {
    const rs = ids.map((id) => $(id).getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return [];
    const [l, t, r, b] = [Math.min(...rs.map((r) => r.left)), Math.min(...rs.map((r) => r.top)), Math.max(...rs.map((r) => r.right)), Math.max(...rs.map((r) => r.bottom))];
    return [{ x: l / innerWidth, y: t / innerHeight, w: (r - l) / innerWidth, h: (b - t) / innerHeight }];
  };
  world.quiet([...box(['g-to', 'g-name']), ...box(['g-title'])]);
  world.echo.set(['g-name', 'g-wish'].map((id) => {
    const [r, s] = [$(id).getBoundingClientRect(), getComputedStyle($(id))];
    return { text: $(id).textContent ?? '', font: `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`, x: r.left + parseFloat(s.paddingLeft), top: r.top + parseFloat(s.paddingTop), line: parseFloat(s.lineHeight) };
  }), innerWidth, innerHeight);
};
const greetSize = new ResizeObserver(measure);
for (const id of ['greeting', 'g-name', 'g-wish']) greetSize.observe($(id));
void document.fonts.ready.then(measure);
/** 手机和竖屏上，新手提示占着字的位置（同 style.css） */
const narrow = matchMedia('(max-width: 720px), (max-aspect-ratio: 1/1)');
let greeted = '';
/** 从头再写一遍 */
const rewrite = () => $('greeting').getAnimations({ subtree: true }).forEach((a) => a instanceof CSSAnimation && (a.currentTime = 0));
/** 树旁边的字：最后一个词放大，前面的写成小字（To My Dear / Friend，Merry / Christmas） */
function greet(to: string, title: string) {
  if (greeted === (greeted = `${to}\n${title}`)) return;
  const cut = (t: string) => /^(.*\s)?(\S*)$/s.exec(t.replace(/[,，\s]+$/, ''))!.slice(1).map((v) => (v ?? '').trim()) as [string, string];
  const [lead, name] = cut(to);
  const [small, big] = cut(title);
  const el = $('greeting');
  // 一个汉字大约顶两个半花体字母宽
  const wide = (t: string) => String(Math.max(1, [...t].reduce((n, c) => n + (c > '\u2e80' ? 2.6 : 1), 0)));
  el.style.setProperty('--len', wide(name));
  el.style.setProperty('--len2', wide(big));
  $('g-to').textContent = lead;
  $('g-name').textContent = name;
  const h = $('g-title');
  h.querySelector('span')!.textContent = small;
  $('g-wish').textContent = big;
}
function sync() {
  const s = store.settings;
  app.dataset.screen = store.screen;
  camera.setFine(booth.active);
  app.toggleAttribute('data-booth', booth.active);
  world.boothActive = booth.active;
  app.style.setProperty('--accent', THEMES[s.theme].accent);
  app.style.setProperty('--bg', THEMES[s.theme].bg);
  app.style.setProperty('--glow', THEMES[s.theme].glow);
  greet(GIFT.to, s.title);
  envelope.setText({ to: GIFT.to, dear: GIFT.dear, title: s.title, message: s.message, signature: s.signature });
  app.toggleAttribute('data-letter', world.letterOpen);
  app.toggleAttribute('data-photo', world.photos.zoomed !== null);
  syncVideoSound();
  app.toggleAttribute('data-meteor', meteorOpen);
  $('meteor-card').hidden = !meteorOpen;
  world.meteor.lines = s.meteors;
  document.querySelectorAll<HTMLElement>('.swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === s.theme)));
  app.dataset.topper = s.topper;
  $('btn-topper').title = s.topper === 'star' ? '树顶换成爱心' : '树顶换成星星';
  $('btn-topper').setAttribute('aria-label', $('btn-topper').title);
  app.dataset.muted = String(s.muted);
  $('btn-mute').title = s.muted ? '打开声音' : '静音';
  $('btn-mute').setAttribute('aria-label', $('btn-mute').title);
  const morph = $('btn-morph');
  const inGalaxy = store.screen === 'galaxy';
  morph.textContent = inGalaxy ? '聚回圣诞树' : '散成星河';
  morph.setAttribute('aria-label', morph.textContent);
  morph.hidden = store.screen !== 'tree' && store.screen !== 'galaxy';
  if (s !== seen) {
    if (s.theme !== seen.theme) world.setTheme(s.theme);
    if (s.topper !== seen.topper) world.setTopper(s.topper);
    if (s.muted !== seen.muted) audio.setMuted(s.muted);
    seen = s;
    saveSettings(s);
  }
}
store.subscribe(sync);
camera.onChange();
sync();
void document.fonts.load('400 120px "Pinyon Script"', `${GIFT.word} ${GIFT.to} Merry`).then(() => {
  world.setWord(GIFT.word);
});

world.start();
world.prepare(cue);
$<HTMLButtonElement>('open-gift').disabled = false;
let lastT = 0;
const loop = (t: number) => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  const lv = audio.levels();
  world.setAudioLevels(lv.bass, lv.mid, lv.treble);
  // 和 style.css 里 #greeting 露出来的条件一致，倒影跟着字出现和消失
  world.wordsOn = store.screen === 'tree' && !world.letterOpen && world.photos.zoomed === null && !meteorOpen && $('savebar').hidden && !(guide.active && narrow.matches);
  if (world.telling) updateChapters();
  if (camera.live) {
    gestures.tick(t);
    cursor.tick(dt);
  }
  const c = cursor.active;
  if (c || world.telling || booth.active) awake.poke();
  const px = cursor.x * innerWidth;
  const py = cursor.y * innerHeight;
  if (booth.active) {
    const hot = booth.tick(c, px, py, cursorDown, dt);
    cursor.hot(hot);
    cursorDown = c?.down ?? false;
    if (dwell.tick(!!c?.point, hot, px, py, t)) booth.press(px, py);
    return;
  }
  if (c) {
    const hot = point(cursor.x, cursor.y, true);
    pointing = true;
    if (dwell.tick(!!c.point, hot, px, py, t)) {
      const a = { type: 'tap', x: cursor.x, y: cursor.y, hand: true } as const;
      guide.feed(a);
      dispatch(a);
    }
  } else if (pointing) {
    dwell.tick(false, false, 0, 0, t);
    pointing = false;
    world.hover = null;
  }
};
let pointing = false;
requestAnimationFrame(loop);

// ?debug 显示帧率、档位和识别耗时，真机调参用
if (new URLSearchParams(location.search).has('debug')) {
  const el = document.createElement('div');
  el.id = 'debug';
  app.append(el);
  setInterval(() => (el.textContent = `${world.governor.fps.toFixed(0)} fps · ${world.tier} ×${world.scale} · ${stage.width}×${stage.height} · 识别 ${gestures.cost.toFixed(1)} ms · 脸 ${gestures.faceError ? '加载失败' : gestures.faceCount}${gestures.maskError ? ' · 抠图加载失败' : ''}${gestures.error ? ` · 手势没加载成功：${gestures.error}` : ''}`), 500);
}
if (import.meta.env.DEV) Object.assign(window, { __x: { world, store, dispatch, booth, camera, gestures, hang, audio, cursor, guide } });
