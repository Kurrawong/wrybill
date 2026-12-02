import { describe, expect, it } from 'vitest';
import { highlightTurtleLines, occurrenceLines } from '../packages/app/src/turtle-view.ts';

/** config.ttl in the index builder: highlighted line by line, and the lines of a field's property shapes found. */

const shape = `<#siteShape> a sh:NodeShape ;
    sh:targetClass bird:Site ;
    sh:property [
        idx:field field:label ;
        sh:path rdfs:label
    ] ;
    sh:property [ idx:field field:location ; sh:path ( geo:hasGeometry geo:asWKT ) ] ;
    sh:property [
        idx:field field:labelPrefix ;
        sh:path rdfs:label
    ] .`;

describe('config.ttl lines', () => {
  it('highlights one string per line, with prefixed names marked', () => {
    const lines = highlightTurtleLines(shape);
    expect(lines).toHaveLength(shape.split('\n').length);
    expect(lines[1]).toContain('<span class="sq-pname">sh:targetClass</span>');
  });

  it('splits a token that spans lines into a span on each line', () => {
    const lines = highlightTurtleLines('ex:a rdfs:comment """one\ntwo""" .');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/<span class="sq-string">&quot;&quot;&quot;one<\/span>$/);
    expect(lines[1]).toMatch(/^<span class="sq-string">two&quot;&quot;&quot;<\/span>/);
  });

  it('finds the blank node of each property shape for a field, and only that field', () => {
    expect([...occurrenceLines(shape, ['field:label'])]).toEqual([2, 3, 4, 5]);
    expect([...occurrenceLines(shape, ['field:location'])]).toEqual([6]);
    expect([...occurrenceLines(shape, ['field:other'])]).toEqual([]);
  });
});
