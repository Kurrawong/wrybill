/**
 * Design tokens: the one source for colours, type, spacing, corners and elevation.
 *
 * CSS gets them as `--wb-*` custom properties in tokens.css, which is generated from this file
 * (`pnpm tokens`); a test fails if the two disagree. The SVG renderer imports the colours here
 * directly, because an exported SVG needs colour values rather than variables.
 *
 * To theme an embedded <wrybill-canvas>, or a page using these styles, override the
 * custom properties: `wrybill-canvas { --wb-accent: #0a7d5a; }`.
 */

export interface Colors {
  /** Page background behind panels. */
  bg: string;
  /** Background of the canvas and of inset areas such as inputs. */
  canvas: string;
  /** Dots of the canvas grid. */
  grid: string;
  /** Panels, cards, tables. */
  surface: string;
  fg: string;
  muted: string;
  border: string;
  /** Tree edges and stronger borders. */
  edge: string;
  accent: string;
  danger: string;
  warn: string;
  warnBg: string;
  /** One colour per top concept, reused in order when there are more than eight. */
  branches: string[];
}

export const LIGHT: Colors = {
  bg: '#e9edf1',
  canvas: '#f3f5f8',
  grid: '#cbd3dc',
  surface: '#ffffff',
  fg: '#19202a',
  muted: '#5b6676',
  border: '#d0d7df',
  edge: '#8c98a8',
  accent: '#2856c2',
  danger: '#b3261e',
  warn: '#8a4b00',
  warnBg: '#fdecc8',
  branches: ['#b4442b', '#5a49b4', '#96690a', '#1d7a6b', '#2c5fc0', '#a03a78', '#5d7a1c', '#8a5a3c'],
};

export const DARK: Colors = {
  bg: '#101419',
  canvas: '#151a21',
  grid: '#262e39',
  surface: '#1c222b',
  fg: '#e3e8ee',
  muted: '#93a0b1',
  border: '#2e3744',
  edge: '#5f6c7d',
  accent: '#7f9dff',
  danger: '#f2948c',
  warn: '#f5c56b',
  warnBg: '#3d2e12',
  branches: ['#e3806a', '#a497f2', '#d9ad45', '#5cc4b2', '#7f9dff', '#e07ab4', '#a6c25a', '#cf9a72'],
};

export const SHADOW = {
  light: '0 1px 2px rgba(18, 28, 44, .07), 0 2px 8px rgba(18, 28, 44, .05)',
  dark: '0 1px 2px rgba(0, 0, 0, .35), 0 2px 8px rgba(0, 0, 0, .25)',
};

export const FONT = {
  sans: '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: '"IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, monospace',
};

/** Type sizes in px. 2xs and xs are for dense canvas text and monospace metadata. */
export const TEXT = { '2xs': 10.5, xs: 11.5, sm: 12.5, md: 13.5, lg: 15, xl: 20, '2xl': 26 } as const;

export const WEIGHT = { regular: 400, medium: 500, bold: 600 } as const;

/** Spacing in px, on a 4px grid with two half steps. */
export const SPACE = { '0-5': 2, '1': 4, '1-5': 6, '2': 8, '2-5': 10, '3': 12, '4': 16, '5': 20, '6': 24, '8': 32, '12': 48 } as const;

/** Corner radii in px: marks, controls and chips, cards, panels and tables, pills. */
export const RADIUS = { xs: 3, sm: 6, md: 8, lg: 10, pill: 999 } as const;

/** Height of buttons, inputs and selects. */
export const CONTROL_HEIGHT = 30;

const kebab = (s: string) => s.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

function colorDecls(c: Colors, shadow: string, scheme: 'light' | 'dark'): string[] {
  const { branches, ...rest } = c;
  return [
    ...Object.entries(rest).map(([k, v]) => `--wb-${kebab(k)}: ${v};`),
    ...branches.map((v, i) => `--wb-b${i}: ${v};`),
    `--wb-shadow: ${shadow};`,
    `color-scheme: ${scheme};`,
  ];
}

const sizeDecls = (): string[] => [
  `--wb-sans: ${FONT.sans};`,
  `--wb-mono: ${FONT.mono};`,
  ...Object.entries(TEXT).map(([k, v]) => `--wb-text-${k}: ${v}px;`),
  ...Object.entries(WEIGHT).map(([k, v]) => `--wb-weight-${k}: ${v};`),
  ...Object.entries(SPACE).map(([k, v]) => `--wb-space-${k}: ${v}px;`),
  ...Object.entries(RADIUS).map(([k, v]) => `--wb-radius-${k}: ${v}px;`),
  `--wb-control-h: ${CONTROL_HEIGHT}px;`,
];

const block = (selector: string, decls: string[], indent = '  ') =>
  `${indent}${selector} {\n${decls.map(d => `${indent}  ${d}`).join('\n')}\n${indent}}`;

/**
 * The contents of tokens.css. Light values apply by default. Dark values apply when the
 * operating system prefers dark, unless `data-theme="light"` is set on the page root (or
 * `theme="light"` on a <wrybill-canvas>), and always inside `data-theme="dark"` or on a
 * <wrybill-canvas theme="dark">. Any element can carry `data-theme` to fix its own subtree.
 */
export function tokensCss(): string {
  const dark = colorDecls(DARK, SHADOW.dark, 'dark');
  return `/* Generated from packages/style/src/tokens.ts by \`pnpm tokens\`. Do not edit. */
@layer wb.tokens, wb.base, wb.primitives;

@layer wb.tokens {
${block(':root, :host, [data-theme="light"]', [...sizeDecls(), ...colorDecls(LIGHT, SHADOW.light, 'light')])}
  @media (prefers-color-scheme: dark) {
${block(':root:not([data-theme="light"]), :host(:not([theme="light"]))', dark, '    ')}
  }
${block('[data-theme="dark"], :host([theme="dark"])', dark)}
}
`;
}
