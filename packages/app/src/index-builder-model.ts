import { CONFIG_BASE, DefinitionStore, configTurtle, skolemize, type DefinitionApi, type ExportBundle, type FieldSuggestion, type Quad } from '@wrybill/core';
import { DEFINITION_PREFIXES, IDX, generatedDirectories, generatedIndexIri, indexSlug, readDefinition, type Field, type IndexDefinition, type Step } from './index-definition.ts';

/**
 * The index builder's edits, each one or two calls to the index-config library on a
 * definition store, in this thread or in a Web Worker (docs/index-builder.md in jena-lucene-demo lists them), and the import and
 * export of the whole configuration file.
 */

export const FIELD_NS = 'urn:jena:lucene:field#';
export const TEXT_NS = 'http://jena.apache.org/text#';

export interface Builder {
  store: DefinitionApi;
  /** Prefixes for the exported file: the imported file's, then the definition's own. */
  prefixes: Record<string, string>;
}

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
export const SKOS_CONCEPT = SKOS + 'Concept';

/** Every `text:TextIndexShacl` the store holds, in the order of their first triple. */
export const indexIris = (quads: Quad[]): string[] =>
  [...new Set(quads.filter(q => q.predicate.value === RDF_TYPE && q.object.value === TEXT_NS + 'TextIndexShacl').map(q => q.subject.value))];

/** A reference index: one whose shapes all target skos:Concept. */
export const isReference = (d: IndexDefinition): boolean =>
  d.shapes.length > 0 && d.shapes.every(s => s.targetClasses.length > 0 && s.targetClasses.every(c => c === SKOS_CONCEPT));

/** The instance index and the reference index the store holds: the first index that is not a reference index, and the first that is. */
export function indexesOf(quads: Quad[]): { instance?: IndexDefinition; reference?: IndexDefinition } {
  const all = indexIris(quads).map(iri => readDefinition(quads, iri));
  const instance = all.find(d => !isReference(d)), reference = all.find(isReference);
  // readDefinition lists every field in the store; each index keeps the fields its shapes use, and the instance index also those no shape uses.
  const used = (d: IndexDefinition) => new Set(d.shapes.flatMap(s => s.occurrences.map(o => o.field)));
  const ref = reference ? used(reference) : new Set<string>();
  const inst = instance ? used(instance) : new Set<string>();
  return {
    instance: instance && { ...instance, fields: instance.fields.filter(f => inst.has(f.iri) || !ref.has(f.iri)) },
    reference: reference && { ...reference, fields: reference.fields.filter(f => ref.has(f.iri)) },
  };
}

/** The instance index, as the page edits it. */
export const definitionOf = (quads: Quad[]): IndexDefinition | undefined => indexesOf(quads).instance;

/** The index the store holds that the page edits: the instance index. */
export const currentIndex = (quads: Quad[]): string | undefined => definitionOf(quads)?.iri;

export const definition = async (b: Builder): Promise<IndexDefinition | undefined> => definitionOf(await b.store.quads());

export interface NewIndex {
  name: string;
  /** Lucene directory; "mem" for memory. Default: generated from the name, on disk. */
  directory?: string;
  /** TDB2 directory; "" for an in-memory dataset. Default: generated from the name. */
  tdb?: string;
  /** Fuseki service name. Default: the name's slug. */
  service?: string;
}

/**
 * Starts a new configuration: the index (`put-index`), then the server, service and text dataset
 * around it, from `export-assembler`, added once. Replaces whatever the store held.
 */
export async function createIndex(b: Builder, n: NewIndex): Promise<string> {
  const iri = generatedIndexIri(n.name);
  if (!iri) throw new Error('Name has no letters or digits');
  const dirs = generatedDirectories(n.name);
  await b.store.replace([]);
  await b.store.update('put-index', { index: { iri }, directory: n.directory || dirs.lucene, indexId: indexSlug(n.name), storeValues: true });
  const tdb = n.tdb ?? dirs.tdb;
  await b.store.addConstructed('export-assembler', { index: { iri }, serviceName: n.service || indexSlug(n.name), location: tdb || undefined, buildOnStartup: true });
  return iri;
}

