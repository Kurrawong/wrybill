import { readFileSync } from 'node:fs';
import { buildTree, buildViewQuery, discover, firstItem, loadItem, prefixesOf, viewResult, vocabOf, type Item, type ViewSettings } from '@wrybill/core';
import { describe, expect, it } from 'vitest';
import { listChoice } from '../packages/app/src/list-columns.ts';
import { storeRunner } from './store.ts';

/** Which columns List shows: a view's List properties, else the notation, parent and definition that members have. */
const SKOS = 'http://www.w3.org/2004/02/skos/core#', EX = 'https://example.org/sites/', SDO = 'https://schema.org/';
const read = (name: string) => readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8');

async function open(file: string, item?: Item, view?: ViewSettings) {
  const runner = await storeRunner(read(file));
  const it = item ?? firstItem(await discover(runner));
  const l = await loadItem(runner, it, view ? { query: buildViewQuery(view) } : {});
  const tree = buildTree(vocabOf(l, prefixesOf(l), 'en'), it.kind === 'unschemed' ? undefined : it.iri);
  return { tree, view: l.view };
}

describe('List columns', () => {
  it('shows only the defaults members have values for, with no view', async () => {
    const dairy = await open('dairy.ttl');
    const choice = listChoice(dairy.tree, dairy.view);
    // Dairy has broader concepts and definitions, and no notations.
    expect(choice).toEqual([{ property: `${SKOS}broader`, part: 'parent' }, { property: `${SKOS}definition`, part: 'definition' }]);

    // Sites read as SKOS have no notation, no broader concept and no definition.
    const sites = await open('sites.ttl', { kind: 'class', iri: `${SDO}Place` });
    expect(listChoice(sites.tree, sites.view)).toEqual([]);
    expect(sites.tree.nodes.get(sites.tree.root)!.sub).toBe('4 instances');
  });

  it("shows exactly a view's List properties, in order, with their parts", async () => {
    const view: ViewSettings = {
      members: 'type',
      fields: [
        { path: [`${SDO}name`], role: 'label', as: 'label', show: [] },
        { path: [`${SDO}containedInPlace`], role: 'card', as: 'parent', show: ['list'] },
        { path: [`${EX}code`], role: 'card', as: 'notation', show: ['canvas', 'list'] },
      ],
    };
    const { tree, view: shown } = await open('sites.ttl', { kind: 'class', iri: `${SDO}AdministrativeArea` }, view);
    expect(listChoice(tree, shown)).toEqual([{ property: `${SDO}containedInPlace`, part: 'parent' }, { property: `${EX}code`, part: 'notation' }]);
  });

  it('shows no column a view leaves out of List, even one members have', async () => {
    const dairy = await open('dairy.ttl');
    const empty = viewResult({ fields: [] });
    expect(listChoice(dairy.tree, empty)).toEqual([]);
  });
});
