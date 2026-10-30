import { readFileSync } from 'node:fs';
import {
  ALL_CONCEPTS, ConceptSearch, ParseError, buildEdges, buildTree, expandAll, highlightRanges, layout, notationMatches, turtleFor,
  type Box, type Layout, type Tree, type View,
} from '@wrybill/core';
import { parseTurtle } from '@wrybill/core/n3';
import { renderMarkdown, renderSVG } from '@wrybill/render';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8');
const RT = 'https://example.org/def/rock-types/';
const PREFIX = 'PREFIX skos: <http://www.w3.org/2004/02/skos/core#>\nPREFIX ex: <https://example.org/>\n';

describe('parseTurtle', () => {
  it('reads the rock-types example', () => {
    const v = parseTurtle(read('rock-types.ttl'));
    expect(v.schemes).toHaveLength(1);
    expect(v.concepts.size).toBe(49);
    expect(v.schemes[0].topConcepts.sort()).toEqual([`${RT}igneous`, `${RT}metamorphic`, `${RT}sedimentary`]);
    const limestone = v.concepts.get(`${RT}limestone`)!;
    expect(limestone.broader.sort()).toEqual([`${RT}biogenic`, `${RT}chemical`]);
    // skos:related is stated once and read in both directions.
    expect(v.concepts.get(`${RT}marble`)!.related).toContain(`${RT}limestone`);
  });

  it('picks labels by language with fallback', () => {
    const ttl = `${PREFIX}ex:a a skos:Concept ; skos:prefLabel "Forest"@en, "Forêt"@fr .
ex:b a skos:Concept ; skos:prefLabel "Untagged" .`;
    expect(parseTurtle(ttl, { lang: 'fr' }).concepts.get('https://example.org/a')!.label).toBe('Forêt');
    expect(parseTurtle(ttl, { lang: 'de' }).concepts.get('https://example.org/b')!.label).toBe('Untagged');
  });

  it('reports the line of a syntax error', () => {
    const bad = `${PREFIX}ex:a a skos:Concept ;\n  skos:prefLabel "x" ;;\n  "oops .`;
    try {
      parseTurtle(bad);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).line).toBeGreaterThan(2);
    }
  });
});

describe('buildTree', () => {
  it('places each concept once and records other broader links as poly', () => {
    const t = buildTree(parseTurtle(read('rock-types.ttl')));
    expect(t.order).toHaveLength(50);
    expect(new Set(t.order).size).toBe(50);
    // Tuff: clastic (depth 2) is shallower than pyroclastic (depth 3), so clastic is primary.
    expect(t.nodes.get(`${RT}tuff`)!.parent).toBe(`${RT}clastic`);
    expect(t.poly).toContainEqual([`${RT}pyroclastic`, `${RT}tuff`]);
    // Limestone: both broader concepts are at depth 2; Biogenic sorts before Chemical.
    expect(t.nodes.get(`${RT}limestone`)!.parent).toBe(`${RT}biogenic`);
  });

  it('infers top concepts and sorts siblings by notation', () => {
    const t = buildTree(parseTurtle(read('land-cover.ttl')));
    const tops = t.nodes.get(t.root)!.kids.map(k => t.nodes.get(k)!.sub);
    expect(tops).toEqual(['1', '2', '3', '4', '5']);
  });

  it('terminates on broader cycles and keeps every concept', () => {
    const ttl = `${PREFIX}ex:a skos:broader ex:b . ex:b skos:broader ex:c . ex:c skos:broader ex:a .
ex:a skos:prefLabel "A" . ex:b skos:prefLabel "B" . ex:c skos:prefLabel "C" .`;
    const t = buildTree(parseTurtle(ttl));
    expect(t.root).toBe(ALL_CONCEPTS);
    expect(t.order).toHaveLength(4);
    expect(t.nodes.get(t.root)!.kids).toEqual(['https://example.org/a']);
  });

  it('keeps concepts of another scheme out', () => {
    const ttl = `${PREFIX}ex:s1 a skos:ConceptScheme ; skos:hasTopConcept ex:a .
ex:s2 a skos:ConceptScheme .
ex:a skos:narrower ex:b, ex:x . ex:x skos:inScheme ex:s2 .`;
    const t = buildTree(parseTurtle(ttl), 'https://example.org/s1');
    expect([...t.nodes.keys()].sort()).toEqual(['https://example.org/a', 'https://example.org/b', 'https://example.org/s1']);
  });
});

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w - .01 && b.x < a.x + a.w - .01 && a.y < b.y + b.h - .01 && b.y < a.y + a.h - .01;
const inside = (a: Box, b: Box) => a.x >= b.x - .01 && a.y >= b.y - .01 && a.x + a.w <= b.x + b.w + .01 && a.y + a.h <= b.y + b.h + .01;

