import type { ThemeId } from './state.ts';

export interface Theme {
  name: string;
  bg: string;
  glow: string;
  /** 粒子：树身闪粉暗部、闪粉亮色、灯串、彩球红、冰晶、暖白、星河旋臂、星河星云 */
  particles: [string, string, string, string, string, string, string, string];
  /** 极光的下沿与上沿，夜空的上下两端 */
  aurora: [string, string];
  sky: [string, string];
  star: string;
  /** 照片相框用色 */
  paper: string;
  ink: string;
  dark: string;
  accent: string;
  ribbonA: string;
  ribbonB: string;
}

export const THEMES: Record<ThemeId, Theme> = {
  classic: {
    name: '极光',
    bg: '#040a1c',
    glow: '#0d2a4a',
    particles: ['#3b5c8c', '#f0f6ff', '#ffb04a', '#f0283c', '#cdeeff', '#ffdda6', '#7fb2ff', '#ff8fb8'],
    aurora: ['#1fd3a0', '#4a35c8'],
    sky: ['#0b0a36', '#0b2342'],
    star: '#ffc766',
    paper: '#f7f3ea',
    ink: '#1b3350',
    dark: '#0a1c38',
    accent: '#f0c77c',
    ribbonA: '#1d6a5c',
    ribbonB: '#b92638',
  },
  ice: {
    name: '冰雪',
    bg: '#02061a',
    glow: '#0c2358',
    particles: ['#2a6fb8', '#cfe9ff', '#bcd8ff', '#86d7ff', '#eef7ff', '#eaf2ff', '#6fb4ff', '#b79cff'],
    aurora: ['#3fb8ff', '#5b4dff'],
    sky: ['#070d34', '#15386c'],
    star: '#cfe4ff',
    paper: '#eff5fd',
    ink: '#1c3260',
    dark: '#0a1a44',
    accent: '#bcd4ff',
    ribbonA: '#3f79c4',
    ribbonB: '#a48fe0',
  },
  pink: {
    name: '粉紫',
    bg: '#0a0312',
    glow: '#341247',
    particles: ['#b03c86', '#ffc4e2', '#ffd08a', '#ff5f9e', '#ffe3f0', '#ffe6bd', '#c79bff', '#ff7fb4'],
    aurora: ['#ff6fb8', '#6a3cff'],
    sky: ['#160a36', '#40205c'],
    star: '#ffc97a',
    paper: '#fdf1f5',
    ink: '#52294f',
    dark: '#2a1038',
    accent: '#f5c8a8',
    ribbonA: '#d9709c',
    ribbonB: '#9d75cf',
  },
};
