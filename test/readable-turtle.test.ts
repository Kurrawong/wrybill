import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toReadableTurtle } from '../packages/core/src/turtle.ts';
import { parseQuads } from '../packages/core/src/n3.ts';

/** Turtle written for people: prefixes, [ ] and ( ), plain booleans. */

const PREFIXES = {
  text: 'http://jena.apache.org/text#', idx: 'urn:jena:lucene:index#', field: 'urn:jena:lucene:field#',
  sh: 'http://www.w3.org/ns/shacl#', rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  xsd: 'http://www.w3.org/2001/XMLSchema#', ex: 'http://example.org/',
};

// What index-config's export-definition returned for the books example, written by sqlib with full IRIs.
const exported = readFileSync(new URL('./fixtures/index-definition-books.ttl', import.meta.url), 'utf8');

describe('readable Turtle', () => {
  const out = toReadableTurtle(parseQuads(exported), PREFIXES);

  it('keeps every triple', () => {
    expect(parseQuads(out).length).toBe(parseQuads(exported).length);
  });

  it('writes the index first, with prefixed names, lists and plain booleans', () => {
    expect(out.startsWith('@prefix ex: <http://example.org/> .')).toBe(true);
    const body = out.slice(out.indexOf('\n\n') + 2);
    expect(body.startsWith('<urn:example:index:books>')).toBe(true);
    expect(out).toContain('text:storeValues true');
    expect(out).toContain('text:shapes ( <urn:example:shape:Book> )');
    expect(out).toContain('sh:path ( ex:author ex:name )');
    expect(out).toContain('idx:fieldType idx:KeywordField');
    expect(out).not.toContain('^^');
    expect(out).not.toContain('_:');
  });

  it('writes a blank node used twice by name, and a typed literal it cannot shorten with its datatype', () => {
    const q = parseQuads('@prefix ex: <http://example.org/> . ex:a ex:p _:x . ex:b ex:p _:x . _:x ex:q "2.5e3"^^<http://www.w3.org/2001/XMLSchema#double> , 7 .');
    const t = toReadableTurtle(q, PREFIXES);
    expect(t).toContain('ex:p _:b0');
    expect(t).toContain('"2.5e3"^^xsd:double, 7');
    expect(parseQuads(t).length).toBe(4);
  });
});
