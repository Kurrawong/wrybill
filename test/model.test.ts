import { readFileSync } from 'node:fs';
import { storeRunner } from './store.ts';
import {
  combineModels, dataModel, declaredModel, layoutModel, listClasses, loadItem, modelMermaid, modelSvg, prefixesOf, vocabOf, type EntityModel,
} from '@wrybill/core';
import { beforeAll, describe, expect, it } from 'vitest';

const BH = 'https://example.org/boreholes/';
const ontology = readFileSync(new URL('../examples/boreholes.ttl', import.meta.url), 'utf8');
const data = readFileSync(new URL('../examples/boreholes-data.ttl', import.meta.url), 'utf8');

let declared: EntityModel, inData: EntityModel;
beforeAll(async () => {
  const r = await storeRunner(`${ontology}\n${data}`);
  const l = await loadItem(r, { kind: 'ontology', iri: BH });
  declared = declaredModel(vocabOf(l, prefixesOf(l), 'en'));
  const local = (iri: string) => iri.replace(/^.*[/#]/, '');
  inData = await dataModel(r, (await listClasses(r)).filter(c => c.iri.startsWith(BH)), local);
});

describe('the declared model', () => {
  it('reads classes, attributes with their ranges, and links from domains, ranges and restrictions', () => {
    const borehole = declared.classes.get(BH + 'Borehole')!;
    expect(borehole.superclasses).toEqual([BH + 'Feature']);
    expect(borehole.attrs.map(a => a.property)).toContain(BH + 'totalDepth');
    const links = declared.links.filter(l => l.from === BH + 'Borehole').map(l => `${l.property.slice(BH.length)}>${l.to.slice(BH.length)}`);
    expect(links).toEqual(expect.arrayContaining(['atSite>Site', 'drilledBy>Agent', 'method>DrillingMethod', 'hasInterval>Interval', 'hasSample>Sample']));
    // A union domain links each of its classes; a restriction with a class filler is a link too.
    expect(declared.links.some(l => l.from === BH + 'Interval' && l.property === BH + 'hasSample')).toBe(true);
    expect(declared.links.some(l => l.from === BH + 'CoredBorehole' && l.property === BH + 'hasSample' && l.to === BH + 'CoreSample')).toBe(true);
  });

  it('lists an enumeration once, and not the instance data in the same graph', () => {
    expect([...declared.classes.get(BH + 'DrillingMethod')!.values].sort()).toEqual(['auger', 'diamond', 'rotary']);
    expect(declared.classes.get(BH + 'Borehole')!.values).toEqual([]);
  });

  it('reads SHACL property shapes as attributes and links', () => {
    const shapes = `@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix ex: <https://ex.org/> .
      ex:S a sh:NodeShape ; sh:targetClass ex:Well ; sh:property [ sh:path ex:depth ; sh:datatype xsd:decimal ] , [ sh:path ex:site ; sh:class ex:Site ] .`;
    return import('@wrybill/core/n3').then(({ parseQuads }) => {
      const m = declaredModel({ quads: parseQuads(shapes), concepts: new Map(), schemes: [], prefixes: {}, languages: [], style: 'owl' } as never);
      expect(m.classes.get('https://ex.org/Well')!.attrs).toEqual([{ property: 'https://ex.org/depth', range: 'xsd:decimal', declared: true }]);
      expect(m.links).toEqual([{ property: 'https://ex.org/site', from: 'https://ex.org/Well', to: 'https://ex.org/Site', declared: true }]);
    });
  });
});

describe('the model in the data', () => {
  it('samples each class: attributes with the kinds of value, links to the types of linked nodes', () => {
    const cored = inData.classes.get(BH + 'CoredBorehole')!;
    expect(cored.instances).toBe(2);
    expect(cored.attrs.find(a => a.property === BH + 'collarElevation')).toMatchObject({ range: 'decimal', used: 2, declared: false });
    expect(inData.links.some(l => l.from === BH + 'CoredBorehole' && l.property === BH + 'atSite' && l.to === BH + 'Site')).toBe(true);
    // Concepts are drawn as their scheme.
    const lith = inData.links.find(l => l.property === BH + 'lithology')!;
    expect(lith.to).toBe('https://example.org/def/rock-types/');
    expect(inData.classes.get(lith.to)!.scheme).toBe(lith.to);
  });
});

describe('both', () => {
  it('counts instances up the hierarchy and marks what only the data has and what it never uses', () => {
    const m = combineModels('both', declared, inData)!;
    expect(m.classes.get(BH + 'Borehole')!.instances).toBe(4);
    expect(m.classes.get(BH + 'Feature')!.instances).toBeGreaterThan(4);
    expect(m.classes.get(BH + 'WaterBore')!.instances).toBe(0);
    const total = m.classes.get(BH + 'Borehole')!.attrs.find(a => a.property === BH + 'totalDepth')!;
    expect(total).toMatchObject({ declared: true, used: 4 });
    expect(m.classes.get(BH + 'CoredBorehole')!.attrs.find(a => a.property === BH + 'collarElevation')).toMatchObject({ declared: false });
    expect(m.links.find(l => l.from === BH + 'Borehole' && l.property === BH + 'hasSample')!.used).toBe(0);
    expect(m.links.some(l => l.property === BH + 'takenFrom' && !l.declared)).toBe(true);
    // The range class of a link whose values are concepts takes its values from their scheme.
    expect(m.links.find(l => l.scheme)).toMatchObject({ from: BH + 'RockType', to: 'https://example.org/def/rock-types/' });
  });

  it('draws as SVG and writes Mermaid', async () => {
    const m = combineModels('both', declared, inData)!;
    const layout = await layoutModel(m);
    expect(layout.boxes.size).toBe(m.classes.size);
    const svg = modelSvg(m, layout, { mode: 'both', standalone: true });
    expect(svg).toMatch(/^<svg xmlns/);
    expect(svg).toContain('<style>');
    expect(svg).toContain(`data-iri="${BH}Borehole"`);
    expect(svg).toContain('+ collarElevation');
    const mmd = modelMermaid(m, 'both');
    expect(mmd).toMatch(/^classDiagram\n/);
    expect(mmd).toContain('Feature <|-- Borehole');
    expect(mmd).toContain('Borehole --> Site : at site');
    expect(mmd).toContain('+decimal collarElevation');
    expect(mmd).toMatch(/\.\.> \w+ : takenFrom/);
  });
});
