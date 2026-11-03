import { readFileSync } from 'node:fs';
import { DARK, LIGHT, PALETTES, tokensCss, type Colors } from '@wrybill/style';
import { describe, expect, it } from 'vitest';

const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('design tokens', () => {
  it('tokens.css matches tokens.ts (run `pnpm tokens` after changing tokens.ts)', () => {
    expect(file('packages/style/tokens.css')).toBe(tokensCss());
  });

  it('defines every colour for both themes', () => {
    expect(Object.keys(DARK).sort()).toEqual(Object.keys(LIGHT).sort());
    expect(DARK.branches).toHaveLength(LIGHT.branches.length);
  });

  // Colours must come from tokens, or dark mode and theming miss them.
  for (const p of ['packages/app/src/app.css', 'packages/canvas/src/wrybill-canvas.css', 'packages/style/base.css', 'packages/style/primitives.css']) {
    it(`${p} has no hard-coded colours`, () => {
      const css = file(p).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []).toEqual([]);
    });
  }

  // WCAG 2 contrast ratio of two #rrggbb colours.
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

  for (const p of PALETTES) {
    describe(`palette ${p.id}`, () => {
      it('defines every colour in both themes', () => {
        for (const c of [p.light, p.dark]) {
          expect(Object.keys(c).sort()).toEqual(Object.keys(LIGHT).sort());
          expect(c.branches).toHaveLength(LIGHT.branches.length);
        }
      });
      for (const theme of ['light', 'dark'] as const) {
        it(`${theme}: text holds 4.5:1 and marks 3:1`, () => {
          const c: Colors = p[theme];
          const fails: string[] = [];
          const need = (fg: keyof Colors, bg: keyof Colors, min: number) => {
            const r = ratio(c[fg] as string, c[bg] as string);
            if (r < min) fails.push(`${fg} on ${bg}: ${r.toFixed(2)}`);
          };
          for (const bg of ['bg', 'canvas', 'surface', 'surfaceHover', 'accentSoft'] as const) { need('fg', bg, 4.5); need('muted', bg, 4.5); }
          need('accent', 'surface', 4.5); need('accent', 'bg', 4.5); need('onAccent', 'accent', 4.5);
          need('danger', 'surface', 4.5); need('warn', 'warnBg', 4.5); need('edge', 'surface', 3);
          // Tree edges are drawn on the canvas ground, among the grid dots (WCAG 1.4.11).
          need('edge', 'canvas', 3);
          expect(fails).toEqual([]);
        });
      }
    });
  }
});
