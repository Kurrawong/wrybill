import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseQuads } from '../packages/core/src/n3.ts';
import { compactIri, expandIri, pathText, readDefinition } from '../packages/app/src/index-definition.ts';

/** Reading a text:shapes index definition, as index-config's export-definition writes it. */

const books = parseQuads(readFileSync(new URL('./fixtures/index-definition-books.ttl', import.meta.url), 'utf8'));
const EX = 'http://example.org/';

describe('index definition', () => {
  const d = readDefinition(books, 'urn:example:index:books');

  it('reads the index settings', () => {
    expect(d).toMatchObject({ exists: true, directory: 'mem', indexId: 'books', storeValues: true });
  });

  it('reads each shape with its target class and occurrences, a sequence path as steps', () => {
    expect(d.shapes).toHaveLength(1);
    expect(d.shapes[0].targetClasses).toEqual([`${EX}Book`]);
    const byField = Object.fromEntries(d.shapes[0].occurrences.map(o => [o.field, o]));
    expect(byField['urn:jena:lucene:field#authorName'].path).toEqual([{ iri: `${EX}author`, inverse: false }, { iri: `${EX}name`, inverse: false }]);
    expect(pathText(byField['urn:jena:lucene:field#title'])).toBe('rdfs:label');
    expect(pathText(byField['urn:jena:lucene:field#authorName'], iri => iri.replace(EX, 'ex:'))).toBe('ex:author / ex:name');
  });

  it('reads each field with its type and the flags it sets', () => {
    expect(d.fields.map(f => [f.name, f.type])).toEqual([['authorName', 'KeywordField'], ['title', 'TextField']]);
    const author = d.fields[0];
    expect(author.flags).toMatchObject({ facetable: true, multiValued: true, stored: true, sortable: undefined });
  });

  it('reads an inverse step and the entity itself', () => {
    const q = parseQuads(`@prefix text: <http://jena.apache.org/text#> . @prefix sh: <http://www.w3.org/ns/shacl#> . @prefix idx: <urn:jena:lucene:index#> .
      <urn:i> text:shapes ( <urn:s> ) . <urn:s> sh:property [ idx:field <urn:f> ; sh:path [ sh:inversePath <urn:p> ] ] , [ idx:field <urn:g> ; idx:self true ] .`);
    const s = readDefinition(q, 'urn:i').shapes[0];
    expect(s.occurrences[0].path).toEqual([{ iri: 'urn:p', inverse: true }]);
    expect(pathText(s.occurrences[1])).toBe('the entity itself');
  });

  it('reports an index that is not there', () => {
    expect(readDefinition(books, 'urn:example:index:other')).toMatchObject({ exists: false, shapes: [] });
  });

  it('writes and reads prefixed names', () => {
    expect(compactIri('http://www.w3.org/2000/01/rdf-schema#label')).toBe('rdfs:label');
    expect(expandIri('rdfs:label')).toBe('http://www.w3.org/2000/01/rdf-schema#label');
    expect(expandIri('http://example.org/x')).toBe('http://example.org/x');
    expect(expandIri('urn:example:x')).toBe('urn:example:x');
  });
});

describe('values generated from an index name', () => {
  it('makes urn:index:<slug> and on-disk directories', async () => {
    const { generatedDirectories, generatedIndexIri, indexSlug } = await import('../packages/app/src/index-definition.ts');
    expect(indexSlug(' Mining Sites 2026! ')).toBe('mining-sites-2026');
    expect(generatedIndexIri('Books')).toBe('urn:index:books');
    expect(generatedIndexIri('  ')).toBe('');
    expect(generatedDirectories('Books')).toEqual({ lucene: '/fuseki/run/databases/books/lucene', tdb: '/fuseki/run/databases/books/tdb2' });
  });
});
