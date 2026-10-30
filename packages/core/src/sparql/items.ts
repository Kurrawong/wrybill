import { buildOntology } from '../owl.ts';
import { buildVocab } from '../parse.ts';
import { ALL_CONCEPTS } from '../tree.ts';
import type { Quad } from '../term.ts';
import type { Vocab } from '../types.ts';
import type { ViewResult } from '../view.ts';
import { loadOntology, loadScheme, loadUnschemed, loadView, prefixesFor, type Contents, type LoadOptions, type Runner } from './client.ts';

/**
 * One thing a source holds that wrybill can show, as the discover queries found it: a concept
 * scheme, an ontology, or the concepts in no scheme (id `ALL_CONCEPTS`), which a source shows
 * only when it has neither schemes nor ontologies.
 */
export interface Item {
  kind: 'scheme' | 'ontology' | 'unschemed';
  iri: string;
}

/** The unschemed-concepts item. */
export const UNSCHEMED: Item = { kind: 'unschemed', iri: ALL_CONCEPTS };

export const sameItem = (a: Item | undefined, b: Item | undefined) => !!a && !!b && a.kind === b.kind && a.iri === b.iri;

/** Whether `item` is one of the things in `contents`. The unschemed item is there when the source has no schemes or ontologies. */
export function holds(contents: Contents, item: Item): boolean {
  if (item.kind === 'scheme') return contents.schemes.some(s => s.iri === item.iri);
  if (item.kind === 'ontology') return contents.ontologies.some(o => o.iri === item.iri);
  return !contents.schemes.length && !contents.ontologies.length;
}

/** The item a source opens with: the first scheme, else the first ontology, else its concepts in no scheme. */
export function firstItem(contents: Contents): Item {
  if (contents.schemes.length) return { kind: 'scheme', iri: contents.schemes[0].iri };
  if (contents.ontologies.length) return { kind: 'ontology', iri: contents.ontologies[0].iri };
  return UNSCHEMED;
}

/** An item's triples, as its closure query returned them. */
export interface Loaded {
  item: Item;
  quads: Quad[];
  /** The resources the closure was about; absent for an ontology, which reads its whole graph. */
  focus?: string[];
  /** How to show a scheme loaded through a saved view. */
  view?: ViewResult;
}

/** Runs an item's closure query: through `query`, a saved view's SELECT, when one is given for a scheme. */
export async function loadItem(runner: Runner, item: Item, opts: LoadOptions & { query?: string } = {}): Promise<Loaded> {
  if (item.kind === 'ontology') return { item, quads: await loadOntology(runner, item.iri, opts.signal) };
  if (item.kind === 'unschemed') return { item, ...await loadUnschemed(runner, opts) };
  if (opts.query) return { item, ...await loadView(runner, item.iri, opts.query, opts) };
  return { item, ...await loadScheme(runner, item.iri, opts) };
}

/**
 * The prefixes to show a loaded item with: the well-known ones and the item's own namespace (see
 * `prefixesFor`), then the ones a source declares, such as a Turtle file's. A namespace the
 * source declares a prefix for keeps that prefix rather than the empty one.
 */
export function prefixesOf(loaded: Loaded, declared: Record<string, string> = {}): Record<string, string> {
  const derived = prefixesFor(loaded.item.iri, loaded.quads);
  if (derived[''] !== undefined && Object.values(declared).includes(derived[''])) delete derived[''];
  return { ...derived, ...declared };
}

/** A loaded item as a vocabulary in one label language: an ontology read as OWL, anything else as SKOS. */
export function vocabOf(loaded: Loaded, prefixes: Record<string, string>, lang: string): Vocab {
  return loaded.item.kind === 'ontology'
    ? buildOntology(loaded.quads, prefixes, lang)
    : buildVocab(loaded.quads, prefixes, lang, 'skos', loaded.focus);
}
