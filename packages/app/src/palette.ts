/**
 * The palette and theme menus in the top bar. A palette is a set of token values from
 * @wrybill/style (PALETTES); it applies as `data-palette` on the page root, and its fonts load
 * from Google Fonts when it is chosen. The theme menu fixes light or dark with `data-theme`, or
 * follows the system. Both are remembered in this browser.
 */
import { DEFAULT_PALETTE, GOOGLE_FONTS, PALETTES, type Colors, type Palette } from '@wrybill/style';
import { markSvg } from './mark.ts';

const PALETTE_KEY = 'wrybill:palette';
const THEME_KEY = 'wrybill:theme';
type Theme = 'auto' | 'light' | 'dark';
const root = document.documentElement;

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

function loadFonts(query: string) {
  if (query === GOOGLE_FONTS) return; // index.html loads the default palette's fonts
  let link = document.getElementById('wb-palette-fonts') as HTMLLinkElement | null;
  if (!link) {
    link = Object.assign(document.createElement('link'), { id: 'wb-palette-fonts', rel: 'stylesheet' });
    document.head.append(link);
  }
  link.href = `https://fonts.googleapis.com/css2?${query}&display=swap`;
}

export const currentPalette = (): Palette =>
  PALETTES.find(p => p.id === (root.dataset.palette ?? DEFAULT_PALETTE)) ?? PALETTES[0];

/** Light or dark as shown now, after the theme menu and the system setting. */
export const effectiveTheme = (): 'light' | 'dark' =>
  root.dataset.theme === 'light' || root.dataset.theme === 'dark' ? root.dataset.theme
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

/** The colours on screen now, for drawing outside CSS (the SVG export). */
export const currentColors = (): Colors => currentPalette()[effectiveTheme()];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/**
 * The favicon in the current palette. It sits in the browser's tab strip, not on the page, so it
 * follows the system theme rather than the theme menu; where the palette's ink would be faint
 * against the tab strip (Blueprint's light theme has white ink), its ground colour inks it instead.
 */
function updateFavicon() {
  const link = document.getElementById('favicon') as HTMLLinkElement | null;
  if (!link) return;
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const c = currentPalette()[dark ? 'dark' : 'light'];
  const strip = dark ? '#202124' : '#ffffff';
  const ink = contrast(c.fg, strip) >= 3 ? c.fg : c.bg;
  link.href = `data:image/svg+xml,${encodeURIComponent(markSvg(ink, c.accent))}`;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateFavicon);
addEventListener('palettechange', updateFavicon);

export function setPalette(id: string) {
  const p = PALETTES.find(p => p.id === id) ?? PALETTES[0];
  if (p.id === DEFAULT_PALETTE) delete root.dataset.palette; else root.dataset.palette = p.id;
  loadFonts(p.googleFonts);
  write(PALETTE_KEY, p.id);
  dispatchEvent(new CustomEvent('palettechange'));
}

export function setTheme(t: Theme) {
  if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t;
  write(THEME_KEY, t);
  dispatchEvent(new CustomEvent('palettechange'));
}

const paletteSel = document.getElementById('palette') as HTMLSelectElement | null;
const themeBtn = document.getElementById('theme-btn') as HTMLButtonElement | null;

setPalette(read(PALETTE_KEY) ?? DEFAULT_PALETTE);
const storedTheme = read(THEME_KEY);
setTheme(storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : 'auto');

if (paletteSel) {
  paletteSel.innerHTML = PALETTES.map(p =>
    `<option value="${p.id}" title="${p.description.replace(/"/g, '&quot;')}">${p.name}</option>`).join('');
  paletteSel.value = currentPalette().id;
  paletteSel.addEventListener('change', () => setPalette(paletteSel.value));
}
/** The theme button cycles auto, light, dark; its icon and title say which is on. */
function drawThemeButton() {
  if (!themeBtn) return;
  const t: Theme = (root.dataset.theme as Theme | undefined) ?? 'auto';
  const next: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };
  themeBtn.querySelector('use')?.setAttribute('href', `#i-${t === 'auto' ? 'auto' : t === 'light' ? 'sun' : 'moon'}`);
  themeBtn.title = `Theme: ${t === 'auto' ? 'follows the system' : t}. Click for ${next[t] === 'auto' ? 'system' : next[t]}.`;
}
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const t: Theme = (root.dataset.theme as Theme | undefined) ?? 'auto';
    setTheme(t === 'auto' ? 'light' : t === 'light' ? 'dark' : 'auto');
    drawThemeButton();
  });
  drawThemeButton();
}
