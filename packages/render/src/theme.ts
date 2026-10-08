/** Colours shared by the web component's CSS and the static SVG renderer. */
export interface Palette {
  canvas: string;
  surface: string;
  fg: string;
  muted: string;
  border: string;
  edge: string;
  accent: string;
  /** One colour per top concept, reused in order when there are more than eight. */
  branches: string[];
}

export const LIGHT: Palette = {
  canvas: '#f3f5f8',
  surface: '#ffffff',
  fg: '#19202a',
  muted: '#5b6676',
  border: '#d0d7df',
  edge: '#8c98a8',
  accent: '#2856c2',
  branches: ['#b4442b', '#5a49b4', '#96690a', '#1d7a6b', '#2c5fc0', '#a03a78', '#5d7a1c', '#8a5a3c'],
};

export const DARK: Palette = {
  canvas: '#151a21',
  surface: '#1c222b',
  fg: '#e3e8ee',
  muted: '#93a0b1',
  border: '#2e3744',
  edge: '#5f6c7d',
  accent: '#7f9dff',
  branches: ['#e3806a', '#a497f2', '#d9ad45', '#5cc4b2', '#7f9dff', '#e07ab4', '#a6c25a', '#cf9a72'],
};

export const branchColor = (p: Palette, branch: number) => branch < 0 ? p.fg : p.branches[branch % p.branches.length];

/** Mixes `a` into `b`: t = 0 gives b, t = 1 gives a. Both are #rrggbb. */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v * t + pb[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}

/** Container tint by depth, as a fraction of the branch colour. */
export const tint = (depth: number) => Math.min(4 + depth * 3, 16) / 100;
