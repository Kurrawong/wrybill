/**
 * Design tokens: the one source for colours, type, spacing, corners, elevation and motion.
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
  /** Background of the canvas and of inset areas such as code, the Turtle editor and tracks. */
  canvas: string;
  /** Dots of the canvas grid. */
  grid: string;
  /** Panels, cards, tables, inputs. */
  surface: string;
  /** A row, button or item under the pointer. */
  surfaceHover: string;
  fg: string;
  /** Secondary text. At least 4.5:1 on bg, canvas and surface. */
  muted: string;
  /** Hairlines between areas and around cards. */
  border: string;
  /** Borders of inputs, selects and buttons. */
  borderStrong: string;
  /** Tree edges and the strongest borders. At least 3:1 on surface. */
  edge: string;
  /** Links, the current item, focus, selection and filter matches. Kept apart from the branch hues. */
  accent: string;
  accentHover: string;
  /** Tinted ground for selected rows and highlighted text. Accent and fg both read on it. */
  accentSoft: string;
  /** Text and icons on an accent fill. */
  onAccent: string;
  danger: string;
  dangerBg: string;
  warn: string;
  warnBg: string;
  /** One colour per top concept, reused in order when there are more than eight. No blue: blue is the accent. */
  branches: string[];
}

export const LIGHT: Colors = {
  bg: '#eceef2',
  canvas: '#f5f6f8',
  grid: '#cdd3db',
  surface: '#ffffff',
  surfaceHover: '#f1f3f6',
  fg: '#151a21',
  muted: '#58626f',
  border: '#dde1e7',
  borderStrong: '#c4cbd4',
  edge: '#7f8a98',
  accent: '#3347c9',
  accentHover: '#2737a8',
  accentSoft: '#e9ecfb',
  onAccent: '#ffffff',
  danger: '#b3261e',
  dangerBg: '#fbe9e7',
  warn: '#8a4b00',
  warnBg: '#fdecc8',
  branches: ['#b4442b', '#6a45b5', '#96690a', '#1d7a6b', '#1f6f9a', '#a03a78', '#5d7a1c', '#8a5a3c'],
};

export const DARK: Colors = {
  bg: '#0d1015',
  canvas: '#12161c',
  grid: '#262d37',
  surface: '#191e26',
  surfaceHover: '#212731',
  fg: '#e6eaf0',
  muted: '#98a3b3',
  border: '#2a313c',
  borderStrong: '#3a4351',
  edge: '#5f6b7b',
  accent: '#8e9cff',
  accentHover: '#a9b4ff',
  accentSoft: '#252b4e',
  onAccent: '#0f1330',
  danger: '#f2948c',
  dangerBg: '#3b1d1b',
  warn: '#f5c56b',
  warnBg: '#3b2c11',
  branches: ['#e3806a', '#ae98f2', '#d9ad45', '#5cc4b2', '#5fb3dc', '#e07ab4', '#a6c25a', '#cf9a72'],
};

/**
 * Elevation, per theme: sm for controls and tables, md (`--wb-shadow`) for cards on the canvas,
 * lg for anything floating over content, such as the zoom control, the legend and popovers.
 */
export const ELEVATION = {
  sm: {
    light: '0 1px 1px rgba(16, 24, 40, .04), 0 1px 2px rgba(16, 24, 40, .05)',
    dark: '0 1px 2px rgba(0, 0, 0, .35)',
  },
  md: {
    light: '0 1px 2px rgba(16, 24, 40, .06), 0 3px 10px -2px rgba(16, 24, 40, .08)',
    dark: 'inset 0 1px 0 rgba(255, 255, 255, .03), 0 1px 2px rgba(0, 0, 0, .4), 0 4px 12px -2px rgba(0, 0, 0, .35)',
  },
  lg: {
    light: '0 2px 4px rgba(16, 24, 40, .05), 0 12px 32px -6px rgba(16, 24, 40, .18)',
    dark: 'inset 0 1px 0 rgba(255, 255, 255, .04), 0 2px 4px rgba(0, 0, 0, .4), 0 16px 40px -8px rgba(0, 0, 0, .6)',
  },
} as const;

/** The card shadow, `--wb-shadow`. Kept for code that predates the elevation scale. */
export const SHADOW = ELEVATION.md;

