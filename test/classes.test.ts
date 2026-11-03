import { readFileSync } from 'node:fs';
import { buildTree, buildViewQuery, discover, loadItem, prefixesOf, vocabOf, type ViewSettings } from '@wrybill/core';
import { describe, expect, it } from 'vitest';
import { storeRunner } from './store.ts';

/** Data that is not a concept scheme: instances of classes, read with a view's roles. */
const EX = 'https://example.org/sites/', SDO = 'https://schema.org/';

describe('instances of a class', async () => {
  const runner = await storeRunner(readFileSync(new URL('../examples/sites.ttl', import.meta.url), 'utf8'));
  const contents = await discover(runner);

  it('lists classes with their instance counts and no schemes', () => {
    expect(contents.schemes).toEqual([]);
    expect(contents.classes.map(c => [c.iri, c.instances])).toEqual([
      ['http://www.opengis.net/ont/geosparql#Feature', 4], [`${SDO}Place`, 4], [`${EX}Sample`, 3], [`${SDO}AdministrativeArea`, 3],
    ]);
  });

  it('opens a class flat, labelled by schema:name, with the class as root', async () => {
    const l = await loadItem(runner, { kind: 'class', iri: `${SDO}Place` });
    const tree = buildTree(vocabOf(l, prefixesOf(l), 'en', 'Place'), `${SDO}Place`);
    expect(tree.root).toBe(`${SDO}Place`);
    expect(tree.nodes.get(tree.root)!.label).toBe('Place');
    expect(tree.nodes.get(tree.root)!.kids.map(k => tree.nodes.get(k)!.label)).toEqual(['Halls Creek', 'Marble Bar', 'Nullagine', 'Tom Price']);
  });

  it('builds a hierarchy and notations from the parts a view assigns', async () => {
    const view: ViewSettings = {
      members: 'type',
      fields: [
        { path: [`${SDO}name`], role: 'label', as: 'label' },
        { path: [`${EX}code`], role: 'card', as: 'notation', show: ['canvas', 'list'] },
        { path: [`${SDO}containedInPlace`], role: 'hierarchy', as: 'parent' },
      ],
    };
    const l = await loadItem(runner, { kind: 'class', iri: `${SDO}AdministrativeArea` }, { query: buildViewQuery(view) });
    const vocab = vocabOf(l, prefixesOf(l), 'en');
    const tree = buildTree(vocab, `${SDO}AdministrativeArea`);
    // Kimberley (KIM) sorts before Pilbara (PIL) by notation; East Pilbara sits under Pilbara.
    expect(tree.nodes.get(tree.root)!.kids.map(k => tree.nodes.get(k)!.label)).toEqual(['Kimberley', 'Pilbara']);
    expect(tree.nodes.get(`${EX}east-pilbara`)!.parent).toBe(`${EX}pilbara`);
    expect(tree.nodes.get(`${EX}east-pilbara`)!.sub).toBe('PIL-E');
    expect(l.view!.list).toEqual([`${EX}code`]);
  });
});
