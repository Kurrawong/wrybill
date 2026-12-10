import { describe, expect, it } from 'vitest';
import { textPattern } from '../packages/core/src/index.ts';

const matches = (text: string, value: string) => new RegExp(textPattern(text), 'iu').test(value);

describe('textPattern', () => {
  it('matches whole words only', () => {
    expect(matches('red', 'Red Knot')).toBe(true);
    expect(matches('red', 'orange-red, left')).toBe(true);
    expect(matches('red', 'a hundred birds')).toBe(false);
  });
  it('reads * and ? as wildcards', () => {
    expect(matches('kn*', 'Red Knot')).toBe(true);
    expect(matches('*ed', 'a hundred birds')).toBe(true);
    expect(matches('*red*', 'predators')).toBe(true);
    expect(matches('kn?t', 'Great Knot')).toBe(true);
    expect(matches('kn?t', 'Great Knout')).toBe(false);
  });
  it('matches several words as a phrase', () => {
    expect(matches('red knot', 'The Red Knot flies')).toBe(true);
    expect(matches('red knot', 'Knot, red')).toBe(false);
  });
  it('matches other characters as themselves', () => {
    expect(textPattern('a.b')).toBe('\\ba\\.b\\b');
    expect(matches('4KL', 'engraved 4KL')).toBe(true);
  });
});
