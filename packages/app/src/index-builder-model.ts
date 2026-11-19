import { CONFIG_BASE, DefinitionStore, configTurtle, skolemize, type DefinitionApi, type ExportBundle, type FieldSuggestion, type Quad } from '@wrybill/core';
import { DEFINITION_PREFIXES, IDX, generatedDirectories, generatedIndexIri, indexSlug, readDefinition, type IndexDefinition, type Step } from './index-definition.ts';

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

/** The index the store holds: the first `text:TextIndexShacl`, or undefined. */
export function currentIndex(quads: Quad[]): string | undefined {
  return quads.find(q => q.predicate.value === 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type' && q.object.value === TEXT_NS + 'TextIndexShacl')?.subject.value;
}

export const definitionOf = (quads: Quad[]): IndexDefinition | undefined => {
  const iri = currentIndex(quads);
  return iri ? readDefinition(quads, iri) : undefined;
};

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

/** Removes every occurrence of the field on the shape (`unbind-field`), and the field too when no shape uses it any more. */
export async function unbind(b: Builder, shape: string, field: string): Promise<void> {
  await b.store.update('unbind-field', { shape: { iri: shape }, field: { iri: field } });
  const d = await definition(b);
  if (d && !d.shapes.some(s => s.occurrences.some(o => o.field === field))) await b.store.update('remove-field', { field: { iri: field } });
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
