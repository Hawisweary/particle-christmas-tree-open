import { GIFT } from './gift.ts';

export type Screen = 'intro' | 'story' | 'tree' | 'galaxy' | 'setup' | 'countdown' | 'preview';

/** 手势、鼠标和触摸都先变成这一套动作，画面不关心来源。 */
export type Action =
  | { type: 'burst' }
  | { type: 'gather' }
  /** dy 只有竖屏的银河用得上 */
  | { type: 'rotate'; dx: number; dy?: number }
  /** 点一下：鼠标、触摸或捏合。坐标是屏幕比例 */
  | { type: 'tap'; x: number; y: number; hand: boolean }
  | { type: 'close' }
  | { type: 'booth' }
  | { type: 'cycle'; dir: 1 | -1 }
  | { type: 'shoot' }
  | { type: 'confirm' }
  | { type: 'retake' };

/** 每个画面允许的动作，其余一律忽略。 */
const ALLOWED: Record<Screen, ReadonlyArray<Action['type']>> = {
  intro: [],
  story: [],
  tree: ['burst', 'rotate', 'tap', 'close', 'booth'],
  galaxy: ['gather', 'rotate', 'tap', 'close', 'booth'],
  setup: ['cycle', 'shoot'],
  countdown: [],
  preview: ['confirm', 'retake'],
};

export const isAllowed = (screen: Screen, type: Action['type']) => ALLOWED[screen].includes(type);

export type ThemeId = 'classic' | 'ice' | 'pink';
export type Topper = 'star' | 'heart';

export interface Settings {
  title: string;
  message: string;
  signature: string;
  meteors: string[];
  showDate: boolean;
  theme: ThemeId;
  topper: Topper;
  muted: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  ...GIFT,
  showDate: true,
  theme: 'classic',
  topper: 'star',
  muted: false,
};

type Listener = () => void;

class Store {
  screen: Screen = 'intro';
  settings: Settings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<Listener>();

  subscribe(fn: Listener) {
    this.listeners.add(fn);
  }
  setScreen(screen: Screen) {
    if (screen === this.screen) return;
    this.screen = screen;
    this.emit();
  }
  patch(p: Partial<Settings>) {
    this.settings = { ...this.settings, ...p };
    this.emit();
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
}

export const store = new Store();
