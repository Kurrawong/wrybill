/**
 * The SPARQL queries wrybill runs against an endpoint, written in sqlib's parameter conventions
 * (see params.ts) so they can be stored in a sqlib library and exported as a static bundle
 * without changes. Keys are the names they would have in that library.
 */

const PREFIXES = `PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX schema: <https://schema.org/>
`;

export const QUERIES = {
  /** Every concept scheme, one row per label, with how many concepts name it with skos:inScheme. */
  'wrybill-schemes': `${PREFIXES}
SELECT ?scheme ?label ?concepts WHERE {
  {
    SELECT ?scheme (COUNT(DISTINCT ?c) AS ?concepts) WHERE {
      ?scheme a skos:ConceptScheme .
      OPTIONAL { ?c skos:inScheme ?scheme }
    } GROUP BY ?scheme
  }
  OPTIONAL { ?scheme skos:prefLabel|dcterms:title|rdfs:label|schema:name ?label }
}`,

  /** All triples about one scheme. Parameter: ?scheme. */
  'wrybill-scheme': `${PREFIXES}
CONSTRUCT { ?scheme ?p ?o } WHERE {
  VALUES ?scheme { UNDEF }
  ?scheme ?p ?o .
}`,

  /**
   * One page of a scheme's concepts, with all triples about each. A concept belongs when it
   * names the scheme, is one of its top concepts, or is reachable from a top concept through
   * skos:narrower or skos:broader. Concepts are ordered by IRI so pages do not overlap.
   * Parameters: ?scheme; LIMIT 0001 (page size); OFFSET 0002 (page start).
   */
  'wrybill-scheme-concepts': `${PREFIXES}
CONSTRUCT { ?c ?p ?o } WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?c skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?c
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?c (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?c LIMIT 0001 OFFSET 0002
  }
  ?c ?p ?o .
}`,

  /**
   * For a sample of a scheme's concepts, each property used: how many concepts have it, how
   * many values there are, and their kinds (IRI, @language, or datatype). Concepts are sampled
   * in IRI order. Parameters: ?scheme; LIMIT 0001 (sample size).
   */
  'wrybill-profile': `${PREFIXES}
SELECT ?p (COUNT(DISTINCT ?c) AS ?concepts) (COUNT(*) AS ?values) (GROUP_CONCAT(DISTINCT ?kind; separator=" ") AS ?kinds) WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?c skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?c
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?c (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?c LIMIT 0001
  }
  ?c ?p ?o .
  BIND(IF(isIRI(?o), "IRI", IF(isBlank(?o), "blank", IF(LANG(?o) != "", CONCAT("@", LANG(?o)), STR(DATATYPE(?o))))) AS ?kind)
} GROUP BY ?p`,

  /** How many concepts the profile sampled, up to the sample size. Parameters: ?scheme; LIMIT 0001. */
  'wrybill-sample-size': `${PREFIXES}
SELECT (COUNT(?c) AS ?n) WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?c skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?c
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?c (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?c LIMIT 0001
  }
}`,

  /**
   * One page of concepts, on the whole endpoint, with a prefLabel, altLabel, notation or
   * rdfs:label containing the query text, ignoring case. Ranked by how the best value matched
   * (whole value, then start, then anywhere; prefLabel before other properties), then by label.
   * Each row is one label of a hit, so a hit can span several rows; ?rank orders hits.
   * Parameters: ?q (a literal); ?in (a scheme, or UNDEF for all); LIMIT 0001; OFFSET 0002.
   */
  'wrybill-search': `${PREFIXES}
SELECT ?c ?rank ?matched ?label ?scheme WHERE {
  {
    SELECT ?c (MIN(?r) AS ?rank) (MIN(?sl) AS ?sort) (SAMPLE(?m) AS ?matched) WHERE {
      VALUES ?q { UNDEF }
      VALUES ?in { UNDEF }
      ?c a skos:Concept ; ?p ?m .
      VALUES ?p { skos:prefLabel skos:altLabel skos:notation rdfs:label }
      FILTER(isLiteral(?m) && CONTAINS(LCASE(STR(?m)), LCASE(STR(?q))))
      FILTER(!BOUND(?in) || EXISTS { ?c skos:inScheme ?in })
      OPTIONAL { ?c skos:prefLabel ?pl }
      BIND(LCASE(STR(COALESCE(?pl, ?m))) AS ?sl)
      BIND((IF(LCASE(STR(?m)) = LCASE(STR(?q)), 0, IF(STRSTARTS(LCASE(STR(?m)), LCASE(STR(?q))), 2, 4))) + IF(?p = skos:prefLabel, 0, 1) AS ?r)
    } GROUP BY ?c ORDER BY ?rank ?sort ?c LIMIT 0001 OFFSET 0002
  }
  OPTIONAL { ?c skos:prefLabel ?label }
  OPTIONAL { ?c skos:inScheme ?scheme }
}`,

  /** How many concepts 'wrybill-search' matches in all. Parameters: ?q; ?in. */
  'wrybill-search-count': `${PREFIXES}
SELECT (COUNT(DISTINCT ?c) AS ?n) WHERE {
  VALUES ?q { UNDEF }
  VALUES ?in { UNDEF }
  ?c a skos:Concept ; ?p ?m .
  VALUES ?p { skos:prefLabel skos:altLabel skos:notation rdfs:label }
  FILTER(isLiteral(?m) && CONTAINS(LCASE(STR(?m)), LCASE(STR(?q))))
  FILTER(!BOUND(?in) || EXISTS { ?c skos:inScheme ?in })
}`,

  /** For the concepts 'wrybill-search' matches, how many are in each scheme. Parameter: ?q. */
  'wrybill-search-schemes': `${PREFIXES}
SELECT ?scheme (COUNT(DISTINCT ?c) AS ?n) WHERE {
  VALUES ?q { UNDEF }
  ?c a skos:Concept ; ?p ?m ; skos:inScheme ?scheme .
  VALUES ?p { skos:prefLabel skos:altLabel skos:notation rdfs:label }
  FILTER(isLiteral(?m) && CONTAINS(LCASE(STR(?m)), LCASE(STR(?q))))
} GROUP BY ?scheme`,

  /** The default view of one resource: whatever the endpoint returns for DESCRIBE. Parameter: ?resource. */
  'wrybill-describe': `DESCRIBE ?resource WHERE {
  VALUES ?resource { UNDEF }
}`,

  /** Resources that refer to one resource, and by which property. Parameters: ?resource; LIMIT 0001. */
  'wrybill-referrers': `SELECT DISTINCT ?s ?p WHERE {
  VALUES ?resource { UNDEF }
  ?s ?p ?resource .
  FILTER(isIRI(?s))
} LIMIT 0001`,

  /**
   * The label properties of one resource, for the label cache. Answers one IRI at a time, like
   * the label cache's GET /label. Parameter: ?resource.
   */
  'wrybill-labels': `${PREFIXES}
SELECT ?p ?label WHERE {
  VALUES ?resource { UNDEF }
  VALUES ?p { skos:prefLabel rdfs:label dcterms:title schema:name skos:definition }
  ?resource ?p ?label .
  FILTER(isLiteral(?label))
}`,
} as const;

export type QueryName = keyof typeof QUERIES;