const local = (iri: string) => iri.replace(/[/#]+$/, '').split(/[/#:]/).pop()?.replace(/[^A-Za-z0-9_-]/g, '') || 'shape';

/** Indexes a class: a new shape for it, `urn:index:<slug>:shape:<Class>`, added to the index's shapes. */
export async function indexClass(b: Builder, index: string, cls: string): Promise<string> {
  const taken = new Set((await b.store.quads()).flatMap(q => [q.subject.value, q.object.value]));
  const base = `${index}:shape:${local(cls)}`;
  let shape = base;
  for (let i = 2; taken.has(shape); i++) shape = `${base}${i}`;
  if (!await b.store.update('add-shape', { index: { iri: index }, shape: { iri: shape }, targetClass: { iri: cls } })) throw new Error('Not applied');
  return shape;
}

export async function skipClass(b: Builder, shape: string): Promise<void> {
  if (!await b.store.update('remove-shape', { shape: { iri: shape } })) throw new Error('Not applied');
}

export interface FieldSpec {
  name: string;
  type: string;
  facetable?: boolean;
  sortable?: boolean;
  multiValued?: boolean;
  stored?: boolean;
  indexed?: boolean;
  defaultSearch?: boolean;
  storeLiteralMetadata?: boolean;
  analyzer?: string;
  queryAnalyzer?: string;
  normalizer?: string;
}

export const fieldIri = (name: string) => FIELD_NS + name;

export const specFrom = (name: string, s: FieldSuggestion): FieldSpec => ({
  name, type: s.type, facetable: s.facetable, sortable: s.sortable, multiValued: s.multiValued, defaultSearch: s.defaultSearch, storeLiteralMetadata: s.storeLiteralMetadata, analyzer: s.analyzer,
});

/** Creates a field, or replaces every idx: property of the one with that IRI (`put-field`). */
export async function putField(b: Builder, iri: string, f: FieldSpec): Promise<void> {
  const ok = await b.store.update('put-field', {
    field: { iri }, fieldName: f.name, fieldType: { iri: IDX + f.type },
    facetable: f.facetable || undefined, sortable: f.sortable || undefined, multiValued: f.multiValued || undefined, stored: f.stored, indexed: f.indexed, defaultSearch: f.defaultSearch || undefined,
    storeLiteralMetadata: f.storeLiteralMetadata || undefined, analyzer: f.analyzer ? { iri: f.analyzer } : undefined,
    queryAnalyzer: f.queryAnalyzer ? { iri: f.queryAnalyzer } : undefined, normalizer: f.normalizer ? { iri: f.normalizer } : undefined,
  });
  if (!ok) throw new Error('Not applied');
}

/**
 * Feeds a field from a path of one to three steps on a shape (`bind-field`), creating the field
 * first when `create` is given.
 */
export async function bind(b: Builder, shape: string, path: Step[], field: string, create?: FieldSpec): Promise<void> {
  if (!path.length || path.length > 3) throw new Error('A path has one to three steps');
  if (create) await putField(b, field, create);
  const a: Record<string, { iri: string } | boolean | undefined> = { shape: { iri: shape }, field: { iri: field } };
  path.forEach((s, i) => { a[`path${i + 1}`] = { iri: s.iri }; if (s.inverse) a[`inverse${i + 1}`] = true; });
  if (!await b.store.update('bind-field', a)) throw new Error('Not applied');
}

/** Removes every occurrence of the field on the shape (`unbind-field`), and the field too when nothing uses it any more. */
export async function unbind(b: Builder, shape: string, field: string): Promise<void> {
  await b.store.update('unbind-field', { shape: { iri: shape }, field: { iri: field } });
  await dropUnused(b, field);
}

/** Deletes a field that no occurrence and no hierarchy uses. */
async function dropUnused(b: Builder, field: string): Promise<void> {
  const d = await definition(b);
  if (!d) return;
  const used = d.shapes.some(s => s.occurrences.some(o => o.field === field) || s.nested.some(n => n.occurrences.some(o => o.field === field))
    || [...s.hierarchies, ...s.nested.flatMap(n => n.hierarchies)].some(h => h.levels.includes(field)));
  if (!used) await b.store.update('remove-field', { field: { iri: field } });
}

const pathArgs = (path: Step[]) => {
  if (!path.length || path.length > 3) throw new Error('A path has one to three steps');
  const a: Record<string, { iri: string } | boolean> = {};
  path.forEach((s, i) => { a[`path${i + 1}`] = { iri: s.iri }; if (s.inverse) a[`inverse${i + 1}`] = true; });
  return a;
};

async function apply(b: Builder, tool: string, args: Record<string, unknown>): Promise<void> {
  if (!await b.store.update(tool, args as Parameters<typeof b.store.update>[1])) throw new Error('Not applied');
}

/** Feeds a field on a shape from any of two to four predicates, as one `sh:alternativePath` (`bind-field-alternatives`). */
export async function bindAlternatives(b: Builder, shape: string, field: string, predicates: string[], create?: FieldSpec): Promise<void> {
  if (predicates.length < 2 || predicates.length > 4) throw new Error('An alternative path has two to four predicates');
  if (create) await putField(b, field, create);
  await apply(b, 'bind-field-alternatives', { shape: { iri: shape }, field: { iri: field }, ...Object.fromEntries(predicates.map((p, i) => [`alternative${i + 1}`, { iri: p }])) });
}

/** Gives a shape or nested block a facet hierarchy of two to five level fields, named by `dimension` or unnamed (`put-hierarchy`). */
export async function putHierarchy(b: Builder, owner: string, levels: string[], dimension?: string): Promise<void> {
  if (levels.length < 2 || levels.length > 5) throw new Error('A hierarchy has two to five levels');
  await apply(b, 'put-hierarchy', { owner: { iri: owner }, dimension: dimension ? { iri: dimension } : undefined, ...Object.fromEntries(levels.map((l, i) => [`level${i + 1}`, { iri: l }])) });
}

/** Removes the hierarchy named `dimension` from a shape or block, or with no dimension its unnamed ones (`remove-hierarchy`). */
export async function removeHierarchy(b: Builder, owner: string, dimension?: string): Promise<void> {
  await apply(b, 'remove-hierarchy', { owner: { iri: owner }, dimension: dimension ? { iri: dimension } : undefined });
}

/** Adds a nested block to a shape, reaching child records by `joinPath` (`add-nested`). Returns the block's IRI. */
export async function addNested(b: Builder, shape: string, joinPath: Step[]): Promise<string> {
  const taken = new Set((await b.store.quads()).flatMap(q => [q.subject.value, q.object.value]));
  let iri = `${shape}:nested`;
  for (let i = 2; taken.has(iri); i++) iri = `${shape}:nested${i}`;
  await apply(b, 'add-nested', { shape: { iri: shape }, nested: { iri }, ...pathArgs(joinPath) });
  return iri;
}

/** Feeds a field from each child record of a nested block, by a path from the child (`bind-nested-field`). */
export async function bindNested(b: Builder, nested: string, path: Step[], field: string, create?: FieldSpec): Promise<void> {
  if (create) await putField(b, field, create);
  await apply(b, 'bind-nested-field', { nested: { iri: nested }, field: { iri: field }, ...pathArgs(path) });
}

/** Removes a field's occurrences from a nested block (`unbind-nested-field`), and the field when nothing uses it. */
export async function unbindNested(b: Builder, nested: string, field: string): Promise<void> {
  await apply(b, 'unbind-nested-field', { nested: { iri: nested }, field: { iri: field } });
  await dropUnused(b, field);
}

/** Removes a nested block with its join path, occurrences and unnamed hierarchies (`remove-nested`). */
export async function removeNested(b: Builder, nested: string): Promise<void> {
  await apply(b, 'remove-nested', { nested: { iri: nested } });
}

/** The reference index's IRI, name and fields: a lookup over controlled terms, as in the fork's demo configuration. */
export const REFERENCE = {
  name: 'reference',
  shape: 'urn:index:reference:shape:Concept',
};

const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
/** The label properties a term may have, the preferred one first. */
export const TERM_LABELS = [SKOS + 'prefLabel', RDFS_LABEL, SKOS + 'altLabel'];

/**
 * The reference index's fields, fed from the label properties the terms have (`labels`, in the
 * order of TERM_LABELS): all of them for the searched label, the first for the typeahead and the
 * exact label, and skos:inScheme for the scheme facet. A term can have several labels, so the
 * label fields are multi-valued.
 */
export function referenceFields(labels: string[]): { spec: FieldSpec; paths: string[] }[] {
  const have = TERM_LABELS.filter(l => labels.includes(l));
  const all = have.length ? have : [SKOS + 'prefLabel'];
  return [
    { spec: { name: 'termLabel', type: 'TextField', defaultSearch: true, multiValued: true }, paths: all },
    { spec: { name: 'termLabelPrefix', type: 'TextField', multiValued: true, analyzer: 'http://jena.apache.org/text#EdgeNGramAnalyzer' }, paths: [all[0]] },
    { spec: { name: 'termLabelExact', type: 'KeywordField', sortable: true }, paths: [all[0]] },
    { spec: { name: 'scheme', type: 'KeywordField', facetable: true, multiValued: true }, paths: [SKOS + 'inScheme'] },
  ];
}

/**
 * Makes the reference index, when the store has none: an index for skos:Concept with a label
 * field, a typeahead field, an exact-label field and a scheme facet (referenceFields), fed from the
 * label properties the terms have, added to the dataset's text:indexes beside the instance index.
 * Returns its IRI.
 */
export async function ensureReferenceIndex(b: Builder, labels: string[] = [SKOS + 'prefLabel']): Promise<string> {
  const quads = await b.store.quads();
  const have = indexesOf(quads).reference;
  if (have) return have.iri;
  const iri = generatedIndexIri(REFERENCE.name);
  const taken = new Set(quads.filter(q => q.predicate.value === IDX + 'fieldName').map(q => q.object.value));
  if (!await b.store.update('put-index', { index: { iri }, directory: generatedDirectories(REFERENCE.name).lucene, indexId: REFERENCE.name, storeValues: true })) throw new Error('Not applied');
  if (!await b.store.update('add-shape', { index: { iri }, shape: { iri: REFERENCE.shape }, targetClass: { iri: SKOS_CONCEPT } })) throw new Error('Not applied');
  for (const f of referenceFields(labels)) {
    let name = f.spec.name;
    for (let i = 2; taken.has(name); i++) name = `${f.spec.name}${i}`;
    taken.add(name);
    await putField(b, fieldIri(name), { ...f.spec, name });
    for (const p of f.paths) await bind(b, REFERENCE.shape, [{ iri: p, inverse: false }], fieldIri(name));
  }
  if (!await b.store.update('add-dataset-index', { index: { iri } })) throw new Error('Not applied');
  return iri;
}

/** Reads a configuration file and replaces the store with it, giving its indexes, shapes and fields IRIs where they are blank nodes. */
export async function importConfig(b: Builder, text: string): Promise<void> {
  const { parseQuads } = await import('@wrybill/core/n3');
  const quads = parseQuads(text, CONFIG_BASE, 'text/turtle');
  await b.store.replace(skolemize(quads));
  b.prefixes = { ...(quads.prefixes ?? {}) };
}

/** The whole configuration as Turtle, for `fuseki-server --config`. */
export const exportConfig = async (b: Builder): Promise<string> => configTurtle(await b.store.quads(), { ...DEFINITION_PREFIXES, ...b.prefixes });

/** A builder over a store in this thread, or over `store` when given, such as a DefinitionClient for a Web Worker. */
export async function newBuilder(bundle: ExportBundle, saved?: { nt: string; prefixes: Record<string, string> }, store?: DefinitionApi): Promise<Builder> {
  return { store: store ?? await DefinitionStore.create(bundle, saved?.nt ?? ''), prefixes: saved?.prefixes ?? {} };
}

/** A property whose values name a resource: its local name is label, prefLabel, altLabel, name or title. */
const LABEL_LIKE = /[#/](label|prefLabel|altLabel|name|title)$/i;

/**
 * An instance field of the same kind as the values at `path`, which another path already feeds: the
 * geometry field for geometry, or a text field fed by a label-like property for a label-like
 * property. Data often names things or places them by different properties on different classes,
 * and one field lets a search cover them all.
 */
export function fieldOfSameKind(def: IndexDefinition | undefined, path: Step[], type: string): Field | undefined {
  if (!def || !path.length || path.some(st => st.inverse)) return undefined;
  if (type === 'LatLonField') return def.fields.find(f => f.type === 'LatLonField');
  if (type !== 'TextField' || !LABEL_LIKE.test(path[path.length - 1].iri)) return undefined;
  const text = new Set(def.fields.filter(f => f.type === 'TextField').map(f => f.iri));
  const fed = def.shapes.flatMap(sh => sh.occurrences).find(o => !o.self && o.path.length > 0 && text.has(o.field) && LABEL_LIKE.test(o.path[o.path.length - 1].iri));
  return fed ? def.fields.find(f => f.iri === fed.field) : undefined;
}
