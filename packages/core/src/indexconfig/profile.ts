import type { Row } from '../term.ts';

/**
 * A property's profile over a sample of a class's instances, read from a row of
 * `wrybill-profile-properties` or `wrybill-profile-next`, and the field type suggested from it.
 */

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const GEO_WKT = 'http://www.opengis.net/ont/geosparql#wktLiteral';

export interface ValueProfile {
  property: string;
  /** Sampled resources that have the property. */
  subjects: number;
  values: number;
  distinct: number;
  iris: number;
  literals: number;
  blanks: number;
  /** Mean length of the literal values, 0 when there are none. */
  meanLength: number;
  maxLength: number;
  /** Literal values that contain a space, and that contain a digit. */
  withSpaces: number;
  withDigits: number;
  /** Values that are controlled terms: SKOS concepts, or in a concept scheme. */
  terms: number;
  /** Datatype IRIs of the literal values. */
  datatypes: string[];
  /** Up to three distinct values, as text, IRIs as they are. */
  samples: string[];
}

const num = (r: Row, k: string) => Number(r[k]?.value ?? 0) || 0;

export function readProfile(r: Row): ValueProfile {
  const literals = num(r, 'literals');
  const samples: string[] = [];
  for (const k of ['sample1', 'sample2', 'sample3']) {
    const v = r[k]?.value;
    if (v !== undefined && r[k]?.type !== 'bnode' && !samples.includes(v)) samples.push(v);
  }
  return {
    property: r.p?.value ?? '',
    subjects: num(r, 'subjects'), values: num(r, 'values'), distinct: num(r, 'distinct'),
    iris: num(r, 'iris'), literals, blanks: num(r, 'blanks'),
    meanLength: literals ? num(r, 'totalLength') / literals : 0,
    maxLength: num(r, 'maxLength'),
    withSpaces: num(r, 'withSpaces'), withDigits: num(r, 'withDigits'), terms: num(r, 'terms'),
    datatypes: (r.datatypes?.value ?? '').split(/\s+/).filter(Boolean).sort(),
    samples,
  };
}

/** The local name of an `idx:` field type, as `put-field` takes it after the namespace. */
export type IndexFieldType = 'TextField' | 'KeywordField' | 'IntField' | 'LongField' | 'DoubleField' | 'TemporalField' | 'LatLonField';

export interface FieldSuggestion {
  type: IndexFieldType;
  facetable?: boolean;
  sortable?: boolean;
  /** Stored, so luc:match can show the matched value (idx:stored; absent means not stored). */
  stored?: boolean;
  /** Some sampled resources have more than one value; without it the fork indexes only the first. */
  multiValued?: boolean;
  /** Searched when a query names no field (`idx:defaultSearch`). */
  defaultSearch?: boolean;
  /** An analyzer class IRI, such as text:EdgeNGramAnalyzer. */
  analyzer?: string;
  /** Why, in a few words, for a tooltip. */
  reason: string;
}

/**
 * The rules suggestField applies, in order, as the page lists them: what the sampled values are,
 * and what is suggested. The first that matches wins. Keep in step with suggestType.
 */
export const SUGGESTION_RULES: { reason: string; when: string; gives: string }[] = [
  { reason: 'IRI values', when: 'More IRIs and blank nodes than literals', gives: 'Keyword, facet' },
  { reason: 'WKT geometry', when: 'All geo:wktLiteral', gives: 'Latitude and longitude' },
  { reason: 'Dates', when: 'All dates (xsd:date, xsd:dateTime, xsd:gYear …)', gives: 'Date and time, sort, literal metadata' },
  { reason: 'Integers', when: 'All integers', gives: 'Long, sort' },
  { reason: 'Decimal numbers', when: 'Integers and decimals', gives: 'Double, sort' },
  { reason: 'Few distinct values', when: "At most 30 distinct values, some repeated", gives: 'Keyword, facet' },
  { reason: 'Identifier-like', when: 'Mostly no spaces, a digit in half, 30 characters or fewer, nearly all distinct', gives: 'Text with edge n-grams' },
  { reason: 'Long text', when: 'Over 40 characters on average', gives: 'Text, default search' },
  { reason: 'Short text', when: 'Anything else', gives: 'Text, default search' },
  { reason: 'Several values', when: 'More values than resources, at the last step or one before it', gives: 'Also multi-valued' },
  { reason: 'Same path', when: 'Another class feeds a field from the same path', gives: 'That field' },
];