function checkNoOverlap(t: Tree, l: Layout) {
  const ids = [...l.visible];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = l.boxes.get(ids[i])!, b = l.boxes.get(ids[j])!;
      const nested = l.view === 'nested';
      // In the nested view a container overlaps its own descendants by design.
      const related = (x: string, y: string) => { for (let p = t.nodes.get(y)!.parent; p; p = t.nodes.get(p)!.parent) if (p === x) return true; return false; };
      if (nested && (related(ids[i], ids[j]) || related(ids[j], ids[i]))) continue;
      expect(overlaps(a, b), `${ids[i]} overlaps ${ids[j]} in ${l.view}`).toBe(false);
    }
}

describe('layout', () => {
  const tree = buildTree(parseTurtle(read('rock-types.ttl')));

  for (const view of ['nested', 'compact', 'layered'] as View[]) {
    it(`${view}: boxes for every visible node, no overlaps`, async () => {
      const l = await layout(view, tree, expandAll(tree), { aspect: 1.6 });
      expect(l.boxes.size).toBe(50);
      checkNoOverlap(tree, l);
    });
  }

  it('nested: children lie inside their parent', async () => {
    const l = await layout('nested', tree, expandAll(tree));
    for (const id of tree.order) {
      const p = tree.nodes.get(id)!.parent;
      if (p) expect(inside(l.boxes.get(id)!, l.boxes.get(p)!), id).toBe(true);
    }
  });

  it('is deterministic', async () => {
    const a = await layout('nested', tree, expandAll(tree), { aspect: 1.3 });
    const b = await layout('nested', buildTree(parseTurtle(read('rock-types.ttl'))), expandAll(tree), { aspect: 1.3 });
    expect([...b.boxes]).toEqual([...a.boxes]);
  });

  it('maps links of collapsed concepts to the visible ancestor', async () => {
    // Only the scheme and Igneous are expanded, so Sedimentary and Metamorphic are collapsed.
    const l = await layout('nested', tree, new Set([tree.root, `${RT}igneous`]));
    const rel = buildEdges(tree, l).filter(e => e.type === 'rel');
    // limestone–marble becomes sedimentary–metamorphic once both branches are collapsed.
    expect(rel.some(e => [e.a, e.b].sort().join() === [`${RT}metamorphic`, `${RT}sedimentary`].join())).toBe(true);
    // Drawn to ancestors, so the canvas shows it only while one of its concepts is in focus.
    expect(rel.every(e => e.indirect)).toBe(true);
    const all = await layout('nested', tree, expandAll(tree));
    expect(buildEdges(tree, all).filter(e => e.type !== 'tree').some(e => e.indirect)).toBe(false);
  });
});

describe('renderSVG', () => {
  it('produces a standalone SVG with every visible label', async () => {
    const tree = buildTree(parseTurtle(read('rock-types.ttl')));
    const l = await layout('nested', tree, expandAll(tree));
    const svg = renderSVG(tree, l, { showRelated: true });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).not.toMatch(/<script/);
    for (const label of ['Granite', 'Tuff', 'Serpentinite', 'Rock types']) expect(svg).toContain(label);
  });
});

describe('renderMarkdown', () => {
  const tree = buildTree(parseTurtle(read('rock-types.ttl')));
  const md = renderMarkdown(tree, { openDepth: 1, image: 'rock-types.svg' });
  const block = md.slice(md.indexOf('<ul>'));

  it('writes the tree as one HTML block with a details element per branch', () => {
    expect(block.trimEnd()).not.toMatch(/\n\s*\n/);
    const branches = tree.order.filter(id => id !== tree.root && tree.nodes.get(id)!.kids.length);
    expect(block.match(/<details/g)).toHaveLength(branches.length);
    expect(block.match(/<details open>/g)).toHaveLength(3);
    expect(md).toContain('![Rock types](rock-types.svg)');
  });

  it('notes secondary broader and related concepts', () => {
    expect(block).toMatch(/Tuff <a [^>]+><code>rt:tuff<\/code><\/a> · <i>also under Pyroclastic rock<\/i>/);
    expect(block).toContain('related: Marble');
  });
});

