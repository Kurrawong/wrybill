// Writes queries.json: the birds search page's SPARQL, for the SPARQL scope of the Search page.
//
// Run: node demo/birds/search/queries.mjs
//
// Each query is fixed text, stored as written, and every value a search sends is a parameter.
// A filter is one VALUES clause whose only row is UNDEF and one FILTER that is true while that
// variable is unbound:
//
//   VALUES ?habitat { UNDEF }
//   FILTER(!BOUND(?habitat) || EXISTS { ?entity bird:effectiveHabitat ?habitat })
//
// With no argument the filter is off. Each ticked value is one row, so values of one list are
// OR'd, and the filters of different lists are AND'd. One query counts every list; a list with
// a selection is counted again on its own, without its own argument, so its other values keep
// their counts. This script only assembles the text from shared parts; the
// page never builds query text.

import { writeFileSync } from 'node:fs';

const F = 'https://example.org/birds/index/field#';
const PREFIXES = `PREFIX bird: <https://example.org/birds/def/>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX dwc: <http://rs.tdwg.org/dwc/terms/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>`;

// Paths from an entity of any of the five classes.
const COUNTRY = '(bird:country|bird:site/bird:country|bird:bandedAt/bird:country)';
const SPECIES_TAXON = '(skos:broader|bird:species/skos:broader)';
const LABEL = '(skos:prefLabel|skos:altLabel|skos:hiddenLabel|rdfs:label|bird:species/skos:prefLabel|bird:bird/bird:species/skos:prefLabel)';
const TEXT = '(bird:account|bird:rangeText|dcterms:description|bird:note)';

const ENTITIES = `  VALUES ?class { bird:Species bird:Occurrence bird:Site bird:Resighting bird:BandedBird }
  ?entity a ?class .`;

// What the search box searches, by the field picked beside it (?in), as the Lucene index has it:
// with none, the labels and texts; labelPrefix, the start of a word of an entity's own label; sightingNote, the
// notes of a banded bird's resightings, whole or by the start of a word; bandColours, a banded
// bird's band description. ?pattern is the text as a regular expression (textPattern in
// sparql-search.ts): whole words, with * and ? as wildcards, several words as a phrase. A prefix
// field matches ?text after a space instead, the start of any word.
const NOTE = '^bird:bird/bird:note';
// labelPrefix is on species and concepts only, from their own labels: an occurrence's or a banded
// bird's species name is not in it.
const OWN_LABEL = '(skos:prefLabel|skos:altLabel|skos:hiddenLabel)';
const WORD_START = `CONTAINS(CONCAT(" ", LCASE(STR(?t))), CONCAT(" ", LCASE(?text)))`;
// ?part, a word of the text, is tested first: a pattern given as a variable is compiled for each
// value REGEX tests, so a value without ?part skips that.
const HAS_TEXT = `IF(CONTAINS(LCASE(STR(?t)), ?part), REGEX(STR(?t), ?pattern, "i"), false)`;
/** Each field the search box can search: its path and how the text matches. */
const SEARCH_IN = [
  [undefined, `${LABEL}|${TEXT}`, HAS_TEXT],
  ['labelPrefix', OWN_LABEL, WORD_START],
  ['sightingNote', NOTE, HAS_TEXT],
  ['sightingNotePrefix', NOTE, WORD_START],
  ['bandColours', 'rdfs:comment', HAS_TEXT],
];
const searchTest = ([f, , test]) => (f ? `?in = <${F}${f}> && ${test}` : `!BOUND(?in) && ${test}`);

