// The birds search page's documents, in plain JavaScript over the triples of the store.
//
// The JavaScript scope of the Search page imports this module. `documents(index, graph)` returns
// one document per searchable entity: its id, its classes and its values by field. The page
// does the text search, the filters and the facet counts over these documents.
//
// `graph.instances(cls)` gives the subjects of a class. `graph.path(s, ...ps)` follows a chain
// of predicates and gives the values at its end. Values are IRIs or literal values as strings.

const BIRD = 'https://example.org/birds/def/';
const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const F = 'https://example.org/birds/index/field#';
const b = name => BIRD + name;
const skos = name => SKOS + name;
const DCT = 'http://purl.org/dc/terms/';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const DWC = 'http://rs.tdwg.org/dwc/terms/';
const BROADER = skos('broader');
const LABELS = [skos('prefLabel'), skos('altLabel'), skos('hiddenLabel')];

/** Country, subregion and region, from the country an entity reaches by `via`. */
function geography(graph, s, via) {
  const country = graph.path(s, ...via);
  const subregion = country.flatMap(c => graph.path(c, BROADER));
  const region = subregion.flatMap(r => graph.path(r, BROADER));
  return { [F + 'country']: country, [F + 'subregion']: subregion, [F + 'region']: region };
}

/** Genus, family and order, from a species. */
function taxonomy(graph, species) {
  const genus = species.flatMap(s => graph.path(s, BROADER));
  const family = genus.flatMap(g => graph.path(g, BROADER));
  const order = family.flatMap(f => graph.path(f, BROADER));
  return { [F + 'genus']: genus, [F + 'family']: family, [F + 'order']: order };
}

const labelsOf = (graph, s) => LABELS.flatMap(p => graph.path(s, p));

const birds = {
  [b('Species')]: (graph, s) => ({
    [F + 'label']: labelsOf(graph, s),
    [F + 'labelPrefix']: labelsOf(graph, s),
    [F + 'scientificName']: graph.path(s, b('scientificName')),
    [F + 'text']: [...graph.path(s, b('account')), ...graph.path(s, b('rangeText'))],
    ...taxonomy(graph, [s]),
    [F + 'country']: graph.path(s, b('recordedIn')),
    [F + 'trophicNiche']: graph.path(s, b('effectiveTrophicNiche')),
    [F + 'habitat']: graph.path(s, b('effectiveHabitat')),
    [F + 'lifestyle']: graph.path(s, b('effectiveLifestyle')),
    [F + 'migration']: graph.path(s, b('migration')),
    [F + 'redList']: graph.path(s, b('redListCategory')),
    [F + 'mass']: graph.path(s, b('bodyMass')),
  }),
  [b('Occurrence')]: (graph, s) => {
    const species = graph.path(s, b('species'));
    return {
      [F + 'label']: species.flatMap(x => graph.path(x, skos('prefLabel'))),
      [F + 'species']: species,
      ...taxonomy(graph, species),
      ...geography(graph, s, [b('country')]),
      [F + 'year']: graph.path(s, DWC + 'year'),
      [F + 'month']: graph.path(s, b('month')),
      [F + 'date']: graph.path(s, DWC + 'eventDate'),
    };
  },
  [b('Site')]: (graph, s) => ({
    [F + 'label']: graph.path(s, RDFS + 'label'),
    [F + 'text']: graph.path(s, DCT + 'description'),
    [F + 'siteType']: graph.path(s, b('siteType')),
    ...geography(graph, s, [b('country')]),
  }),
  [b('Resighting')]: (graph, s) => ({
    [F + 'text']: graph.path(s, b('note')),
    [F + 'label']: graph.path(s, b('bird'), b('species'), skos('prefLabel')),
    [F + 'species']: graph.path(s, b('bird'), b('species')),
    [F + 'date']: graph.path(s, b('date')),
    ...geography(graph, s, [b('site'), b('country')]),
  }),
  [b('BandedBird')]: (graph, s) => {
    // Each resighting of the bird is a child record in the Lucene index; here its values are the bird's.
    const sightings = graph.subjects(b('bird'), s);
    const sightingGeo = sightings.map(x => geography(graph, x, [b('site'), b('country')]));
    const notes = sightings.flatMap(x => graph.path(x, b('note')));
    return {
      [F + 'label']: graph.path(s, b('species'), skos('prefLabel')),
      [F + 'bandNumber']: graph.path(s, b('bandNumber')),
      [F + 'bandColours']: graph.path(s, RDFS + 'comment'),
      [F + 'species']: graph.path(s, b('species')),
      [F + 'date']: graph.path(s, b('bandedOn')),
      ...geography(graph, s, [b('bandedAt'), b('country')]),
      [F + 'sightingDate']: sightings.flatMap(x => graph.path(x, b('date'))),
      [F + 'sightingSite']: sightings.flatMap(x => graph.path(x, b('site'))),
      [F + 'sightingCountry']: sightingGeo.flatMap(g => g[F + 'country']),
      [F + 'sightingSubregion']: sightingGeo.flatMap(g => g[F + 'subregion']),
      [F + 'sightingRegion']: sightingGeo.flatMap(g => g[F + 'region']),
      [F + 'sightingNote']: notes,
      [F + 'sightingNotePrefix']: notes,
    };
  },
};

const vocab = {
  [skos('Concept')]: (graph, s) => ({
    [F + 'label']: labelsOf(graph, s),
    [F + 'labelPrefix']: labelsOf(graph, s),
    [F + 'text']: graph.path(s, skos('definition')),
    [F + 'scheme']: graph.path(s, skos('inScheme')),
    [F + 'notation']: graph.path(s, skos('notation')),
  }),
};

const INDEXES = { birds, vocab };

/** The documents of an index: one per instance of each class the index covers. */
export function documents(index, graph) {
  const shapes = INDEXES[index];
  if (!shapes) return [];
  const docs = new Map();
  for (const [cls, values] of Object.entries(shapes)) {
    for (const s of graph.instances(cls)) {
      let d = docs.get(s);
      if (!d) docs.set(s, (d = { id: s, types: graph.path(s, 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'), values: {} }));
      for (const [field, vs] of Object.entries(values(graph, s))) d.values[field] = [...new Set([...(d.values[field] ?? []), ...vs])];
    }
  }
  return [...docs.values()];
}