/**
 * Sans for the interface, including headings and field labels; mono for data: IRIs, notations,
 * counts, property names and code. `serif` is the face for names and definitions people read
 * (page titles, the details panel, definitions). The default palette has no serif face and sets
 * it to the sans; other palettes give it a display face.
 */
export const FONT = {
  sans: '"Geist", system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: '"Geist", system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: '"Geist Mono", ui-monospace, "SFMono-Regular", Menlo, monospace',
};

/** Type sizes in px. 2xs and xs are for dense canvas text and monospace metadata; 3xl for page titles. */
export const TEXT = { '2xs': 10.5, xs: 11.5, sm: 12.5, md: 13.5, lg: 15, xl: 20, '2xl': 26, '3xl': 34 } as const;

export const WEIGHT = { regular: 400, medium: 500, bold: 600 } as const;

/** Weight of h1, h2, the brand and search hits. A palette may change it (a display serif may only come in 400). */
export const HEADING_WEIGHT = 600;

/** Spacing in px, on a 4px grid with two half steps. */
export const SPACE = { '0-5': 2, '1': 4, '1-5': 6, '2': 8, '2-5': 10, '3': 12, '4': 16, '5': 20, '6': 24, '8': 32, '12': 48 } as const;

/** Corner radii in px: marks; controls and chips; canvas cards; panels and tables; floating surfaces; pills. */
export const RADIUS = { xs: 3, sm: 6, md: 8, lg: 10, xl: 14, pill: 999 } as const;

/** Height of buttons, inputs and selects; sm for controls inside rows and lists. */
export const CONTROL_HEIGHT = 30;
export const CONTROL_HEIGHT_SM = 26;

/** Durations in ms and the one easing curve: fast for hover and press, base for state changes, slow for the canvas moving. */
export const DURATION = { fast: 120, base: 200, slow: 380 } as const;
export const EASE = 'cubic-bezier(.2, .7, .2, 1)';

/** Google Fonts css2 query for the default palette; index.html loads it. */
export const GOOGLE_FONTS = 'family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600';

type Elevation = Record<'sm' | 'md' | 'lg', { light: string; dark: string }>;

/**
 * A palette: a complete set of values for the colour, font, corner and elevation tokens, in a
 * light and a dark theme. Ink is the default. The others apply under `data-palette="<id>"` on the
 * page root (and so on every <wrybill-canvas> inside it); the app's palette menu sets it.
 * Spacing, type sizes, control heights and motion are shared by all of them.
 */
export interface Palette {
  id: string;
  name: string;
  /** Two or three words for the menu. */
  mood: string;
  description: string;
  light: Colors;
  dark: Colors;
  font: { sans: string; serif: string; mono: string };
  /** Google Fonts css2 query, loaded when the palette is chosen. */
  googleFonts: string;
  radius: { xs: number; sm: number; md: number; lg: number; xl: number };
  elevation: Elevation;
  headingWeight: number;
}

/** No shadow, written so that it still works inside a list of shadows. */
const FLAT = '0 0 #0000';