describe('ConceptSearch', () => {
  const rock = buildTree(parseTurtle(read('rock-types.ttl')));
  const land = buildTree(parseTurtle(read('land-cover.ttl')));
  const labels = (t: Tree, hits: { id: string }[]) => hits.map(h => t.nodes.get(h.id)!.label).sort();

  it('matches by prefix, altLabel and one typo', () => {
    const s = new ConceptSearch(rock);
    expect(labels(rock, s.search('bas'))).toEqual(['Basalt']);
    expect(labels(rock, s.search('coal'))).toEqual(['Bituminous coal', 'Coal', 'Lignite']);
    expect(labels(rock, s.search('bsalt'))).toContain('Basalt');
    // "extrusive" is two edits from "intrusive", beyond the one allowed.
    expect(labels(rock, s.search('intrusive'))).toEqual(['Plutonic rock']);
  });

  it('searches definitions only when asked', () => {
    const s = new ConceptSearch(rock);
    expect(s.search('calcite')).toEqual([]);
    expect(labels(rock, s.search('calcite', { definitions: true }))).toEqual(['Limestone']);
  });

  it('matches notations as whole codes', () => {
    const s = new ConceptSearch(land);
    const codes = (q: string) => s.search(q).map(h => land.nodes.get(h.id)!.sub);
    expect(codes('1.2')).toEqual(['1.2', '1.2.1', '1.2.2', '1.2.3', '1.2.4']);
    expect(notationMatches('1.20', '1.2')).toBe(false);
    expect(notationMatches('1.2.3', '1.2.')).toBe(true);
  });

  it('highlights whole matched words at word starts', () => {
    expect(highlightRanges('Bituminous coal', ['coal'])).toEqual([[11, 15]]);
    expect(highlightRanges('Charcoal', ['coal'])).toEqual([]);
  });
});

describe('turtleFor', () => {
  it('declares the prefixes it uses, so the snippet parses on its own', () => {
    const v = parseTurtle(read('rock-types.ttl'));
    const ttl = turtleFor(v, `${RT}tuff`);
    expect(ttl).toMatch(/^@prefix rt: <https:\/\/example\.org\/def\/rock-types\/> \./m);
    expect(ttl).toMatch(/^@prefix skos: /m);
    const again = parseTurtle(ttl);
    expect(again.quads).toHaveLength(v.quads.filter(q => q.subject.value === `${RT}tuff`).length);
  });
});

describe('unlabelled resources', () => {
  const ttl = `${PREFIX}ex:s a skos:ConceptScheme ; skos:hasTopConcept ex:a .
ex:a skos:prefLabel "A" ; skos:narrower ex:no-label, ex:coded .
ex:coded skos:notation "7" .`;
  const t = buildTree(parseTurtle(ttl));

  it('use the full IRI, never a piece of it', () => {
    const n = t.nodes.get('https://example.org/no-label')!;
    expect(n.label).toBe('https://example.org/no-label');
    expect(n.unlabelled).toBe(true);
    expect(n.sub).toBe('');
    expect(t.nodes.get(t.root)!.label).toBe('https://example.org/s');
    expect(t.nodes.get('https://example.org/coded')!.sub).toBe('7');
    expect(t.nodes.get('https://example.org/a')!.sub).toBe('ex:a');
  });

  it('are found by full IRI or prefixed name, not by IRI fragments', () => {
    const s = new ConceptSearch(buildTree(parseTurtle(read('rock-types.ttl'))));
    expect(s.search(`${RT}tuff`).map(h => h.id)).toEqual([`${RT}tuff`]);
    expect(s.search(`<${RT}tuff>`).map(h => h.id)).toEqual([`${RT}tuff`]);
    expect(s.search('rt:tuff').map(h => h.id)).toEqual([`${RT}tuff`]);
    expect(s.search('pyroclastic').map(h => h.id)).toEqual([`${RT}pyroclastic`]);
  });
});

describe('search hits', () => {
  it('report which fields each word matched, for highlighting definitions', () => {
    const s = new ConceptSearch(buildTree(parseTurtle(read('rock-types.ttl'))));
    const [hit] = s.search('calcite', { definitions: true });
    expect(hit.match.calcite).toEqual(['definition']);
    expect(hit.labelTerms).toEqual([]);
  });
});
