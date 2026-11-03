import { readFileSync } from 'node:fs';
import { ancestorsOf, buildTree, conceptParent, conceptsOf, descendantCount, expandToDepth, matchedAltLabels, ConceptSearch, narrowerOf, subtree } from '@wrybill/core';
import { parseTurtle } from '@wrybill/core/n3';
import { describe, expect, it } from 'vitest';

/**
 * The three vocabularies that exercise the hard cases from the information-organisation review:
 * guide terms (arrays with node labels), strong polyhierarchy, and more top concepts than branch colours.
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DY = 'https://example.org/def/dairy/';
const GO = 'https://example.org/def/go-slice/';

describe('guide terms (examples/dairy.ttl)', () => {
  const vocab = parseTurtle(read('../examples/dairy.ttl'));
  const tree = buildTree(vocab);

  it('reads collections with their members and order', () => {
    const cols = vocab.collections!;
    expect(cols.map(c => c.label)).toEqual(['milk by fat content', 'milk by source animal']);
    const fat = cols.find(c => c.iri === `${DY}by-fat`)!;
    expect(fat.ordered).toBe(true);
    expect(fat.members).toEqual([`${DY}whole-milk`, `${DY}semi-skimmed-milk`, `${DY}skim-milk`]);
    expect(vocab.concepts.get(`${DY}cow-milk`)!.collections).toEqual([`${DY}by-source`]);
  });

  it('draws each collection as an array node under the members\' parent, keeping its order', () => {
    const milk = tree.nodes.get(`${DY}milk`)!;
    // An array sits where its first member sorted: Cow milk before Semi-skimmed milk.
    expect(milk.kids).toEqual([`${DY}condensed-milk`, `${DY}by-source`, `${DY}by-fat`]);
    const fat = tree.nodes.get(`${DY}by-fat`)!;
    expect(fat.collection).toBeDefined();
    expect(fat.concept).toBeUndefined();
    expect(fat.kids).toEqual([`${DY}whole-milk`, `${DY}semi-skimmed-milk`, `${DY}skim-milk`]);
    expect(tree.nodes.get(`${DY}skim-milk`)!.parent).toBe(`${DY}by-fat`);
    // Members sit at the same level as their loose siblings.
    expect(tree.nodes.get(`${DY}skim-milk`)!.depth).toBe(tree.nodes.get(`${DY}condensed-milk`)!.depth);
  });

  it('walks through array nodes as if they were not there', () => {
    expect(conceptParent(tree, `${DY}skim-milk`)).toBe(`${DY}milk`);
    expect(ancestorsOf(tree, `${DY}skim-milk`)).toEqual([tree.root, `${DY}milk`]);
    expect(narrowerOf(tree, `${DY}milk`)).toHaveLength(7);
    expect(descendantCount(tree, `${DY}milk`)).toBe(7);
    expect(conceptsOf(tree)).toHaveLength(13);
    expect(tree.poly).toEqual([]);
    // An array opens with its parent.
    expect(expandToDepth(tree, 1).has(`${DY}by-fat`)).toBe(false);
    expect(expandToDepth(tree, 2).has(`${DY}by-fat`)).toBe(true);
  });

  it('reads notes, hidden labels, mappings and deprecation', () => {
    const milk = vocab.concepts.get(`${DY}milk`)!;
    expect(milk.scopeNote).toMatch(/^Use for milk/);
    expect(milk.example).toMatch(/^Cow milk/);
    expect(milk.lang).toBe('en');
    expect(vocab.concepts.get(`${DY}skim-milk`)!.hiddenLabels).toEqual(['skimed milk']);
    expect(vocab.concepts.get(`${DY}cream`)!.mappings).toEqual([{ property: 'http://www.w3.org/2004/02/skos/core#exactMatch', target: 'http://www.wikidata.org/entity/Q13228' }]);
    expect(vocab.concepts.get(`${DY}condensed-milk`)!.deprecated).toBe(true);
  });

  it('matches hidden labels without reporting them, and reports the matched alternative label', () => {
    const s = new ConceptSearch(tree);
    // "skimed" is the hidden label of Skim milk; the fuzzy match on "skimmed" is reported as an alternative label.
    const hidden = s.search('skimed');
    const skim = hidden.find(h => h.id === `${DY}skim-milk`)!;
    expect(skim.match.skimed).toEqual(['hidden']);
    expect(matchedAltLabels({ ...skim, match: { skimed: ['hidden'] } }, vocab.concepts.get(`${DY}skim-milk`)!.altLabels)).toEqual([]);
    const alt = s.search('skimmed');
    const hit = alt.find(h => h.id === `${DY}skim-milk`)!;
    expect(matchedAltLabels(hit, vocab.concepts.get(`${DY}skim-milk`)!.altLabels)).toEqual(['skimmed milk']);
  });

  it('can leave collections out and order by label alone', () => {
    const flat = buildTree(vocab, undefined, { collections: false, order: 'label' });
    expect(flat.nodes.has(`${DY}by-fat`)).toBe(false);
    expect(flat.nodes.get(`${DY}milk`)!.kids).toHaveLength(7);
    expect(flat.sorting).toBe('label');
  });

  it('cuts a subtree for a focused canvas', () => {
    const sub = subtree(tree, `${DY}milk`);
    expect(sub.root).toBe(`${DY}milk`);
    expect(sub.nodes.get(sub.root)!.parent).toBeNull();
    expect(sub.order).toHaveLength(1 + 2 + 7);
    expect(sub.related).toEqual([]);
  });
});

describe('polyhierarchy (test/fixtures/polyhierarchy.ttl)', () => {
  const tree = buildTree(parseTurtle(read('fixtures/polyhierarchy.ttl')));

  it('places every concept once and keeps the other broader links', () => {
    expect(conceptsOf(tree)).toHaveLength(18);
    expect(new Set(tree.order).size).toBe(tree.order.length);
    const multi = [...tree.nodes.values()].filter(n => n.concept && n.concept.broader.length > 1);
    expect(multi).toHaveLength(8);
    expect(tree.poly).toHaveLength(multi.reduce((a, n) => a + n.concept!.broader.length - 1, 0));
    // DNA repair has three broader concepts; the shallowest in label order wins.
    expect(tree.nodes.get(`${GO}dna-repair`)!.parent).toBe(`${GO}cellular-metabolic-process`);
    expect(tree.poly.filter(([, n]) => n === `${GO}dna-repair`)).toHaveLength(2);
  });
});

describe('more top concepts than branch colours (test/fixtures/many-tops.ttl)', () => {
  const tree = buildTree(parseTurtle(read('fixtures/many-tops.ttl')));

  it('has twelve top concepts in notation order, so branch colours cycle', () => {
    const tops = tree.nodes.get(tree.root)!.kids;
    expect(tops).toHaveLength(12);
    expect(tops.map(t => tree.nodes.get(t)!.sub)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']);
    expect(tree.nodes.get(tops[8])!.branch).toBe(8);
    expect(tree.nodes.get(tops[8])!.branch % 8).toBe(tree.nodes.get(tops[0])!.branch % 8);
  });
});