/** Every filter of the birds page; `own` is the facet's own, which its counts still take. */
const FILTERS = `  VALUES ?text { UNDEF }
  VALUES ?pattern { UNDEF }
  VALUES ?part { UNDEF }
  VALUES ?in { UNDEF }
  FILTER((!BOUND(?text) && !BOUND(?pattern)) || EXISTS {
${SEARCH_IN.map(s => `    { ?entity ${s[1]} ?t . FILTER(${searchTest(s)}) }`).join('\n    UNION\n')}
  })
  VALUES ?place { UNDEF }
  FILTER(!BOUND(?place) || EXISTS { ?entity ${COUNTRY}/skos:broader* ?place })
  VALUES ?taxon { UNDEF }
  FILTER(!BOUND(?taxon) || EXISTS { ?entity ${SPECIES_TAXON}/skos:broader* ?taxon })
  VALUES ?habitat { UNDEF }
  FILTER(!BOUND(?habitat) || EXISTS { ?entity bird:effectiveHabitat ?habitat })
  VALUES ?redList { UNDEF }
  FILTER(!BOUND(?redList) || EXISTS { ?entity bird:redListCategory ?redList })
  VALUES ?migration { UNDEF }
  FILTER(!BOUND(?migration) || EXISTS { ?entity bird:migration ?migration })
  VALUES ?trophicNiche { UNDEF }
  FILTER(!BOUND(?trophicNiche) || EXISTS { ?entity bird:effectiveTrophicNiche ?trophicNiche })
  VALUES ?lifestyle { UNDEF }
  FILTER(!BOUND(?lifestyle) || EXISTS { ?entity bird:effectiveLifestyle ?lifestyle })
  VALUES ?siteType { UNDEF }
  FILTER(!BOUND(?siteType) || EXISTS { ?entity bird:siteType ?siteType })
  VALUES (?yearMin ?yearMax) { (UNDEF UNDEF) }
  FILTER((!BOUND(?yearMin) && !BOUND(?yearMax)) || EXISTS { ?entity dwc:year ?y . FILTER((!BOUND(?yearMin) || ?y >= ?yearMin) && (!BOUND(?yearMax) || ?y <= ?yearMax)) })
  VALUES (?massMin ?massMax) { (UNDEF UNDEF) }
  FILTER((!BOUND(?massMin) && !BOUND(?massMax)) || EXISTS { ?entity bird:bodyMass ?m . FILTER((!BOUND(?massMin) || ?m >= ?massMin) && (!BOUND(?massMax) || ?m <= ?massMax)) })`;

/** The paths of the fields the page sorts on, lists or draws ranges for. */
const FIELD_PATHS = {
  region: `${COUNTRY}/skos:broader/skos:broader`,
  subregion: `${COUNTRY}/skos:broader`,
  country: `${COUNTRY}|bird:recordedIn`,
  order: `${SPECIES_TAXON}/skos:broader/skos:broader`,
  family: `${SPECIES_TAXON}/skos:broader`,
  genus: SPECIES_TAXON,
  habitat: 'bird:effectiveHabitat',
  redList: 'bird:redListCategory',
  migration: 'bird:migration',
  trophicNiche: 'bird:effectiveTrophicNiche',
  lifestyle: 'bird:effectiveLifestyle',
  siteType: 'bird:siteType',
  year: 'dwc:year',
  month: 'bird:month',
  mass: 'bird:bodyMass',
  date: 'dwc:eventDate|bird:date|bird:bandedOn',
  scientificName: 'bird:scientificName',
  bandNumber: 'bird:bandNumber',
  sightingDate: '^bird:bird/bird:date',
};
const SORTS = ['scientificName', 'mass', 'year', 'month', 'date', 'bandNumber', 'sightingDate'];

/** One page of hits. `key`: the path of the sort field, whose least or greatest value (`pick`) orders the hits. */
const page = (order, key = '', pick = 'MIN') => `${PREFIXES}
SELECT ?entity ?type WHERE {
  {
    SELECT ?entity${key && ` (${pick}(?k) AS ?key)`} WHERE {
${ENTITIES}
${FILTERS}${key && `\n      OPTIONAL { ?entity ${key} ?k }`}
    } GROUP BY ?entity ORDER BY ${order} LIMIT 0001 OFFSET 0002
  }
  ?entity a ?type .
}`;

