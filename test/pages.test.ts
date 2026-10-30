import { readFileSync } from 'node:fs';
import { parseTurtle } from '@wrybill/core/n3';
import { buildTree, showValue, triplesReferring, valuesOf, type ShownValue } from '@wrybill/core';
import { renderListResults, renderResourcePage, renderValue, resourceHref } from '@wrybill/render';
import { DataFactory } from 'n3';
import { describe, expect, it } from 'vitest';

const { namedNode, literal } = DataFactory;
const RT = 'https://example.org/def/rock-types/';
const vocab = parseTurtle(readFileSync(new URL('../examples/rock-types.ttl', import.meta.url), 'utf8'));

describe('values', () => {
  it('shows concepts by label, other IRIs by prefixed name, and literals with their tags', () => {
    expect(showValue(namedNode(`${RT}granite`), vocab)).toEqual({ kind: 'concept', id: `${RT}granite`, text: 'Granite', unlabelled: false });
    expect(showValue(namedNode('http://www.w3.org/2004/02/skos/core#Concept'), vocab)).toMatchObject({ kind: 'iri', text: 'skos:Concept' });
    expect(showValue(literal('Granite', 'en'), vocab)).toMatchObject({ kind: 'literal', lang: 'en' });
  });

  it('finds values and what refers to a concept', () => {
    expect(valuesOf(vocab, `${RT}tuff`, 'http://www.w3.org/2004/02/skos/core#broader').map(t => t.value).sort()).toEqual([`${RT}clastic`, `${RT}pyroclastic`]);
    expect(triplesReferring(vocab, `${RT}marble`).some(q => q.subject.value === `${RT}limestone`)).toBe(true);
  });
});

describe('page rendering', () => {
  const evil = '<img src=x onerror=alert(1)> "a" b';

  it('escapes endpoint text and keeps attribute values whole', () => {
    const v: ShownValue = { kind: 'concept', id: 'https://ex.org/a" onclick="x', text: evil, unlabelled: true };
    const out = String(renderValue(v));
    expect(out).not.toContain('<img');
    expect(out).toContain('class="chip iri"');
    expect(out).not.toMatch(/onclick="x/);
  });

  it('links other IRIs to their resource page, never straight to a javascript: URL', () => {
    const out = String(renderValue({ kind: 'iri', iri: 'javascript:alert(1)', text: 'x', labelled: false }));
    expect(out).toContain(`href="${resourceHref('javascript:alert(1)')}"`);
    expect(out).not.toMatch(/href="javascript:/);
    const page = String(renderResourcePage({ id: 'javascript:alert(1)', label: 'x', unlabelled: false, eyebrow: '', path: [], missing: [], context: false, actions: [], sections: [], turtle: '', source: '' }));
    expect(page).not.toMatch(/href="javascript:/);
  });

  it('renders a list page with paging state', () => {
    const tree = buildTree(vocab);
    const ids = tree.order.slice(1, 4);
    const out = String(renderListResults({
      columns: [{ key: 'broader', label: 'Broader' }],
      rows: ids.map(id => ({ id, label: tree.nodes.get(id)!.label, unlabelled: false, sub: '', cells: [[]], missing: [] })),
      total: 49, start: 0, showMissing: false,
    }));
    expect(out).toContain('1–3 of 49');
    expect(out).toMatch(/data-page="-1" disabled/);
    expect(out).not.toMatch(/data-page="1" disabled/);
    expect(out).toContain(`href="${resourceHref(ids[0])}"`);
  });

  it('renders a resource page with its sections and a slot for the canvas', () => {
    const out = String(renderResourcePage({
      id: `${RT}granite`, label: 'Granite', unlabelled: false, eyebrow: 'skos:Concept', path: [], missing: ['skos:scopeNote'], context: true, actions: [], source: 'Loaded Turtle',
      sections: [{ title: 'Relations', rows: [{ key: 'related', values: [{ kind: 'concept', id: `${RT}rhyolite`, text: 'Rhyolite', unlabelled: false }] }] }, { title: 'Empty', rows: [] }],
      turtle: '@prefix rt: <x>.',
    }));
    expect(out).toContain('data-context-canvas');
    expect(out).toContain('Missing: skos:scopeNote');
    expect(out).toContain('Rhyolite');
    expect(out).not.toContain('<h2>Empty</h2>');
  });
});
