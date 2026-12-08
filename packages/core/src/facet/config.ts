import { Parser, Store, type Term } from 'n3';
import type { Quad } from '../term.ts';
import { literals } from '../sparql/params.ts';
import type { QueryCall } from '../sparql/client.ts';

/**
 * Reads jena-facet (fuseki-lucene-shacl) index configurations. An index's configuration comes
 * from the query endpoint itself, with luc:config (see `lucConfigQuery`), or from a server
 * configuration file in Turtle, which also names the Fuseki services (see `parseFacetConfig`).
 *
 * Only what a search form needs is read: fields, nested blocks and facet hierarchies.
 *
 * This module imports n3, for its Store and its Turtle parser. Only the Lucene page uses it, and
 * the app loads that page on demand, so n3 is not part of the app's first download.
 */

export const IDX = 'urn:jena:lucene:index#';
const TEXT = 'http://jena.apache.org/text#';
const FUSEKI = 'http://jena.apache.org/fuseki#';
const SH = 'http://www.w3.org/ns/shacl#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

export type FieldType = 'TEXT' | 'KEYWORD' | 'INT' | 'LONG' | 'DOUBLE' | 'TEMPORAL' | 'LATLON';

export interface IndexField {
  iri: string;
  name: string;
  type: FieldType;
  stored: boolean;
  indexed: boolean;
  facetable: boolean;
  sortable: boolean;
  multiValued: boolean;
  defaultSearch: boolean;
  /**
   * Set when the field's analyzer is text:EdgeNGramAnalyzer: "value" matches the start of the
   * whole value, "word" the start of any word in it (text:tokenized true).
   */
  prefix?: 'value' | 'word';
  /** Predicates of the occurrences that use this field with a plain one-step sh:path. */
  predicates: string[];
  /**
   * Every occurrence's path from the indexed entity to the field's values, as a SPARQL property
   * path. A nested occurrence's path starts with its block's idx:joinPath.
   */
  paths: string[];
  /** True when the field is only used inside idx:nested child documents. */
  nested: boolean;
  /** The id of the first idx:nested block that uses the field. */
  nestedIn?: string;
}

/**
 * An idx:nested block: child records (one per identifier, attribution and so on) whose fields
 * a filter must match together on one record, when its clauses sit in one CQL subtree.
 */
export interface NestedBlock {
  id: string;
  /** idx:nestedName, or the local name of a one-predicate idx:joinPath. */
  name: string;
  /** The idx:joinPath predicate, when it is a single one. */
  joinPredicate?: string;
  fields: string[];
}

/** An idx:facetHierarchy: luc:facet counts its levels as one dimension, drilled down with `=` on a level. */
export interface FacetHierarchy {
  /** The name luc:facet takes: the hierarchy's IRI, or its levels' field names joined with "_". */
  dimension: string;
  /** Field IRIs, top level first. */
  levels: string[];
  /** The nested block it belongs to, when it is declared on one. */
  nestedIn?: string;
}

export interface TextIndexConfig {
  iri: string;
  /** The selector for luc:query and luc:facet: text:indexId, or the resource's local name. */
  id: string;
  targetClasses: string[];
  fields: IndexField[];
  nested: NestedBlock[];
  hierarchies: FacetHierarchy[];
  /**
   * Each shape's paths, by field: an entity of one of `classes` gets the field's values through
   * `paths`. A field's `paths` merge every shape's, so they can reach values a shape leaves out.
   */
  shapePaths?: { classes: string[]; field: string; paths: string[] }[];
}

export interface ServiceConfig {
  name: string;
  /** Endpoint names of query operations, such as "sparql" or "query". */
  queryEndpoints: string[];
  indexes: TextIndexConfig[];
}

export interface FacetServerConfig {
  services: ServiceConfig[];
}

const TYPES: Record<string, FieldType> = {
  TextField: 'TEXT', KeywordField: 'KEYWORD', IntField: 'INT', LongField: 'LONG', DoubleField: 'DOUBLE',
  TemporalField: 'TEMPORAL', DateField: 'TEMPORAL', DateTimeField: 'TEMPORAL', LatLonField: 'LATLON',
};