export const PALETTES: Palette[] = [
  {
    id: 'ink', name: 'Ink', mood: 'Clean · cool',
    description: 'Cool greys, an ultramarine accent, Geist throughout.',
    light: LIGHT, dark: DARK, font: FONT, googleFonts: GOOGLE_FONTS, radius: RADIUS, elevation: ELEVATION, headingWeight: HEADING_WEIGHT,
  },
  {
    id: 'paper', name: 'Paper', mood: 'Clean · editorial',
    description: "Warm paper, ink and one oxblood accent. No shadows at all, only hairlines and small corners. Newsreader for names. It reads like a printed thesaurus.",
    light: {
      bg: '#efebe3', canvas: '#f6f3ec', grid: '#d6cfc0', surface: '#fcfaf6', surfaceHover: '#f3efe6', fg: '#1d1b18', muted: '#5f584d', border: '#e2dccf', borderStrong: '#cdc4b2', edge: '#958b79',
      accent: '#8a2b1f', accentHover: '#6f2117', accentSoft: '#f4e4dd', onAccent: '#ffffff', danger: '#a3201a', dangerBg: '#f8e6e3', warn: '#7f4a00', warnBg: '#f6e7c8',
      branches: ['#2f5d8a', '#7a5c1e', '#3f6b45', '#6b4a86', '#2e6b6b', '#8a6040', '#4a4f7a', '#6e6a2a'],
    },
    dark: {
      bg: '#151310', canvas: '#1a1814', grid: '#2e2a24', surface: '#211e19', surfaceHover: '#2a2620', fg: '#ece6da', muted: '#a59c8c', border: '#322d26', borderStrong: '#45403a', edge: '#776e60',
      accent: '#e8907c', accentHover: '#f2ab9a', accentSoft: '#3f2620', onAccent: '#1a0f0c', danger: '#f0968a', dangerBg: '#3a1c18', warn: '#e8c06a', warnBg: '#3a2d12',
      branches: ['#86b0de', '#d6b46a', '#8cc395', '#b799d6', '#7cc4c4', '#d6a27e', '#a0a6dc', '#c2bd6e'],
    },
    font: { sans: '"IBM Plex Sans", sans-serif', serif: '"Newsreader", Georgia, serif', mono: '"IBM Plex Mono", monospace' },
    googleFonts: 'family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;1,6..72,400',
    radius: { xs: 2, sm: 3, md: 4, lg: 6, xl: 8 },
    elevation: { sm: { light: FLAT, dark: FLAT }, md: { light: FLAT, dark: FLAT }, lg: { light: FLAT, dark: FLAT } },
    headingWeight: 600,
  },
  {
    id: 'swiss', name: 'Swiss', mood: 'Clean · graphic',
    description: "White, black and signal red, with square corners and no shadows. Archivo throughout, headings heavy. Black control borders give a strict grid.",
    light: {
      bg: '#f2f2f2', canvas: '#fafafa', grid: '#d4d4d4', surface: '#ffffff', surfaceHover: '#f2f2f2', fg: '#0a0a0a', muted: '#525252', border: '#e0e0e0', borderStrong: '#0a0a0a', edge: '#0a0a0a',
      accent: '#d90021', accentHover: '#b0001a', accentSoft: '#fde6ea', onAccent: '#ffffff', danger: '#b3001b', dangerBg: '#fde6ea', warn: '#8a4b00', warnBg: '#fdecc8',
      branches: ['#0050b3', '#e09b00', '#00875a', '#6f2dbd', '#0090c0', '#c75b00', '#4f7a1f', '#8a5a3c'],
    },
    dark: {
      bg: '#000000', canvas: '#0a0a0a', grid: '#262626', surface: '#111111', surfaceHover: '#1c1c1c', fg: '#f5f5f5', muted: '#a3a3a3', border: '#262626', borderStrong: '#f5f5f5', edge: '#f5f5f5',
      accent: '#ff3352', accentHover: '#ff667d', accentSoft: '#3d0a12', onAccent: '#000000', danger: '#ff6b80', dangerBg: '#3d0a12', warn: '#ffc35c', warnBg: '#3a2a0a',
      branches: ['#5ea0ff', '#ffc233', '#3ddc97', '#b388ff', '#4fd2ff', '#ff9a4d', '#9bd45a', '#d6a27e'],
    },
    font: { sans: '"Archivo", sans-serif', serif: '"Archivo", sans-serif', mono: '"JetBrains Mono", monospace' },
    googleFonts: 'family=Archivo:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600',
    radius: { xs: 0, sm: 0, md: 0, lg: 0, xl: 0 },
    elevation: { sm: { light: FLAT, dark: FLAT }, md: { light: FLAT, dark: FLAT }, lg: { light: FLAT, dark: FLAT } },
    headingWeight: 800,
  },
  {
    id: 'field', name: 'Field Guide', mood: 'Warm · characterful',
    description: "A naturalist’s notebook: sage ground, cream cards and a burnt-orange accent. Fraunces for names, Bricolage Grotesque for the interface, generous corners and soft warm shadows.",
    light: {
      bg: '#e4e7da', canvas: '#eef0e6', grid: '#c9cebb', surface: '#fbf9f1', surfaceHover: '#f2f1e6', fg: '#22261b', muted: '#565c4a', border: '#dde0d0', borderStrong: '#c3c8b2', edge: '#7e846f',
      accent: '#b23c17', accentHover: '#962f10', accentSoft: '#f8e2d6', onAccent: '#ffffff', danger: '#a8261c', dangerBg: '#f7e1dd', warn: '#7a4c00', warnBg: '#f5e6c4',
      branches: ['#7d4e9e', '#2f6f8f', '#8a7a12', '#2f7a4a', '#a33b5f', '#5a6e2a', '#8c5a2b', '#4b5a8c'],
    },
    dark: {
      bg: '#11140e', canvas: '#161a12', grid: '#2a3024', surface: '#1c2118', surfaceHover: '#252b20', fg: '#ece9dc', muted: '#a9ad99', border: '#2f3528', borderStrong: '#424a39', edge: '#6f7862',
      accent: '#f08a5d', accentHover: '#f6a882', accentSoft: '#3e2618', onAccent: '#1d0f08', danger: '#f0968a', dangerBg: '#3a1c18', warn: '#e8c06a', warnBg: '#3a2d12',
      branches: ['#c4a0e0', '#7fc0dc', '#d6c45a', '#7cc795', '#e48aa8', '#b0c870', '#d6a274', '#9fadde'],
    },
    font: { sans: '"Bricolage Grotesque", sans-serif', serif: '"Fraunces", Georgia, serif', mono: '"DM Mono", monospace' },
    googleFonts: 'family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600&family=DM+Mono:wght@400;500&family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;1,9..144,400',
    radius: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20 },
    elevation: {
      sm: { light: '0 1px 2px rgba(60,50,20,.08)', dark: '0 1px 2px rgba(0,0,0,.4)' },
      md: { light: '0 1px 2px rgba(60,50,20,.08), 0 6px 16px -4px rgba(60,50,20,.14)', dark: '0 1px 2px rgba(0,0,0,.4), 0 6px 16px -4px rgba(0,0,0,.5)' },
      lg: { light: '0 4px 8px rgba(60,50,20,.08), 0 20px 40px -10px rgba(60,50,20,.28)', dark: '0 4px 8px rgba(0,0,0,.4), 0 20px 40px -10px rgba(0,0,0,.7)' },
    },
    headingWeight: 600,
  },
  {
    id: 'observatory', name: 'Observatory', mood: 'Exciting · night',
    description: "Built for dark. Deep navy, an electric chartreuse accent and neon branches that glow faintly. Space Grotesk with JetBrains Mono, and floating controls lit like instruments.",
    light: {
      bg: '#e6eaf2', canvas: '#eef1f7', grid: '#c5cddb', surface: '#ffffff', surfaceHover: '#f0f3f8', fg: '#0d1324', muted: '#4f5a70', border: '#d8deea', borderStrong: '#b9c3d6', edge: '#7b879c',
      accent: '#4a6b00', accentHover: '#3a5400', accentSoft: '#ecf5d6', onAccent: '#ffffff', danger: '#c0262d', dangerBg: '#fbe7e7', warn: '#8a4b00', warnBg: '#fdecc8',
      branches: ['#d0405c', '#6a46d8', '#b07800', '#0f8a72', '#1f78c8', '#c03a9a', '#5a8a10', '#c0602a'],
    },
    dark: {
      bg: '#05070f', canvas: '#080b16', grid: '#1a2238', surface: '#0e1322', surfaceHover: '#161d31', fg: '#e8edff', muted: '#8f9bbd', border: '#1c2440', borderStrong: '#2b3558', edge: '#5d6a99',
      accent: '#c8ff3d', accentHover: '#dcff80', accentSoft: '#26331a', onAccent: '#0b1200', danger: '#ff7a85', dangerBg: '#3a1418', warn: '#ffd166', warnBg: '#33290f',
      branches: ['#ff7a90', '#b28dff', '#ffd166', '#4ee6c4', '#5cc8ff', '#ff8fd8', '#9be564', '#ffa86b'],
    },
    font: { sans: '"Space Grotesk", sans-serif', serif: '"Space Grotesk", sans-serif', mono: '"JetBrains Mono", monospace' },
    googleFonts: 'family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@400;500;600;700',
    radius: { xs: 3, sm: 6, md: 10, lg: 14, xl: 18 },
    elevation: {
      sm: { light: '0 1px 2px rgba(13,19,36,.06)', dark: '0 0 0 1px rgba(140,160,255,.06), 0 1px 2px rgba(0,0,0,.6)' },
      md: { light: '0 1px 2px rgba(13,19,36,.08), 0 6px 18px -6px rgba(13,19,36,.18)', dark: '0 0 0 1px rgba(140,160,255,.08), 0 8px 24px -8px rgba(0,0,0,.8), 0 0 20px -6px rgba(92,200,255,.18)' },
      lg: { light: '0 2px 4px rgba(13,19,36,.06), 0 18px 40px -10px rgba(13,19,36,.3)', dark: '0 0 0 1px rgba(200,255,61,.18), 0 0 28px -4px rgba(200,255,61,.22), 0 20px 48px -10px rgba(0,0,0,.9)' },
    },
    headingWeight: 600,
  },
  {
    id: 'blueprint', name: 'Blueprint', mood: 'Exciting · technical',
    description: "Drafting paper. Cyanotype blue even in light mode, with white linework, an amber accent and mono labels. Hairline outlines and no shadows: the whole canvas looks drawn.",
    light: {
      bg: '#0b3a66', canvas: '#0d4373', grid: '#2f6ea8', surface: '#104a80', surfaceHover: '#15558f', fg: '#f0f7ff', muted: '#b4d0ee', border: '#2c679f', borderStrong: '#4d86bd', edge: '#9cc2e8',
      accent: '#ffcf3f', accentHover: '#ffdc73', accentSoft: '#174f85', onAccent: '#0b2a4a', danger: '#ffaaa0', dangerBg: '#4a2030', warn: '#ffd27a', warnBg: '#3d3a2a',
      branches: ['#ff9b85', '#d2c2ff', '#ffe08a', '#7fe3c8', '#9ad8ff', '#ffa8d8', '#c7e88a', '#f2c29b'],
    },
    dark: {
      bg: '#061a30', canvas: '#07213b', grid: '#183f66', surface: '#0a2a4a', surfaceHover: '#0f3459', fg: '#e6f1ff', muted: '#9dbbdc', border: '#1b4573', borderStrong: '#2d5d91', edge: '#7ea6d3',
      accent: '#ffcf3f', accentHover: '#ffdc73', accentSoft: '#1a4470', onAccent: '#0b2a4a', danger: '#ff9b8f', dangerBg: '#401c28', warn: '#ffd27a', warnBg: '#33301f',
      branches: ['#ff9b85', '#d2c2ff', '#ffe08a', '#7fe3c8', '#9ad8ff', '#ffa8d8', '#c7e88a', '#f2c29b'],
    },
    font: { sans: '"IBM Plex Sans", sans-serif', serif: '"Space Grotesk", sans-serif', mono: '"JetBrains Mono", monospace' },
    googleFonts: 'family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700',
    radius: { xs: 1, sm: 2, md: 2, lg: 3, xl: 4 },
    elevation: { sm: { light: FLAT, dark: FLAT }, md: { light: FLAT, dark: FLAT }, lg: { light: FLAT, dark: FLAT } },
    headingWeight: 600,
  },
  {
    id: 'riso', name: 'Riso Pop', mood: 'Loud · playful',
    description: "Risograph print meets neo-brutalism: cream stock, black outlines, hard offset shadows and a hot-pink accent. Bricolage Grotesque at full weight. In the dark theme the shadows go pink.",
    light: {
      bg: '#f6f0e2', canvas: '#fbf6ea', grid: '#d9cfb8', surface: '#fffdf6', surfaceHover: '#fbf3df', fg: '#111111', muted: '#4d4740', border: '#111111', borderStrong: '#111111', edge: '#111111',
      accent: '#d0115f', accentHover: '#a80d4c', accentSoft: '#ffd6e7', onAccent: '#ffffff', danger: '#c2131f', dangerBg: '#ffe0dc', warn: '#7a4300', warnBg: '#ffe7a8',
      branches: ['#e2531c', '#3d5afe', '#c48a00', '#00a676', '#8338ec', '#0890b8', '#d61f4d', '#4f8a2b'],
    },
    dark: {
      bg: '#121212', canvas: '#171717', grid: '#2e2e2e', surface: '#1d1d1d', surfaceHover: '#262626', fg: '#f6f0e2', muted: '#b3ab9c', border: '#f6f0e2', borderStrong: '#f6f0e2', edge: '#f6f0e2',
      accent: '#ff5c9d', accentHover: '#ff85b6', accentSoft: '#47182d', onAccent: '#111111', danger: '#ff7a6e', dangerBg: '#401614', warn: '#ffcf5c', warnBg: '#3a2c0a',
      branches: ['#ff7a45', '#8095ff', '#ffc533', '#2fd69c', '#a874ff', '#3cc7f0', '#ff5c7f', '#8acb52'],
    },
    font: { sans: '"Bricolage Grotesque", sans-serif', serif: '"Bricolage Grotesque", sans-serif', mono: '"JetBrains Mono", monospace' },
    googleFonts: 'family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,800&family=JetBrains+Mono:wght@400;500;600',
    radius: { xs: 3, sm: 6, md: 8, lg: 10, xl: 14 },
    elevation: {
      sm: { light: '2px 2px 0 #111111', dark: '2px 2px 0 #ff5c9d' },
      md: { light: '3px 3px 0 #111111', dark: '3px 3px 0 #ff5c9d' },
      lg: { light: '5px 5px 0 #111111', dark: '5px 5px 0 #ff5c9d' },
    },
    headingWeight: 800,
  },
  {
    id: 'tropical', name: 'Tropical', mood: 'Lush · botanical',
    description: "A glasshouse: pale leaf ground, deep jungle-green ink, an emerald accent and fruit-coloured branches. Instrument Serif names, DM Sans, rounded leafy corners and soft green shade.",
    light: {
      bg: '#e7efe3', canvas: '#f1f6ed', grid: '#c7d6c2', surface: '#fcfdf9', surfaceHover: '#f0f5ec', fg: '#0f2a1d', muted: '#45604f', border: '#d5e2d0', borderStrong: '#b6cbb1', edge: '#6f8c78',
      accent: '#0a7a55', accentHover: '#076143', accentSoft: '#dcf1e6', onAccent: '#ffffff', danger: '#b4232f', dangerBg: '#fbe5e5', warn: '#7a4800', warnBg: '#fbe9c0',
      branches: ['#e0522f', '#7b3fa0', '#b98100', '#0f86a0', '#d6336c', '#4f8a10', '#a0522d', '#3d5ab8'],
    },
    dark: {
      bg: '#07140f', canvas: '#0a1a13', grid: '#1d3529', surface: '#0f2219', surfaceHover: '#163021', fg: '#e4f2e8', muted: '#93b3a1', border: '#1d3a2b', borderStrong: '#2b5040', edge: '#4f7a64',
      accent: '#4fe0a5', accentHover: '#7aeebf', accentSoft: '#123d2c', onAccent: '#032016', danger: '#ff8f8f', dangerBg: '#3d1717', warn: '#ffcf5c', warnBg: '#3a2c0a',
      branches: ['#ff8a5c', '#c79bf0', '#ffcf4a', '#4fd2e8', '#ff7aa8', '#a6e05a', '#e0a27a', '#8fa8ff'],
    },
    font: { sans: '"DM Sans", sans-serif', serif: '"Instrument Serif", Georgia, serif', mono: '"DM Mono", monospace' },
    googleFonts: 'family=DM+Mono:wght@400;500&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=Instrument+Serif:ital@0;1',
    radius: { xs: 4, sm: 10, md: 14, lg: 18, xl: 24 },
    elevation: {
      sm: { light: '0 1px 2px rgba(12,60,36,.06)', dark: '0 1px 2px rgba(0,0,0,.45)' },
      md: { light: '0 1px 2px rgba(12,60,36,.07), 0 6px 18px -6px rgba(12,60,36,.18)', dark: 'inset 0 1px 0 rgba(120,255,190,.04), 0 1px 2px rgba(0,0,0,.5), 0 8px 22px -8px rgba(0,0,0,.6)' },
      lg: { light: '0 4px 10px rgba(12,60,36,.07), 0 22px 44px -12px rgba(12,60,36,.32)', dark: '0 0 0 1px rgba(79,224,165,.12), 0 20px 48px -12px rgba(0,0,0,.8)' },
    },
    headingWeight: 400,
  },
];

