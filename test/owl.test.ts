import {
  EntrySearch, H, NO_DOMAIN, WR, buildClassTree, buildTree, discover, expandAll, exprText, layout, ontologyDoc, ontologyEntry, ontologyOf, rowsHeight,
} from '@wrybill/core';
import { renderOntologyDoc, renderSVG } from '@wrybill/render';
import { readFileSync } from 'node:fs';
import { parseTurtle } from '@wrybill/core/n3';
import { storeRunner } from './store.ts';
import { describe, expect, it } from 'vitest';

const PREFIX = `PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX ex: <https://example.org/>
`;
const OWL = 'http://www.w3.org/2002/07/owl#';
const EX = 'https://example.org/';

const ONTOLOGY = `${PREFIX}
ex: a owl:Ontology ; rdfs:label "Example" .
ex:Agent a owl:Class ; rdfs:label "Agent" .
ex:Person a owl:Class ; rdfs:subClassOf ex:Agent ; rdfs:comment "A human." .
ex:knows a owl:ObjectProperty ; rdfs:domain ex:Person ; rdfs:range ex:Person .
ex:name a owl:DatatypeProperty .
ex:alice a ex:Person ; rdfs:label "Alice" .
`;

describe('discovering ontologies', () => {
  it('lists an ontology declared in a named graph, beside the schemes of the same source', async () => {
    const runner = await storeRunner(`${ONTOLOGY}\n${PREFIX}ex:s a skos:ConceptScheme ; skos:prefLabel "S" . ex:a skos:inScheme ex:s .`);
    const c = await discover(runner);
    expect(c.ontologies.map(o => [o.iri, o.label, o.terms])).toEqual([[EX, 'Example', 4]]);
    expect(c.schemes.map(s => s.iri)).toEqual([EX + 's']);
  });
});

describe('ontology style', () => {
  const v = parseTurtle(ONTOLOGY, { style: 'owl' });

  it('reads classes, properties and individuals as nodes in the ontology', () => {
    expect(v.style).toBe('owl');
    expect(v.schemes.map(s => s.label)).toEqual(['Example']);
    expect(v.concepts.get(EX + 'Person')!.definition).toBe('A human.');
    expect(v.concepts.get(EX + 'alice')!.kind).toBe(OWL + 'NamedIndividual');
  });

  it('places subclasses and instances under their class, and the rest under a node for their type', () => {
    const t = buildTree(v, EX);
    const parent = (id: string) => t.nodes.get(id)!.parent;
    expect(parent(EX + 'Person')).toBe(EX + 'Agent');
    expect(parent(EX + 'alice')).toBe(EX + 'Person');
    expect(parent(EX + 'Agent')).toBe(OWL + 'Class');
    expect(parent(EX + 'knows')).toBe(OWL + 'ObjectProperty');
    expect(t.nodes.get(t.root)!.kids).toEqual([OWL + 'Class', OWL + 'DatatypeProperty', OWL + 'ObjectProperty']);
  });

  it('links a property to its domain and range', () => {
    expect(v.concepts.get(EX + 'knows')!.related).toEqual([EX + 'Person']);
  });

  it('is read only when asked for', () => {
    expect(parseTurtle(ONTOLOGY).concepts.size).toBe(0);
  });
});

