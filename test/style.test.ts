import { readFileSync } from 'node:fs';
import { DARK, LIGHT, tokensCss } from '@wrybill/style';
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
});