export const DEFAULT_PALETTE = 'ink';

const kebab = (s: string) => s.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

function colorDecls(c: Colors, scheme: 'light' | 'dark', elevation: Elevation = ELEVATION): string[] {
  const { branches, ...rest } = c;
  return [
    ...Object.entries(rest).map(([k, v]) => `--wb-${kebab(k)}: ${v};`),
    ...branches.map((v, i) => `--wb-b${i}: ${v};`),
    `--wb-shadow-sm: ${elevation.sm[scheme]};`,
    `--wb-shadow: ${elevation.md[scheme]};`,
    `--wb-shadow-lg: ${elevation.lg[scheme]};`,
    `color-scheme: ${scheme};`,
  ];
}

/** The tokens a palette sets besides colour: families, corners and the heading weight. */
const shapeDecls = (p: Pick<Palette, 'font' | 'radius' | 'headingWeight'>): string[] => [
  `--wb-sans: ${p.font.sans};`,
  `--wb-serif: ${p.font.serif};`,
  `--wb-mono: ${p.font.mono};`,
  ...Object.entries(p.radius).map(([k, v]) => `--wb-radius-${k}: ${v}px;`),
  `--wb-weight-heading: ${p.headingWeight};`,
];

const sizeDecls = (): string[] => [
  ...shapeDecls({ font: FONT, radius: RADIUS, headingWeight: HEADING_WEIGHT }),
  `--wb-radius-pill: ${RADIUS.pill}px;`,
  ...Object.entries(TEXT).map(([k, v]) => `--wb-text-${k}: ${v}px;`),
  ...Object.entries(WEIGHT).map(([k, v]) => `--wb-weight-${k}: ${v};`),
  ...Object.entries(SPACE).map(([k, v]) => `--wb-space-${k}: ${v}px;`),
  `--wb-control-h: ${CONTROL_HEIGHT}px;`,
  `--wb-control-h-sm: ${CONTROL_HEIGHT_SM}px;`,
  ...Object.entries(DURATION).map(([k, v]) => `--wb-dur-${k}: ${v}ms;`),
  `--wb-ease: ${EASE};`,
];

