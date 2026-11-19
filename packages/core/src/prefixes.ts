/**
 * A registry of prefix mappings, on the pattern of sqlib's Prefix Manager: built-in mappings,
 * mappings read from documents, and mappings a person adds, each with an on/off switch and the
 * source it came from. This module holds the rules; the app keeps the registry in the browser.
 *
 * Conflicts resolve as sqlib resolves them. Two mappings with the same prefix and namespace are
 * one. When two mappings share a prefix, the one with the longest namespace has it. When a
 * namespace has several prefixes, a built-in mapping keeps it, else the first added.
 */

export type PrefixSource = 'default' | 'data' | 'user';

export interface PrefixMapping {
  prefix: string;
  namespace: string;
  enabled: boolean;
  source: PrefixSource;
  /** For a mapping read from a document: which one, such as "config.ttl" or a URL. */
  from?: string;
}

export const DEFAULT_PREFIXES: Record<string, string> = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  sh: 'http://www.w3.org/ns/shacl#',
  dcterms: 'http://purl.org/dc/terms/',
  schema: 'https://schema.org/',
  geo: 'http://www.opengis.net/ont/geosparql#',
  prov: 'http://www.w3.org/ns/prov#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  text: 'http://jena.apache.org/text#',
  idx: 'urn:jena:lucene:index#',
  field: 'urn:jena:lucene:field#',
  fuseki: 'http://jena.apache.org/fuseki#',
  ja: 'http://jena.hpl.hp.com/2005/11/Assembler#',
  tdb2: 'http://jena.apache.org/2016/tdb#',
};

const PREFIX_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** A namespace as stored: one that ends in neither `/` nor `#` and has a `/` or `.` gets a `/`, as sqlib does. */
export function normaliseNamespace(ns: string): string {
  const t = ns.trim();
  return /[/#]$/.test(t) || !/[/.]/.test(t) ? t : `${t}/`;
}

/** Whether a mapping can be registered: a prefix name and an absolute IRI. */
export const validMapping = (prefix: string, namespace: string): boolean =>
  PREFIX_NAME.test(prefix) && /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/.test(namespace);

export const defaultMappings = (): PrefixMapping[] =>
  Object.entries(DEFAULT_PREFIXES).map(([prefix, namespace]) => ({ prefix, namespace, enabled: true, source: 'default' }));

/**
 * Adds mappings that are not there yet, by prefix and namespace together; returns the registry,
 * changed or not. Invalid mappings and the empty prefix are left out.
 */
export function addMappings(registry: PrefixMapping[], add: PrefixMapping[]): PrefixMapping[] {
  const out = [...registry];
  for (const m of add) {
    const namespace = normaliseNamespace(m.namespace);
    if (!validMapping(m.prefix, namespace)) continue;
    if (out.some(x => x.prefix === m.prefix && x.namespace === namespace)) continue;
    out.push({ ...m, namespace });
  }
  return out;
}

/** The mappings in force after the conflict rules, as prefix → namespace. */
export function effectivePrefixes(registry: PrefixMapping[]): Record<string, string> {
  const on = registry.filter(m => m.enabled);
  // A namespace keeps one prefix: a built-in one, else the first added.
  const byNs = new Map<string, PrefixMapping>();
  for (const m of on) {
    const had = byNs.get(m.namespace);
    if (!had || (had.source !== 'default' && m.source === 'default')) byNs.set(m.namespace, m);
  }
  // A prefix goes to its longest namespace.
  const out: Record<string, string> = {};
  for (const m of byNs.values()) if (!out[m.prefix] || m.namespace.length > out[m.prefix].length) out[m.prefix] = m.namespace;
  return out;
}

/** The mappings that conflict with another one: same prefix, other namespace, or the reverse. */
export function conflicts(registry: PrefixMapping[]): PrefixMapping[] {
  const on = registry.filter(m => m.enabled);
  return on.filter(m => on.some(o => o !== m && ((o.prefix === m.prefix) !== (o.namespace === m.namespace))));
}

const LOCAL = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** An IRI as `prefix:local` with the longest matching namespace, or undefined when none fits. */
export function abbreviate(iri: string, prefixes: Record<string, string>): string | undefined {
  let best: [string, string] | undefined;
  for (const [p, ns] of Object.entries(prefixes)) {
    if (!iri.startsWith(ns) || iri.length === ns.length) continue;
    const local = iri.slice(ns.length);
    if (!LOCAL.test(local) || local.endsWith('.')) continue;
    if (!best || ns.length > best[1].length) best = [p, ns];
  }
  return best ? `${best[0]}:${iri.slice(best[1].length)}` : undefined;
}

/** A prefixed name as its IRI when the prefix is known, else undefined. */
export function expand(name: string, prefixes: Record<string, string>): string | undefined {
  const m = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/.exec(name.trim());
  return m && prefixes[m[1]] !== undefined && !name.includes('://') ? prefixes[m[1]] + m[2] : undefined;
}
