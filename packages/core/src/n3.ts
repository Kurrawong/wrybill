import { Parser } from 'n3';
import { ParseError, buildVocab } from './parse.ts';
import type { StyleId } from './style.ts';
import type { Quad } from './term.ts';
import type { Vocab } from './types.ts';

/**
 * Reading RDF text with n3. This module is the only one in core that imports n3, and core's
 * index does not export it: it is imported as `@wrybill/core/n3`, or loaded on demand, so a page
 * that reads data as SPARQL results never downloads a parser. See docs/architecture.md.
 */

/** Quads from a CONSTRUCT response, with the prefixes the response declared, such as the ones a luc:config result uses. */
export type ParsedQuads = Quad[] & { prefixes?: Record<string, string> };

/**
 * Parses Turtle or N-Triples, keeping the prefixes it declares on the result. n3 reads Turtle
 * without RDF-star or variables into the term types core uses.
 */
export function parseQuads(text: string, base?: string, format?: string): ParsedQuads {
  const prefixes: Record<string, string> = {};
  const quads = new Parser({ ...(base ? { baseIRI: base } : {}), ...(format ? { format } : {}) })
    .parse(text, null, (p, iri) => { prefixes[p] = typeof iri === 'string' ? iri : iri.value; }) as unknown as ParsedQuads;
  if (Object.keys(prefixes).length) quads.prefixes = prefixes;
  return quads;
}

export interface ParseOptions {
  /** Preferred label language. Defaults to 'en'. */
  lang?: string;
  baseIRI?: string;
  /** How to read the document: as a SKOS vocabulary, the default, or as an ontology. */
  style?: StyleId;
}

/**
 * A whole Turtle document as one vocabulary, for the `src` attribute of `<wrybill-canvas>` and
 * for tests. Every concept in the document is read; `buildTree` then chooses a scheme's members
 * with the rules in docs/model.md. The app reads documents through a SPARQL store instead, where
 * the queries in sparql/queries.ts choose what is read.
 */
export function parseTurtle(text: string, opts: ParseOptions = {}): Vocab {
  let quads: ParsedQuads;
  try {
    quads = parseQuads(text, opts.baseIRI);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const line = Number(msg.match(/line (\d+)/)?.[1]) || undefined;
    throw new ParseError(msg.replace(/\s*on line \d+\.?/, '').replace(/\.$/, ''), line);
  }
  return buildVocab(quads, quads.prefixes ?? {}, opts.lang ?? 'en', opts.style ?? 'skos');
}