const block = (selector: string, decls: string[], indent = '  ') =>
  `${indent}${selector} {\n${decls.map(d => `${indent}  ${d}`).join('\n')}\n${indent}}`;

/**
 * A palette's blocks. Rules in the page that select the <wrybill-canvas> element win over the
 * :host rules inside its shadow root, so each selector also names the canvases under the palette.
 */
function paletteCss(p: Palette): string {
  const at = `[data-palette="${p.id}"]`;
  const light = [...shapeDecls(p), ...colorDecls(p.light, 'light', p.elevation)];
  const dark = colorDecls(p.dark, 'dark', p.elevation);
  return [
    block(`${at}, ${at} [data-theme="light"], ${at} wrybill-canvas`, light),
    `  @media (prefers-color-scheme: dark) {`,
    block(`${at}:not([data-theme="light"]), ${at}:not([data-theme="light"]) wrybill-canvas:not([theme="light"])`, dark, '    '),
    `  }`,
    block(`${at}[data-theme="dark"], ${at} [data-theme="dark"], ${at} wrybill-canvas[theme="dark"]`, dark),
    block(`${at} [data-theme="light"] wrybill-canvas, ${at} wrybill-canvas[theme="light"]`, colorDecls(p.light, 'light', p.elevation)),
  ].join('\n');
}

/**
 * The contents of tokens.css. Light values apply by default. Dark values apply when the
 * operating system prefers dark, unless `data-theme="light"` is set on the page root (or
 * `theme="light"` on a <wrybill-canvas>), and always inside `data-theme="dark"` or on a
 * <wrybill-canvas theme="dark">. Any element can carry `data-theme` to fix its own subtree.
 * Then each palette other than Ink, under `data-palette`.
 */
export function tokensCss(): string {
  const dark = colorDecls(DARK, 'dark');
  return `/* Generated from packages/style/src/tokens.ts by \`pnpm tokens\`. Do not edit. */
@layer wb.tokens, wb.base, wb.primitives;

@layer wb.tokens {
${block(':root, :host, [data-theme="light"]', [...sizeDecls(), ...colorDecls(LIGHT, 'light')])}
  @media (prefers-color-scheme: dark) {
${block(':root:not([data-theme="light"]), :host(:not([theme="light"]))', dark, '    ')}
  }
${block('[data-theme="dark"], :host([theme="dark"])', dark)}

${PALETTES.filter(p => p.id !== DEFAULT_PALETTE).map(paletteCss).join('\n\n')}
}
`;
}