const birds = {
  hits: page('?entity'),
  count: `${PREFIXES}
SELECT (COUNT(DISTINCT ?entity) AS ?n) WHERE {
${ENTITIES}
${FILTERS}
}`,
  // The label and text values of some entities that hold the search text.
  matches: `${PREFIXES}
SELECT ?entity ?field ?value WHERE {
  VALUES ?entity { UNDEF }
  VALUES ?text { UNDEF }
  VALUES ?pattern { UNDEF }
  VALUES ?part { UNDEF }
  VALUES ?in { UNDEF }
  # The test is outside the UNION, where the parameters are in scope.
  { ?entity ${LABEL} ?t . BIND(<${F}label> AS ?field) }
  UNION
  { ?entity ${TEXT} ?t . BIND(<${F}text> AS ?field) }
${SEARCH_IN.slice(1).map(s => `  UNION\n  { ?entity ${s[1]} ?t . BIND(<${F}${s[0]}> AS ?field) }`).join('\n')}
  FILTER(
    (?field IN (<${F}label>, <${F}text>) && ${searchTest(SEARCH_IN[0])})
${SEARCH_IN.slice(1).map(s => `    || (?field = <${F}${s[0]}> && ${searchTest(s)})`).join('\n')}
  )
  BIND(?t AS ?value)
}`,
};
for (const s of SORTS) {
  // Entities without a value go last both ways.
  birds[`sort:${F}${s}:asc`] = page('(!BOUND(?key)) ?key ?entity', FIELD_PATHS[s]);
  birds[`sort:${F}${s}:desc`] = page('(!BOUND(?key)) DESC(?key) ?entity', FIELD_PATHS[s], 'MAX');
}
const FACETED = Object.keys(FIELD_PATHS).filter(name => !SORTS.includes(name) || ['mass', 'year', 'month', 'date'].includes(name));
// The counts of every list in one query: one UNION branch per field, each grouped by field and
// value. ?field names the fields to count, one row each; with no argument all are counted.
birds.facets = `${PREFIXES}
SELECT ?field ?value (COUNT(DISTINCT ?entity) AS ?count) WHERE {
  {
    SELECT DISTINCT ?entity WHERE {
${ENTITIES}
${FILTERS}
    }
  }
  VALUES ?field { UNDEF }
${FACETED.map(name => `  { ?entity ${FIELD_PATHS[name]} ?value . BIND(<${F}${name}> AS ?field) }`).join('\n  UNION\n')}
} GROUP BY ?field ?value ORDER BY ?field DESC(?count) ?value`;

const VOCAB_FILTERS = `  ?entity a skos:Concept .
  VALUES ?scheme { UNDEF }
  FILTER(!BOUND(?scheme) || EXISTS { ?entity skos:inScheme ?scheme })
  VALUES ?text { UNDEF }
  FILTER(!BOUND(?text) || EXISTS { ?entity skos:prefLabel|skos:altLabel|skos:hiddenLabel|skos:definition ?t . FILTER(CONTAINS(LCASE(STR(?t)), LCASE(?text))) })
  VALUES ?prefix { UNDEF }
  FILTER(!BOUND(?prefix) || EXISTS { ?entity skos:prefLabel|skos:altLabel|skos:hiddenLabel ?l . FILTER(STRSTARTS(LCASE(STR(?l)), LCASE(?prefix)) || CONTAINS(LCASE(STR(?l)), CONCAT(" ", LCASE(?prefix)))) })`;

const vocab = {
  hits: `${PREFIXES}
SELECT ?entity ?type WHERE {
  {
    SELECT DISTINCT ?entity WHERE {
${VOCAB_FILTERS}
    } ORDER BY ?entity LIMIT 0001 OFFSET 0002
  }
  ?entity a ?type .
}`,
  count: `${PREFIXES}
SELECT (COUNT(DISTINCT ?entity) AS ?n) WHERE {
${VOCAB_FILTERS}
}`,
};

/** Which parameter each field's filter sets: one variable, or a pair for a range. */
const params = {
  birds: {
    [F + 'region']: 'place', [F + 'subregion']: 'place', [F + 'country']: 'place',
    [F + 'order']: 'taxon', [F + 'family']: 'taxon', [F + 'genus']: 'taxon',
    [F + 'habitat']: 'habitat', [F + 'redList']: 'redList', [F + 'migration']: 'migration',
    [F + 'trophicNiche']: 'trophicNiche', [F + 'lifestyle']: 'lifestyle', [F + 'siteType']: 'siteType',
    [F + 'year']: { min: 'yearMin', max: 'yearMax', datatype: 'http://www.w3.org/2001/XMLSchema#integer' },
    [F + 'mass']: { min: 'massMin', max: 'massMax', datatype: 'http://www.w3.org/2001/XMLSchema#decimal' },
  },
  vocab: { [F + 'scheme']: 'scheme', [F + 'labelPrefix']: { text: 'prefix' } },
};

const out = new URL('./queries.json', import.meta.url);
writeFileSync(out, JSON.stringify({ birds: { params: params.birds, searchIn: 'in', pattern: 'pattern', part: 'part', queries: birds }, vocab: { params: params.vocab, queries: vocab } }, null, 2) + '\n');
console.log(`${Object.keys(birds).length + Object.keys(vocab).length} queries written to ${out.pathname}`);
