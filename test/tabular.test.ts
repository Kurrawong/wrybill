import { describe, expect, it } from 'vitest';
import { parseCsvResults, parseTsvResults } from '@wrybill/core';

describe('SPARQL CSV results', () => {
  it('reads quoted fields, commas and line breaks inside quotes', () => {
    const rows = parseCsvResults('a,b\r\nx,"y, ""z"""\r\n"line\nbreak",\r\n');
    expect(rows).toEqual([{ a: 'x', b: 'y, "z"' }, { a: 'line\nbreak', b: '' }]);
  });
});

describe('SPARQL TSV results', () => {
  it('reads terms into the rows SPARQL JSON gives', () => {
    const text = '?s\t?label\t?n\t?d\n<http://ex/a>\t"caf\\u00e9"@fr\t42\t"1.5"^^<http://www.w3.org/2001/XMLSchema#decimal>\n_:b1\t\t"x\\ty"\t\n';
    expect(parseTsvResults(text)).toEqual([
      { s: { type: 'uri', value: 'http://ex/a' }, label: { type: 'literal', value: 'café', 'xml:lang': 'fr' },
        n: { type: 'literal', value: '42', datatype: 'http://www.w3.org/2001/XMLSchema#integer' },
        d: { type: 'literal', value: '1.5', datatype: 'http://www.w3.org/2001/XMLSchema#decimal' } },
      { s: { type: 'bnode', value: 'b1' }, n: { type: 'literal', value: 'x\ty' } },
    ]);
  });
});
