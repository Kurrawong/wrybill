import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ExportBundle } from '../packages/core/src/sparql/bundle.ts';
import { readDefinition, type IndexDefinition, type Occurrence } from '../packages/app/src/index-definition.ts';
import { analyzerClasses, readDefinitionRows, readDefinitions, readService, definitionsFromRows } from '../packages/app/src/definition-rows.ts';
import { addNested, bindAlternatives, bindNested, importConfig, indexIris, newBuilder, putHierarchy, type Builder } from '../packages/app/src/index-builder-model.ts';

/**
 * The builder reads its definitions with the index-config library's definition-* queries. Each
 * fixture must give the same definitions from those queries' rows as readDefinition gives from
 * the triples, apart from the order of things the configuration leaves unordered: target classes,
 * occurrences, nested blocks and hierarchies.
 */

const bundle = JSON.parse(readFileSync(new URL('./fixtures/index-config.bundle.json', import.meta.url), 'utf8')) as ExportBundle;
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const occKey = (o: Occurrence) => JSON.stringify([o.field, o.self, o.path, o.alternatives ?? null]);
const hKey = (h: { dimension?: string; levels: string[] }) => JSON.stringify([h.dimension ?? '', h.levels]);
function normal(d: IndexDefinition): IndexDefinition {
  return {
    ...d,
    shapes: d.shapes.map(s => ({
      ...s,
      targetClasses: [...s.targetClasses].sort(),
      occurrences: [...s.occurrences].sort((a, b) => occKey(a).localeCompare(occKey(b))),
      hierarchies: [...s.hierarchies].sort((a, b) => hKey(a).localeCompare(hKey(b))),
      nested: [...s.nested].sort((a, b) => a.iri.localeCompare(b.iri)).map(n => ({
        ...n,
        occurrences: [...n.occurrences].sort((a, b) => occKey(a).localeCompare(occKey(b))),
        hierarchies: [...n.hierarchies].sort((a, b) => hKey(a).localeCompare(hKey(b))),
      })),
    })),
  };
}

async function expectSame(b: Builder) {
  const quads = await b.store.quads();
  const fromTriples = indexIris(quads).map(iri => normal(readDefinition(quads, iri)));
  const fromQueries = (await readDefinitions(b.store)).map(normal);
  expect(fromQueries.map(d => d.iri).sort()).toEqual(fromTriples.map(d => d.iri).sort());
  for (const d of fromTriples) expect(fromQueries.find(q => q.iri === d.iri)).toEqual(d);
  return fromQueries;
}

describe('definitions read with the definition-* queries', () => {
  for (const name of ['birds-config.ttl', 'fork-docs-config.ttl', 'index-definition-books.ttl', 'luc-config-mining.ttl']) {
    it(`gives what readDefinition gives for ${name}`, async () => {
      const b = await newBuilder(bundle);
      await importConfig(b, fixture(name));
      const defs = await expectSame(b);
      expect(defs.length).toBeGreaterThan(0);
    });
  }

  it('gives alternatives, unnamed hierarchies and new nested blocks as readDefinition does', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, fixture('birds-config.ttl'));
    const B = 'https://example.org/birds/def/', F = 'https://example.org/birds/index/field#', SK = 'http://www.w3.org/2004/02/skos/core#';
    const d = (await readDefinitions(b.store))[0];
    const species = d.shapes.find(s => s.targetClasses.includes(`${B}Species`))!.iri;
    const banded = d.shapes.find(s => s.targetClasses.includes(`${B}BandedBird`))!.iri;
    await putHierarchy(b, species, [`${F}family`, `${F}genus`]);
    await bindAlternatives(b, species, `${F}text`, [`${SK}definition`, `${SK}scopeNote`]);
    const added = await addNested(b, banded, [{ iri: `${B}bird`, inverse: true }, { iri: `${B}site`, inverse: false }]);
    await bindNested(b, added, [{ iri: `${B}date`, inverse: false }], `${F}sightingDate`);
    await expectSame(b);
  });

  it('keeps the dataset\'s text:indexes order and reads analyzer classes and the service', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, fixture('birds-config.ttl'));
    const rows = await readDefinitionRows(b.store);
    expect(definitionsFromRows(rows).map(d => d.iri)).toEqual(indexIris(await b.store.quads()));
    const quads = await b.store.quads();
    const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
    for (const [node, cls] of analyzerClasses(rows)) {
      expect(quads.some(q => q.subject.value === node && q.predicate.value === RDF_TYPE && q.object.value === cls)).toBe(true);
    }
    const service = await readService(b.store);
    const svc = quads.find(q => q.predicate.value === RDF_TYPE && q.object.value === 'http://jena.apache.org/fuseki#Service')?.subject.value;
    const name = quads.find(q => q.subject.value === svc && q.predicate.value === 'http://jena.apache.org/fuseki#name')?.object.value;
    expect(name).toBeDefined();
    expect(service.name).toBe(name);
  });
});
