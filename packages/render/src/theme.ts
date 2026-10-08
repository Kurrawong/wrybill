import { DARK as DARK_COLORS, LIGHT as LIGHT_COLORS, type Colors } from '@wrybill/style';

/** Colours for the static SVG renderer, taken from the shared design tokens. */
export type Palette = Colors;

export const LIGHT: Palette = LIGHT_COLORS;
export const DARK: Palette = DARK_COLORS;

export const branchColor = (p: Palette, branch: number) => branch < 0 ? p.fg : p.branches[branch % p.branches.length];

/** Mixes `a` into `b`: t = 0 gives b, t = 1 gives a. Both are #rrggbb. */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v * t + pb[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}

/** Container tint by depth, as a fraction of the branch colour. */
export const tint = (depth: number) => Math.min(4 + depth * 3, 16) / 100;