export const EDGE_NGRAM = 'http://jena.apache.org/text#EdgeNGramAnalyzer';

const INTEGERS = ['integer', 'int', 'long', 'short', 'byte', 'nonNegativeInteger', 'positiveInteger', 'negativeInteger', 'nonPositiveInteger',
  'unsignedInt', 'unsignedLong', 'unsignedShort', 'unsignedByte'].map(t => XSD + t);
const DECIMALS = ['decimal', 'double', 'float'].map(t => XSD + t);
const TEMPORAL = ['date', 'dateTime', 'dateTimeStamp', 'gYear', 'gYearMonth'].map(t => XSD + t);

/** Distinct values at or below which strings are offered as a facet. */
export const FEW_DISTINCT = 30;

/**
 * The field type the profile suggests, first rule that matches: IRIs as a facetable keyword,
 * WKT as a point, dates, integers and decimals by datatype, few distinct strings as a facetable
 * keyword, identifier-like strings as text with edge n-grams, long strings and other strings as
 * text, searched by default. A property with more values than resources is also multi-valued. docs/index-builder.md in jena-lucene-demo lists the rules and their reasons.
 */
export function suggestField(p: ValueProfile): FieldSuggestion {
  const s = suggestType(p);
  return p.values > p.subjects ? { ...s, multiValued: true } : s;
}

function suggestType(p: ValueProfile): FieldSuggestion {
  if (p.iris + p.blanks > p.literals) return { type: 'KeywordField', facetable: true, reason: 'IRI values' };
  const all = (types: string[]) => p.datatypes.length > 0 && p.datatypes.every(d => types.includes(d));
  if (all([GEO_WKT])) return { type: 'LatLonField', reason: 'WKT geometry' };
  if (all(TEMPORAL)) return { type: 'TemporalField', sortable: true, reason: 'Dates' };
  if (all(INTEGERS)) return { type: 'LongField', sortable: true, reason: 'Integers' };
  if (all([...INTEGERS, ...DECIMALS])) return { type: 'DoubleField', sortable: true, reason: 'Decimal numbers' };
  if (p.distinct <= FEW_DISTINCT && p.distinct < p.values) return { type: 'KeywordField', facetable: true, reason: 'Few distinct values' };
  if (p.withSpaces * 5 <= p.literals && p.withDigits * 2 >= p.literals && p.meanLength <= 30 && p.distinct * 10 >= p.values * 9) {
    return { type: 'TextField', analyzer: EDGE_NGRAM, reason: 'Identifier-like' };
  }
  // Searched text is stored, so a result can show which value matched.
  if (p.meanLength > 40) return { type: 'TextField', defaultSearch: true, stored: true, reason: 'Long text' };
  return { type: 'TextField', defaultSearch: true, stored: true, reason: 'Short text' };
}

/**
 * A field name from the local names of a path's property IRIs, in the camel case the fork's
 * examples use (`label`, `authoredByName`), made unique among `taken` by a number: `label2`.
 */
export function fieldNameFor(path: string | string[], taken: Iterable<string>): string {
  const words = (Array.isArray(path) ? path : [path])
    .flatMap(iri => (iri.replace(/[/#]+$/, '').split(/[/#:]/).pop() ?? '').split(/[^A-Za-z0-9]+/))
    .filter(Boolean);
  let base = words.map((w, i) => (i === 0 ? w[0].toLowerCase() + w.slice(1) : w[0].toUpperCase() + w.slice(1))).join('') || 'field';
  if (/^[0-9]/.test(base)) base = `f${base}`;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}