describe('ontology model', () => {
  const BH = 'https://example.org/boreholes/';
  const v = parseTurtle(readFileSync(new URL('../examples/boreholes.ttl', import.meta.url), 'utf8'), { style: 'owl' });
  const m = ontologyOf(v);
  const k = (id: string) => m.classes.get(BH + id)!;

  it('writes anonymous superclasses and equivalents in Manchester syntax', () => {
    expect(k('Borehole').restrictions.map(exprText)).toEqual(['at site some Site', 'drilled by max 1']);
    expect(k('CoredBorehole').restrictions.map(exprText)).toEqual(['has sample min 1 Core sample']);
    expect(k('LithologyInterval').restrictions.map(exprText)).toEqual(['lithology only Rock type']);
    expect(k('Agent').equivalents.map(exprText)).toEqual(['Person or Organisation']);
    expect(k('Driller').equivalents.map(exprText)).toEqual(['Agent and (inverse drilled by some Borehole)']);
    expect(k('DrillingMethod').equivalents.map(exprText)).toEqual(['{diamond, rotary, auger}']);
  });

  it('attaches a property to each class of a union domain, and inherits it down the hierarchy', () => {
    const props = (id: string) => k(id).properties.map(u => u.property.slice(BH.length));
    expect(props('Borehole')).toContain('hasSample');
    expect(props('Interval')).toContain('hasSample');
    expect(k('CoredBorehole').inherited.find(u => u.property === BH + 'name')?.from).toBe(BH + 'Feature');
    expect(k('Borehole').properties.find(u => u.property === BH + 'totalDepth')!.range.map(p => p.text).join(' ')).toBe('xsd:decimal [ >= 0 ]');
  });

  it('lists properties with no domain among the classes as unattached', () => {
    expect(m.unattached.map(u => u.property)).toEqual([BH + 'fieldNote', BH + 'partOf']);
  });

  it('reads inverses, characteristics and disjointness from named terms only', () => {
    expect(m.properties.get(BH + 'drilledBy')!.inverse).toEqual([]);
    expect(m.properties.get(BH + 'hasInterval')!.inverse).toEqual([BH + 'alongBorehole']);
    expect(m.properties.get(BH + 'alongBorehole')!.characteristics).toEqual(['functional']);
    expect(k('Borehole').disjoint).toEqual([BH + 'Sample']);
  });

  it('builds a tree of classes whose cards list properties, then restrictions, then individuals', () => {
    const t = buildClassTree(v, BH);
    expect(t.nodes.has(BH + 'drilledBy')).toBe(false);
    expect(t.nodes.get(BH + 'MonitoringBore')!.parent).toBe(BH + 'MonitoringPoint');
    expect(t.poly).toEqual([[BH + 'WaterBore', BH + 'MonitoringBore']]);
    const rows = t.nodes.get(BH + 'Borehole')!.rows!;
    expect(rows.map(r => r.kind)).toEqual([...Array(6).fill('property'), 'restriction', 'restriction']);
    expect(rows[6].head.text).toBe('at site');
    expect(exprText(rows[6].tail)).toBe('some Site');
    expect(t.nodes.get(BH + 'DrillingMethod')!.rows!.map(r => r.kind)).toEqual(['individual', 'individual', 'individual']);
    expect(t.nodes.get(NO_DOMAIN)!.rows!.map(r => r.head.text)).toEqual(['field note', 'part of']);
    expect(t.related).toContainEqual([BH + 'Borehole', BH + 'Site']);
  });

  it('makes every class a card in the nested layout, as tall as its rows', async () => {
    const t = buildClassTree(v, BH);
    const l = await layout('nested', t, expandAll(t));
    const site = l.boxes.get(BH + 'Site')!, method = l.boxes.get(BH + 'DrillingMethod')!;
    expect(site).toMatchObject({ shape: 'card', w: WR, h: H });
    expect(method.h).toBe(H + rowsHeight(t.nodes.get(BH + 'DrillingMethod')!.rows));
    // A container's children start below its rows.
    const bh = l.boxes.get(BH + 'Borehole')!, cored = l.boxes.get(BH + 'CoredBorehole')!;
    expect(cored.y).toBeGreaterThanOrEqual(bh.y + H + rowsHeight(t.nodes.get(BH + 'Borehole')!.rows));
  });

  it('gives each term a LODE-style entry', () => {
    const e = ontologyEntry(v, BH + 'CoredBorehole')!;
    expect(e.fields.map(f => f.key)).toEqual(['superclasses', 'inherited']);
    expect(e.fields[1].items.map(exprText)).toContain('name → xsd:string from Feature');
    expect(ontologyEntry(v, BH + 'hasSample')!.fields.map(f => [f.key, f.items.map(exprText)])).toEqual([
      ['domain', ['Borehole or Interval']], ['range', ['Sample']],
    ]);
  });

  it('renders the document with contents and an entry per term', () => {
    const doc = ontologyDoc(v, BH);
    expect(doc.sections.map(s => [s.title, s.entries.length])).toEqual([
      ['Classes', 19], ['Object properties', 9], ['Datatype properties', 5], ['Annotation properties', 1], ['Individuals', 3],
    ]);
    const page = String(renderOntologyDoc(doc, { anchor: iri => `a-${iri.length}-${iri.slice(-6)}`, typeLabel: iri => iri }));
    expect(page).toContain('<span class="kw">some</span>');
    expect(page.match(/class="entry"/g)).toHaveLength(37);
  });

  it('draws card rows in the exported SVG of the nested view only', async () => {
    const t = buildClassTree(v, BH);
    const nested = renderSVG(t, await layout('nested', t, expandAll(t)));
    expect(nested).toContain('>at site<');
    expect(nested).toContain('→ Site');
    const compact = renderSVG(t, await layout('compact', t, expandAll(t)));
    expect(compact).not.toContain('>at site<');
  });

  it('searches entries by label, and by definition and named terms when asked', () => {
    const s = new EntrySearch(ontologyDoc(v, BH), v.prefixes);
    const ids = (q: string, o = {}) => s.search(q, o).map(h => h.id.slice(BH.length)).sort();
    expect(ids('sample')).toEqual(['CoreSample', 'Sample', 'WaterSample', 'hasSample']);
    expect(ids('samplx')).toEqual(ids('sample'));
    expect(ids('groundwater')).toEqual([]);
    expect(ids('groundwater', { definitions: true })).toEqual(['MonitoringBore', 'WaterBore', 'WaterSample']);
    expect(ids('rock type', { fields: true })).toEqual(['LithologyInterval', 'RockType', 'lithology']);
    expect(ids('bh:Site')).toEqual(['Site']);
  });
});
