import { DataFactory, Parser } from 'n3';
import { VIEW_IRI, buildViewQuery, readViewSettings, splitViewResult, substitute, table, type ViewSettings } from '@wrybill/core';
import { escapeHtml, html, unsafe, url } from '@wrybill/render';
import { describe, expect, it } from 'vitest';

const { namedNode, quad, literal } = DataFactory;
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const PROV = 'http://purl.org/dc/terms/provenance';

const view: ViewSettings = {
  version: 1,
  name: 'Provenance check',
  roles: { [SKOS + 'prefLabel']: 'label', [PROV]: 'card', [SKOS + 'scopeNote']: 'details', 'https://schema.org/citation': 'ignore' },
  required: [PROV, SKOS + 'scopeNote'],
};

describe('buildViewQuery', () => {
  const q = buildViewQuery(view);

  it('fetches structure and chosen properties, not ignored ones', () => {
    const values = q.match(/VALUES \?p \{([^}]*)\}/)![1];
    expect(values).toContain(`<${SKOS}inScheme>`);
    expect(values).toContain(`<${PROV}>`);
    expect(values).not.toContain('citation');
  });

  it('checks each required property in its own OPTIONAL, where ?c is bound', () => {
    expect(q.match(/OPTIONAL \{ BIND\(<[^>]+> AS \?missing\d\) FILTER NOT EXISTS \{ \?c <[^>]+> \?present\d \} \}/g)).toHaveLength(2);
    expect(q).not.toMatch(/UNION \{\s*FILTER NOT EXISTS/);
  });

  it('is valid sqlib-style text that parses once parameters are given', () => {
    const text = substitute(q, { tables: [table('scheme', ['https://ex.org/s'])], limits: { 1: 10 }, offsets: { 2: 0 } });
    expect(text).not.toMatch(/UNDEF|000\d/);
    expect(text).toMatch(/^CONSTRUCT \{/m);
  });

  it('carries its settings for the builder to read back', () => {
    expect(readViewSettings(q)).toEqual(view);
    expect(readViewSettings('SELECT * {}')).toBeUndefined();
  });

  it('refuses a property IRI that would break the query', () => {
    expect(() => buildViewQuery({ ...view, roles: { 'https://ex.org/a> } DROP ALL #': 'card' } })).toThrow();
  });
});

describe('splitViewResult', () => {
  it('separates settings and missing flags from the data', () => {
    const c = namedNode('https://ex.org/c1');
    const quads = [
      quad(c, namedNode(SKOS + 'prefLabel'), literal('C1')),
      quad(namedNode(VIEW_IRI), namedNode('urn:wrybill:card'), namedNode(PROV)),
      quad(namedNode(VIEW_IRI), namedNode('urn:wrybill:card'), namedNode(PROV)),
      quad(namedNode(VIEW_IRI), namedNode('urn:wrybill:required'), namedNode(SKOS + 'scopeNote')),
      quad(c, namedNode('urn:wrybill:missing'), namedNode(SKOS + 'scopeNote')),
    ];
    const { data, view: v } = splitViewResult(quads);
    expect(data).toHaveLength(1);
    expect(v.card).toEqual([PROV]);
    expect(v.required).toEqual([SKOS + 'scopeNote']);
    expect(v.missing.get('https://ex.org/c1')).toEqual([SKOS + 'scopeNote']);
  });

  it('reads a CONSTRUCT result serialised as Turtle', () => {
    const ttl = `<urn:wrybill:view> <urn:wrybill:details> <${SKOS}scopeNote> . <https://ex.org/c> <urn:wrybill:missing> <${PROV}> .`;
    const { view: v } = splitViewResult(new Parser().parse(ttl));
    expect(v.details).toEqual([SKOS + 'scopeNote']);
    expect(v.missing.get('https://ex.org/c')).toEqual([PROV]);
  });
});

describe('html', () => {
  it('escapes interpolated values, including attribute quotes', () => {
    const label = '<img src=x onerror=alert(1)> "quoted"';
    expect(String(html`<a title="${label}">${label}</a>`)).toBe(`<a title="${escapeHtml(label)}">${escapeHtml(label)}</a>`);
    expect(String(html`<p>${label}</p>`)).not.toContain('<img');
  });

  it('nests templates and joins arrays without double escaping', () => {
    const items = ['a&b', 'c'].map(x => html`<li>${x}</li>`);
    expect(String(html`<ul>${items}</ul>`)).toBe('<ul><li>a&amp;b</li><li>c</li></ul>');
    expect(String(html`${null}${undefined}${false}${unsafe('<b>ok</b>')}`)).toBe('<b>ok</b>');
  });

  it('only lets safe URL schemes through', () => {
    expect(url('https://ex.org/a')).toBe('https://ex.org/a');
    expect(url('/items/1')).toBe('/items/1');
    expect(url('javascript:alert(1)')).toBe('#');
    expect(url(' JavaScript:alert(1)')).toBe('#');
    expect(url('data:text/html,x')).toBe('#');
  });
});
