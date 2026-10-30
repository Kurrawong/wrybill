import { formatQuery, highlightQuery } from '../packages/app/src/sparql-view.ts';
import { describe, expect, it } from 'vitest';

const HITS = `PREFIX luc: <https://example.org/idx#>
SELECT ?entity ?label WHERE {
  (?hit ?entity ?score) luc:query ("instance" "default" "granite" "{\\"field\\":\\"https://example.org/f\\",\\"op\\":\\"in\\",\\"values\\":[\\"a\\"]}" "" 5 10) .
  OPTIONAL { ?entity a ?type }
}`;

describe('SPARQL for reading', () => {
  it('highlights IRIs, variables, prefixed names, keywords, strings and numbers from the grammar', () => {
    const out = String(highlightQuery('SELECT ?x WHERE { ?x a <http://e/T> ; skos:prefLabel "x"@en . FILTER(?n < 3) }'));
    expect(out).toContain('<span class="sq-keyword">SELECT</span>');
    expect(out).toContain('<span class="sq-var">?x</span>');
    expect(out).toContain('<span class="sq-iri">&lt;http://e/T&gt;</span>');
    expect(out).toContain('<span class="sq-pname">skos:prefLabel</span>');
    expect(out).toContain('<span class="sq-string">&quot;x&quot;</span><span class="sq-lang">@en</span>');
    expect(out).toContain('<span class="sq-number">3</span>');
  });

  it('puts each argument of a property function on its own line and pretty-prints JSON strings', () => {
    const out = formatQuery(HITS);
    expect(out).toContain(`luc:query (\n    "instance"\n    "default"\n    "granite"\n    '''{\n      "field": "https://example.org/f",`);
    expect(out).toContain(`    5\n    10\n  ) .`);
    // The subject list and other lines are unchanged.
    expect(out).toContain('(?hit ?entity ?score) luc:query');
    expect(out).toContain('  OPTIONAL { ?entity a ?type }');
  });

  it('leaves a collection that is not a property function argument list on one line', () => {
    expect(formatQuery('SELECT * WHERE { ?s <urn:p> (1 2) . (?a ?b) <urn:q> ?o }')).toBe('SELECT * WHERE { ?s <urn:p> (1 2) . (?a ?b) <urn:q> ?o }');
  });

  it('lays out the queries the Lucene page sends', () => {
    const out = formatQuery('PREFIX luc: <urn:jena:lucene:index#>\nSELECT ?e WHERE {\n  VALUES ?facets { "[\\"urn:f\\"]" }\n  (?f ?v) luc:facet (?index ?fields ?text ?facets 0) .\n}');
    expect(out).toContain(`VALUES ?facets { '''[\n    "urn:f"\n  ]''' }`);
    expect(out).toContain('luc:facet (\n    ?index\n    ?fields\n    ?text\n    ?facets\n    0\n  ) .');
  });

  it('writes a string with double quotes in single quotes, and keeps one it cannot', () => {
    expect(formatQuery('SELECT * WHERE { ?s ?p "say \\"hi\\"" }')).toContain(`'say "hi"'`);
    expect(formatQuery(`SELECT * WHERE { ?s ?p "it's \\"x\\"" }`)).toContain(`"it's \\"x\\""`);
  });

  it('escapes markup', () => {
    expect(String(highlightQuery('SELECT * WHERE { ?s ?p "<b>" }'))).toContain('&lt;b&gt;');
  });

  it('writes full IRIs as prefixed names and declares the prefixes used, leaving IRIs in strings', () => {
    const P = { xsd: 'http://www.w3.org/2001/XMLSchema#', ex: 'http://example.org/mining/', commodity: 'http://example.org/mining/commodity/', field: 'urn:jena:lucene:field#', luc: 'urn:other#' };
    const out = formatQuery(`PREFIX luc: <urn:jena:lucene:index#>
SELECT ?e WHERE {
  VALUES ?limit { "5"^^<http://www.w3.org/2001/XMLSchema#integer> }
  VALUES ?entity { <http://example.org/mining/site-1> <http://example.org/mining/commodity/Copper> <http://other.org/x> <http://example.org/mining/a/b> }
  VALUES ?facets { "[\\"urn:jena:lucene:field#operator\\"]" }
  ?e <http://example.org/mining/year> ?v .
}`, P);
    expect(out.startsWith('PREFIX luc: <urn:jena:lucene:index#>\nPREFIX commodity: <http://example.org/mining/commodity/>\nPREFIX ex: <http://example.org/mining/>\nPREFIX xsd:')).toBe(true);
    expect(out).toContain('"5"^^xsd:integer');
    // The longest namespace wins; an IRI no prefix fits stays in full, as does one whose local part would need escapes.
    expect(out).toContain('VALUES ?entity { ex:site-1 commodity:Copper <http://other.org/x> <http://example.org/mining/a/b> }');
    expect(out).toContain('"urn:jena:lucene:field#operator"');
    expect(out).toContain('?e ex:year ?v');
    // A prefix the query already declares for another namespace is not redeclared.
    expect(out.match(/PREFIX luc:/g)).toHaveLength(1);
    expect(out).not.toContain('PREFIX field:');
  });
});