const localName = (iri: string) => iri.replace(/^.*[#/:]/, '');

/** Index readers over one configuration graph. */
function reader(store: Store) {
  const lists = store.extractLists({ remove: false }) as Record<string, Term[]>;
  const objs = (s: Term, p: string) => store.getObjects(s, p, null);
  const one = (s: Term, p: string) => objs(s, p)[0];
  const bool = (s: Term, p: string, fallback: boolean) => {
    const o = one(s, IDX + p);
    return o ? o.value === 'true' || o.value === '1' : fallback;
  };
  // An object that is an RDF list is read as its members; any other object is one member.
  const members = (s: Term, p: string): Term[] => objs(s, p).flatMap(o => lists[o.value] ?? [o]);
  const isA = (s: Term, cls: string) => store.has({ subject: s, predicate: { termType: 'NamedNode', value: RDF_TYPE }, object: { termType: 'NamedNode', value: cls } } as never);

  /** A SHACL path as a SPARQL property path, or undefined for a form this does not read. */
  const sparqlPath = (t: Term): string | undefined => {
    if (t.termType === 'NamedNode') return `<${t.value}>`;
    const list = lists[t.value];
    if (list) {
      const parts = list.map(sparqlPath);
      return parts.every(Boolean) ? `(${parts.join('/')})` : undefined;
    }
    const unary: [string, (x: string) => string][] = [
      ['inversePath', x => `^${x}`], ['zeroOrMorePath', x => `${x}*`], ['oneOrMorePath', x => `${x}+`], ['zeroOrOnePath', x => `${x}?`],
    ];
    for (const [p, wrap] of unary) {
      const o = one(t, SH + p);
      if (o) { const x = sparqlPath(o); return x && `(${wrap(x)})`; }
    }
    const alt = one(t, SH + 'alternativePath');
    const options = alt && lists[alt.value]?.map(sparqlPath);
    return options?.every(Boolean) ? `(${options.join('|')})` : undefined;
  };

  const fields = new Map<string, IndexField>();
  const field = (f: Term): IndexField => {
    let out = fields.get(f.value);
    if (out) return out;
    const analyzer = one(f, IDX + 'analyzer');
    let prefix: IndexField['prefix'];
    if (analyzer && isA(analyzer, TEXT + 'EdgeNGramAnalyzer')) prefix = one(analyzer, TEXT + 'tokenized')?.value === 'true' ? 'word' : 'value';
    out = {
      iri: f.value,
      name: one(f, IDX + 'fieldName')?.value ?? localName(f.value),
      type: TYPES[localName(one(f, IDX + 'fieldType')?.value ?? 'TextField')] ?? 'TEXT',
      stored: bool(f, 'stored', true),
      indexed: bool(f, 'indexed', true),
      facetable: bool(f, 'facetable', false),
      sortable: bool(f, 'sortable', false),
      multiValued: bool(f, 'multiValued', false),
      defaultSearch: bool(f, 'defaultSearch', false),
      prefix,
      predicates: [],
      paths: [],
      nested: true,
    };
    fields.set(f.value, out);
    return out;
  };

  const readIndex = (ix: Term): TextIndexConfig => {
    const used = new Map<string, IndexField>();
    const targetClasses = new Set<string>();
    const blocks = new Map<string, NestedBlock>();
    const hierarchies = new Map<string, FacetHierarchy>();
    const hierarchy = (h: Term, nestedIn?: string) => {
      // A bare list of levels, or a named hierarchy whose idx:levels is the list.
      const named = !lists[h.value];
      const levels = (named ? members(h, IDX + 'levels') : lists[h.value]).map(l => field(l));
      if (!levels.length) return;
      const dimension = named ? h.value : levels.map(l => l.name).join('_');
      if (!hierarchies.has(dimension)) hierarchies.set(dimension, { dimension, levels: levels.map(l => l.iri), ...(nestedIn ? { nestedIn } : {}) });
    };
    const shapePaths: NonNullable<TextIndexConfig['shapePaths']> = [];
    let shapeClasses: string[] = [];
    const occurrence = (occ: Term, nested: boolean, join?: string, block?: NestedBlock) => {
      const f = one(occ, IDX + 'field');
      if (!f) return;
      const fd = field(f);
      if (!nested) fd.nested = false;
      if (block) { fd.nestedIn ??= block.id; if (!block.fields.includes(fd.iri)) block.fields.push(fd.iri); }
      const path = one(occ, SH + 'path');
      if (path?.termType === 'NamedNode' && !fd.predicates.includes(path.value)) fd.predicates.push(path.value);
      const sparql = path && sparqlPath(path);
      const full = sparql && (join ? `${join}/${sparql}` : sparql);
      if (full && !fd.paths.includes(full)) fd.paths.push(full);
      if (full) {
        const entry = shapePaths.find(e => e.field === fd.iri && e.classes === shapeClasses);
        if (!entry) shapePaths.push({ classes: shapeClasses, field: fd.iri, paths: [full] });
        else if (!entry.paths.includes(full)) entry.paths.push(full);
      }
      used.set(fd.iri, fd);
    };
    for (const shape of members(ix, TEXT + 'shapes')) {
      shapeClasses = objs(shape, SH + 'targetClass').map(c => c.value);
      for (const c of shapeClasses) targetClasses.add(c);
      for (const occ of objs(shape, SH + 'property')) occurrence(occ, false);
      for (const h of objs(shape, IDX + 'facetHierarchy')) hierarchy(h);
      for (const n of objs(shape, IDX + 'nested')) {
        const jp = one(n, IDX + 'joinPath');
        const join = jp && sparqlPath(jp);
        const nestedName = one(n, IDX + 'nestedName')?.value;
        // Blocks with the same name or join path in different shapes are one block.
        const id = nestedName ?? join ?? `nested${blocks.size + 1}`;
        let block = blocks.get(id);
        if (!block) {
          const joinPredicate = jp?.termType === 'NamedNode' ? jp.value : undefined;
          blocks.set(id, (block = { id, name: nestedName ?? (joinPredicate ? localName(joinPredicate) : id), ...(joinPredicate ? { joinPredicate } : {}), fields: [] }));
        }
        for (const occ of objs(n, IDX + 'property')) occurrence(occ, true, join, block);
        for (const h of objs(n, IDX + 'facetHierarchy')) hierarchy(h, id);
      }
    }
    return { iri: ix.value, id: one(ix, TEXT + 'indexId')?.value ?? localName(ix.value), targetClasses: [...targetClasses], fields: [...used.values()], nested: [...blocks.values()], hierarchies: [...hierarchies.values()], shapePaths };
  };

  return { objs, one, members, isA, readIndex };
}

/** The luc:config query for one index: its configuration as written, as triples. */
export function lucConfigQuery(selector: string): QueryCall {
  return { name: 'wrybill-lucene-config', params: { tables: literals({ selector }) } };
}

/**
 * One index from the result of `lucConfigQuery`: the resource whose text:indexId is the
 * selector, or else the only text:TextIndexShacl. Undefined when the triples hold neither.
 */
export function indexFromLucConfig(quads: Quad[], selector: string): TextIndexConfig | undefined {
  // n3's Store reads core's quads: they have the RDF/JS shape it indexes by.
  const store = new Store(quads as never);
  const r = reader(store);
  const byId = store.getSubjects(TEXT + 'indexId', null, null).find(s => r.one(s, TEXT + 'indexId')?.value === selector);
  const typed = store.getSubjects(RDF_TYPE, TEXT + 'TextIndexShacl', null);
  const ix = byId ?? (typed.length === 1 ? typed[0] : undefined);
  return ix ? { ...r.readIndex(ix), id: selector } : undefined;
}

/** Every Fuseki service in a server configuration file, with the indexes behind each. */
export function parseFacetConfig(turtle: string): FacetServerConfig {
  const store = new Store(new Parser().parse(turtle));
  const { objs, one, members, isA, readIndex } = reader(store);

  /**
   * The text dataset behind a service. A service's dataset can wrap it, as a GeoSPARQL dataset
   * does with geosparql:dataset, so any property named "dataset" is followed until a resource
   * with text:indexes is found. text:dataset is not followed: it leads to the base dataset.
   */
  const textDataset = (svc: Term): Term | undefined => {
    const seen = new Set<string>();
    const queue = objs(svc, FUSEKI + 'dataset');
    while (queue.length) {
      const d = queue.shift()!;
      if (seen.has(d.value)) continue;
      seen.add(d.value);
      if (objs(d, TEXT + 'indexes').length) return d;
      for (const q of store.getQuads(d, null, null, null)) {
        if (q.predicate.value !== TEXT + 'dataset' && localName(q.predicate.value) === 'dataset') queue.push(q.object);
      }
    }
    return undefined;
  };

  const services: ServiceConfig[] = [];
  for (const svc of store.getSubjects(RDF_TYPE, FUSEKI + 'Service', null)) {
    const name = one(svc, FUSEKI + 'name')?.value;
    if (!name) continue;
    const queryEndpoints = [
      ...objs(svc, FUSEKI + 'endpoint')
        .filter(ep => one(ep, FUSEKI + 'operation')?.value === FUSEKI + 'query')
        .map(ep => one(ep, FUSEKI + 'name')?.value ?? ''),
      // The older form: fuseki:serviceQuery "sparql".
      ...objs(svc, FUSEKI + 'serviceQuery').map(o => o.value),
    ];
    const ds = textDataset(svc);
    const indexes = ds ? members(ds, TEXT + 'indexes').filter(ix => isA(ix, TEXT + 'TextIndexShacl')).map(readIndex) : [];
    services.push({ name: name.replace(/^\//, ''), queryEndpoints, indexes });
  }
  return { services };
}

/**
 * The service a SPARQL endpoint URL belongs to: the one whose name is the URL's first path
 * segment after the server root, such as "samples" in http://host:3030/samples/sparql. When no
 * name matches and only one service has text indexes, that one.
 */
export function serviceFor(config: FacetServerConfig, endpoint: string): ServiceConfig | undefined {
  let segments: string[] = [];
  try { segments = new URL(endpoint).pathname.split('/').filter(Boolean); } catch { /* not a URL */ }
  const byName = config.services.find(s => segments.includes(s.name) && s.indexes.length);
  if (byName) return byName;
  const indexed = config.services.filter(s => s.indexes.length);
  return indexed.length === 1 ? indexed[0] : undefined;
}

const LABEL_PREDICATES = [
  'http://www.w3.org/2000/01/rdf-schema#label', 'http://www.w3.org/2004/02/skos/core#prefLabel', 'http://www.w3.org/2004/02/skos/core#altLabel',
  'http://purl.org/dc/terms/title', 'https://schema.org/name', 'http://schema.org/name',
];

/**
 * True when every path of a field ends in a label property, so the field holds labels rather
 * than the IRIs they belong to: ex:hadRole/rdfs:label indexes "Reviewer", not ex:Reviewer.
 * A term list or lookup whose values are IRIs then has to match such a field by label.
 */
export function holdsLabels(f: IndexField): boolean {
  return f.paths.length > 0 && f.paths.every(p => LABEL_PREDICATES.some(l => p.replace(/\)+$/, '').endsWith(`<${l}>`)));
}

/** Figures for one field from luc:stats. A TEXT or KEYWORD field has terms and tokens; any other type has points. */
export interface FieldStats {
  /** Documents with a value in the field. Inside an idx:nested block, child records, not entities. */
  documents: number;
  /** Distinct terms; for a KEYWORD field, distinct values. */
  terms?: number;
  /** Terms indexed, counting repeats. */
  tokens?: number;
  points?: number;
}

/** What luc:stats reports about one index's Lucene contents. */
export interface IndexStats {
  entities: number;
  /** Live Lucene documents, including idx:nested child documents. */
  documents: number;
  deleted: number;
  segments: number;
  /** Size of the main index's segment files, without the taxonomy index. */
  bytes: number;
  /** Per field IRI. */
  fields: Map<string, FieldStats>;
}

/** The luc:stats query for one index: figures about its contents, as triples. Not gated by text:exposeConfig. */
export function lucStatsQuery(selector: string): QueryCall {
  return { name: 'wrybill-lucene-stats', params: { tables: literals({ selector }) } };
}

/**
 * The result of `lucStatsQuery`. The index resource is the subject with luc:entityCount; every
 * other subject is a field IRI. Undefined when no subject has luc:entityCount.
 */
export function parseLucStats(quads: Quad[]): IndexStats | undefined {
  const bySubject = new Map<string, Map<string, number>>();
  for (const q of quads) {
    const p = q.predicate.value;
    if (!p.startsWith(IDX)) continue;
    const n = Number(q.object.value);
    if (!Number.isFinite(n)) continue;
    let m = bySubject.get(q.subject.value);
    if (!m) bySubject.set(q.subject.value, (m = new Map()));
    m.set(p.slice(IDX.length), n);
  }
  const index = [...bySubject].find(([, m]) => m.has('entityCount'));
  if (!index) return undefined;
  const [indexNode, ix] = index;
  const fields = new Map<string, FieldStats>();
  for (const [s, m] of bySubject) {
    if (s === indexNode) continue;
    fields.set(s, {
      documents: m.get('documentCount') ?? 0,
      ...(m.has('termCount') ? { terms: m.get('termCount') } : {}),
      ...(m.has('tokenCount') ? { tokens: m.get('tokenCount') } : {}),
      ...(m.has('pointCount') ? { points: m.get('pointCount') } : {}),
    });
  }
  return {
    entities: ix.get('entityCount') ?? 0,
    documents: ix.get('documentCount') ?? 0,
    deleted: ix.get('deletedDocumentCount') ?? 0,
    segments: ix.get('segmentCount') ?? 0,
    bytes: ix.get('sizeInBytes') ?? 0,
    fields,
  };
}
