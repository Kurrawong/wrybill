import { describe, expect, it } from 'vitest';
import { abbreviate, addMappings, conflicts, defaultMappings, effectivePrefixes, expand, normaliseNamespace } from '../packages/core/src/prefixes.ts';

/** The prefix registry's rules, as sqlib's Prefix Manager applies them. */
describe('prefix registry', () => {
  it('adds a mapping once, by prefix and namespace together, and normalises the namespace', () => {
    let r = addMappings([], [{ prefix: 'ex', namespace: 'http://example.org', enabled: true, source: 'data' }]);
    r = addMappings(r, [{ prefix: 'ex', namespace: 'http://example.org/', enabled: true, source: 'user' }]);
    expect(r).toHaveLength(1);
    expect(r[0].namespace).toBe('http://example.org/');
    expect(normaliseNamespace('urn:x:')).toBe('urn:x:');
  });

  it('refuses an invalid prefix or namespace', () => {
    expect(addMappings([], [{ prefix: '1x', namespace: 'http://a/', enabled: true, source: 'user' }, { prefix: 'a', namespace: 'not an iri', enabled: true, source: 'user' }])).toEqual([]);
  });

  it('gives a prefix to its longest namespace, and a namespace to its built-in prefix', () => {
    const r = addMappings(defaultMappings(), [
      { prefix: 'ex', namespace: 'http://example.org/', enabled: true, source: 'data' },
      { prefix: 'ex', namespace: 'http://example.org/vocab/', enabled: true, source: 'data' },
      { prefix: 'sk', namespace: 'http://www.w3.org/2004/02/skos/core#', enabled: true, source: 'data' },
    ]);
    const p = effectivePrefixes(r);
    expect(p.ex).toBe('http://example.org/vocab/');
    expect(p.sk).toBeUndefined();
    expect(p.skos).toBe('http://www.w3.org/2004/02/skos/core#');
    expect(conflicts(r).map(m => m.prefix).sort()).toEqual(['ex', 'ex', 'sk', 'skos']);
  });

  it('leaves out disabled mappings', () => {
    const r = defaultMappings().map(m => (m.prefix === 'rdfs' ? { ...m, enabled: false } : m));
    expect(effectivePrefixes(r).rdfs).toBeUndefined();
  });

  it('abbreviates with the longest namespace and expands back', () => {
    const p = { ex: 'http://example.org/', exv: 'http://example.org/vocab/' };
    expect(abbreviate('http://example.org/vocab/term', p)).toBe('exv:term');
    expect(abbreviate('http://example.org/a/b', p)).toBeUndefined();
    expect(abbreviate('http://other.org/x', p)).toBeUndefined();
    expect(expand('exv:term', p)).toBe('http://example.org/vocab/term');
    expect(expand('nope:term', p)).toBeUndefined();
  });
});
