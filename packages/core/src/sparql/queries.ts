/**
 * The text of every named query wrybill runs, for every source. This file is where the text is
 * written; `pnpm bundle` packages it as a sqlib export bundle (bundle.generated.ts), and the sqlib
 * runtime in the page or a sqlib server substitutes the arguments and runs it. The text follows
 * sqlib's parameter conventions (see params.ts), so it can also be stored unchanged in a sqlib
 * library; keys are the names it must have there. See docs/architecture.md, "Where the query
 * text lives".
 */

const PREFIXES = `PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX schema: <https://schema.org/>
`;

const LUC = 'PREFIX luc: <urn:jena:lucene:index#>';

/** The parameters of a luc:query that pages through hits. */
const HIT_PARAMS = ['index', 'fields', 'text', 'filter', 'sort', 'limit', 'offset'].map(v => `  VALUES ?${v} { UNDEF }`).join('\n');

/** The aggregates of the profile queries, over ?s ?p ?o and the bindings in PROFILE_BINDS. */
const PROFILE_COLUMNS = `(COUNT(DISTINCT ?s) AS ?subjects) (COUNT(?o) AS ?values) (COUNT(DISTINCT ?o) AS ?distinct)
  (SUM(IF(isIRI(?o), 1, 0)) AS ?iris) (SUM(IF(?lit, 1, 0)) AS ?literals) (SUM(IF(isBlank(?o), 1, 0)) AS ?blanks)
  (SUM(?length) AS ?totalLength) (MAX(?length) AS ?maxLength)
  (SUM(IF(?spaced, 1, 0)) AS ?withSpaces) (SUM(IF(?digit, 1, 0)) AS ?withDigits)
  (GROUP_CONCAT(DISTINCT ?datatype; separator=" ") AS ?datatypes)
  (SUM(IF(?term, 1, 0)) AS ?terms)
  (SAMPLE(?o) AS ?sample1) (MIN(?o) AS ?sample2) (MAX(?o) AS ?sample3)`;

const PROFILE_BINDS = `  BIND(isLiteral(?o) AS ?lit)
  BIND(IF(?lit, STRLEN(STR(?o)), 0) AS ?length)
  BIND(?lit && CONTAINS(STR(?o), " ") AS ?spaced)
  BIND(?lit && REGEX(STR(?o), "[0-9]") AS ?digit)
  BIND(IF(?lit, STR(DATATYPE(?o)), "") AS ?datatype)
  # A controlled term: a SKOS concept, or anything in a concept scheme.
  BIND(!?lit && (EXISTS { ?o a <http://www.w3.org/2004/02/skos/core#Concept> } || EXISTS { ?o <http://www.w3.org/2004/02/skos/core#inScheme> ?anyScheme }) AS ?term)`;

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

  /** All triples about one scheme, as ?s ?p ?o rows. Parameter: ?scheme. */
  'wrybill-scheme': `${PREFIXES}
SELECT (?scheme AS ?s) ?p ?o WHERE {
  VALUES ?scheme { UNDEF }
  ?scheme ?p ?o .
}`,

  /**
   * One page of a scheme's concepts, with all triples about each, as ?s ?p ?o rows. This query
   * defines a scheme's members: a concept belongs when it names the scheme, is one of its top
   * concepts, or is reachable from a top concept through skos:narrower or skos:broader.
   * Concepts are ordered by IRI so pages do not overlap.
   * Parameters: ?scheme; LIMIT 0001 (page size); OFFSET 0002 (page start).
   */
  'wrybill-scheme-concepts': `${PREFIXES}
SELECT ?s ?p ?o WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?s skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?s
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?s (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?s LIMIT 0001 OFFSET 0002
  }
  ?s ?p ?o .
}`,

  /**
   * Every triple about the collections (skos:Collection, skos:OrderedCollection) of one scheme,
   * as ?s ?p ?o rows, with the triples of each ordered collection's member list. A collection
   * belongs when it names the scheme with skos:inScheme or has a member that names the scheme
   * or is one of its top concepts. The response is not paged: a scheme has few collections,
   * though one collection can have tens of thousands of members (NVS P01 has about 50,000).
   * The subquery reduces the collections to one row each before their triples are fetched.
   * Without it, a collection's triples are repeated once for each of its members in the scheme
   * before DISTINCT removes the copies, which on NVS ran past the endpoint's time limit.
   * Each branch starts from the bound ?scheme so that a store that evaluates patterns in the
   * order written does not walk every collection's members.
   * Parameter: ?scheme.
   */
  'wrybill-scheme-collections': `${PREFIXES}
SELECT DISTINCT ?s ?p ?o WHERE {
  {
    SELECT DISTINCT ?coll WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?coll skos:inScheme ?scheme .
        ?coll a ?kind .
        VALUES ?kind { skos:Collection skos:OrderedCollection }
      } UNION {
        ?m skos:inScheme|skos:topConceptOf|^skos:hasTopConcept ?scheme .
        ?coll skos:member ?m .
      } UNION {
        ?m skos:inScheme|skos:topConceptOf|^skos:hasTopConcept ?scheme .
        ?coll skos:memberList/rdf:rest*/rdf:first ?m .
      }
    }
  }
  {
    ?coll ?p ?o .
    BIND(?coll AS ?s)
  } UNION {
    ?coll skos:memberList/rdf:rest* ?s .
    ?s ?p ?o .
  }
}`,

  /**
   * One page of the concepts that belong to no scheme, with all triples about each, as ?s ?p ?o
   * rows. A resource is a concept when it is typed skos:Concept or is the subject of
   * skos:broader, skos:narrower or skos:related; it belongs to no scheme when it names none
   * with skos:inScheme or skos:topConceptOf and no scheme names it with skos:hasTopConcept.
   * Parameters: LIMIT 0001 (page size); OFFSET 0002 (page start).
   */
  'wrybill-unscheme-concepts': `${PREFIXES}
SELECT ?s ?p ?o WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      { ?s a skos:Concept } UNION { ?s skos:broader|skos:narrower|skos:related ?other }
      FILTER(isIRI(?s))
      FILTER NOT EXISTS { ?s skos:inScheme|skos:topConceptOf ?in }
      FILTER NOT EXISTS { ?by skos:hasTopConcept ?s }
      FILTER NOT EXISTS { ?s a skos:ConceptScheme }
    } ORDER BY ?s LIMIT 0001 OFFSET 0002
  }
  ?s ?p ?o .
}`,

  /**
   * Every class with named instances, with how many: what a source holds besides schemes and
   * ontologies. Classes that describe vocabularies themselves (concept schemes, collections,
   * ontologies, OWL and RDFS classes and properties) are left out; their instances are opened
   * as schemes and ontologies. No labels: the label cache gives those.
   */
  'wrybill-classes': `${PREFIXES}
SELECT ?class (COUNT(DISTINCT ?s) AS ?instances) WHERE {
  ?s a ?class .
  FILTER(isIRI(?s) && isIRI(?class))
  FILTER(?class NOT IN (skos:ConceptScheme, skos:Collection, skos:OrderedCollection, owl:Ontology, owl:Class, rdfs:Class,
    owl:ObjectProperty, owl:DatatypeProperty, owl:AnnotationProperty, rdf:Property, owl:NamedIndividual, owl:Restriction))
} GROUP BY ?class`,

  /**
   * One page of the instances of a class, with all triples about each, as ?s ?p ?o rows.
   * Instances are ordered by IRI so pages do not overlap.
   * Parameters: ?class; LIMIT 0001 (page size); OFFSET 0002 (page start).
   */
  'wrybill-class-members': `${PREFIXES}
SELECT ?s ?p ?o WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      VALUES ?class { UNDEF }
      ?s a ?class .
      FILTER(isIRI(?s))
    } ORDER BY ?s LIMIT 0001 OFFSET 0002
  }
  ?s ?p ?o .
}`,

  /**
   * For a sample of a class's instances, each property used: how many instances have it, how
   * many values there are, and their kinds, as 'wrybill-profile' does for a scheme.
   * Parameters: ?class; LIMIT 0001 (sample size).
   */
  'wrybill-class-profile': `${PREFIXES}
SELECT ?p (COUNT(DISTINCT ?c) AS ?concepts) (COUNT(*) AS ?values) (GROUP_CONCAT(DISTINCT ?kind; separator=" ") AS ?kinds) WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?class { UNDEF }
      ?c a ?class .
      FILTER(isIRI(?c))
    } ORDER BY ?c LIMIT 0001
  }
  ?c ?p ?o .
  BIND(IF(isIRI(?o), "IRI", IF(isBlank(?o), "blank", IF(LANG(?o) != "", CONCAT("@", LANG(?o)), STR(DATATYPE(?o))))) AS ?kind)
} GROUP BY ?p`,

  /**
   * For a sample of a class's instances, each property whose values are typed nodes, with each
   * type and how many instances link to a node of it; for SKOS concepts, one scheme they are in.
   * The model view draws these as links. Parameters: ?class; LIMIT 0001 (sample size).
   */
  'wrybill-class-links': `${PREFIXES}
SELECT ?p ?type (COUNT(DISTINCT ?c) AS ?n) (SAMPLE(?in) AS ?scheme) WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?class { UNDEF }
      ?c a ?class .
      FILTER(isIRI(?c))
    } ORDER BY ?c LIMIT 0001
  }
  ?c ?p ?o .
  FILTER(!isLiteral(?o) && ?p != rdf:type)
  ?o a ?type .
  OPTIONAL { ?o skos:inScheme ?in }
} GROUP BY ?p ?type`,

  /** How many instances the class profile sampled, up to the sample size. Parameters: ?class; LIMIT 0001. */
  'wrybill-class-sample-size': `${PREFIXES}
SELECT (COUNT(?c) AS ?n) WHERE {
  {
    SELECT DISTINCT ?c WHERE {
      VALUES ?class { UNDEF }
      ?c a ?class .
      FILTER(isIRI(?c))
    } ORDER BY ?c LIMIT 0001
  }
}`,

  /**
   * Every owl:Ontology declared in a named graph, one row per label, with how many classes and
   * properties that graph types. An ontology outside a named graph is not listed, because its
   * closure, 'wrybill-ontology', is the graph that declares it.
   */
  'wrybill-ontologies': `${PREFIXES}
SELECT ?ontology ?label ?terms WHERE {
  {
    SELECT ?ontology ?g (COUNT(DISTINCT ?t) AS ?terms) WHERE {
      GRAPH ?g {
        ?ontology a owl:Ontology .
        OPTIONAL {
          VALUES ?kind { owl:Class rdfs:Class owl:ObjectProperty owl:DatatypeProperty owl:AnnotationProperty rdf:Property }
          ?t a ?kind .
          FILTER(isIRI(?t))
        }
      }
    } GROUP BY ?ontology ?g
  }
  OPTIONAL { GRAPH ?g { ?ontology dcterms:title|rdfs:label|skos:prefLabel|schema:name ?label } }
}`,

  /**
   * Every triple in the named graph that declares one ontology, as ?s ?p ?o rows. The closure is
   * returned in one response, not in pages, because blank node labels hold only within one
   * response and an ontology's restrictions and lists are blank nodes. Parameter: ?ontology.
   */
  'wrybill-ontology': `${PREFIXES}
SELECT ?s ?p ?o WHERE {
  VALUES ?ontology { UNDEF }
  GRAPH ?g { ?ontology a owl:Ontology }
  GRAPH ?g { ?s ?p ?o }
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

  /**
   * The triples about one resource, and about the blank nodes it names, up to two blank nodes
   * deep, as ?s ?p ?o rows. Parameter: ?resource.
   */
  'wrybill-resource': `SELECT (COALESCE(?b2, ?b1, ?resource) AS ?s) ?p ?o WHERE {
  VALUES ?resource { UNDEF }
  {
    ?resource ?p ?o .
  } UNION {
    ?resource ?p1 ?b1 .
    FILTER(isBlank(?b1))
    ?b1 ?p ?o .
  } UNION {
    ?resource ?p1 ?b1 .
    FILTER(isBlank(?b1))
    ?b1 ?p2 ?b2 .
    FILTER(isBlank(?b2))
    ?b2 ?p ?o .
  }
}`,

  /**
   * Resources that refer to one resource, and by which property, a page at a time. There is no
   * ORDER BY, which would sort every referrer to return one page; pages rely on the store
   * returning rows in the same order each time, as stores usually do.
   * Parameters: ?resource; LIMIT 0001 (page size); OFFSET 0002 (page start).
   */
  'wrybill-referrers': `SELECT DISTINCT ?s ?p WHERE {
  VALUES ?resource { UNDEF }
  ?s ?p ?resource .
  FILTER(isIRI(?s))
} LIMIT 0001 OFFSET 0002`,

  /**
   * The label properties of one resource, for the label cache. Answers one IRI at a time, like
   * the label cache's GET /label. Parameter: ?resource.
   */
  'wrybill-labels': `${PREFIXES}
SELECT ?resource ?p ?label WHERE {
  VALUES ?resource { UNDEF }
  VALUES ?p { skos:prefLabel rdfs:label dcterms:title schema:name skos:definition }
  ?resource ?p ?label .
  FILTER(isLiteral(?label))
}`,

  /**
   * The concepts of some concept schemes: those that name a scheme, are one of its top
   * concepts, or are named by it as a top concept. Parameters: ?scheme; LIMIT 0001.
   */
  'wrybill-scheme-members': `${PREFIXES}
SELECT DISTINCT ?value WHERE {
  VALUES ?scheme { UNDEF }
  ?value skos:inScheme|skos:topConceptOf|^skos:hasTopConcept ?scheme .
} LIMIT 0001`,
  /** The instances of a class, for a form's options. Labels come from the label cache. Parameters: ?class; LIMIT 0001. */
  'wrybill-form-class-options': `SELECT DISTINCT ?value WHERE {
  VALUES ?class { UNDEF }
  ?value a ?class .
  FILTER(isIRI(?value))
} LIMIT 0001`,
  /**
   * Instances of a class whose label or notation contains the text, for a form's options read as
   * the person types. Those whose text starts with it come first. Parameters: ?class; ?q; LIMIT 0001.
   */
  'wrybill-form-class-search': `${PREFIXES}
SELECT ?value (MIN(?r) AS ?rank) (SAMPLE(?m) AS ?match) WHERE {
  VALUES ?class { UNDEF }
  VALUES ?q { UNDEF }
  ?value a ?class ; ?p ?m .
  VALUES ?p { skos:prefLabel skos:altLabel skos:notation rdfs:label dcterms:title schema:name }
  FILTER(isIRI(?value) && isLiteral(?m) && CONTAINS(LCASE(STR(?m)), LCASE(STR(?q))))
  BIND(IF(STRSTARTS(LCASE(STR(?m)), LCASE(STR(?q))), 0, 1) AS ?r)
} GROUP BY ?value ORDER BY ?rank LCASE(STR(?match)) LIMIT 0001`,
  /**
   * The records a form wrote, newest first, in the default graph or any named graph.
   * Parameters: ?form, the form's IRI; LIMIT 0001.
   */
  'wrybill-form-records': `${PREFIXES}
SELECT ?s (MAX(?m) AS ?modified) WHERE {
  VALUES ?form { UNDEF }
  { ?s dcterms:conformsTo ?form . OPTIONAL { ?s dcterms:modified ?m } }
  UNION
  { GRAPH ?g { ?s dcterms:conformsTo ?form . OPTIONAL { ?s dcterms:modified ?m } } }
} GROUP BY ?s ORDER BY DESC(?modified) LIMIT 0001`,

  /**
   * The queries below run against a jena-facet (fuseki-lucene-shacl) Lucene index. Each value
   * a property function takes is a variable bound by its own parameter. The property functions
   * reject an unbound argument, so every parameter must be given.
   */

  /**
   * Whether the endpoint runs Apache Jena: ARQ's afn:now gives a time there, and nothing, or an
   * error, elsewhere. No parameters.
   */
  'wrybill-probe-jena': `SELECT ?now WHERE {
  BIND(<http://jena.apache.org/ARQ/function#now>() AS ?now)
}`,

  /** The instances of some classes, with every type of each. For an index built in the page (facet/in-page.ts). Parameter: ?class. */
  'wrybill-instances-typed': `SELECT DISTINCT ?entity ?type WHERE {
  VALUES ?class { UNDEF }
  ?entity a ?class ; a ?type .
}`,

  /**
   * For some entities, how many have a value for each predicate, with the kinds of the values,
   * as wrybill-lucene-coverage-nodes reads them for a Lucene index. Parameter: ?s.
   */
  'wrybill-coverage-of': `SELECT ?p (COUNT(DISTINCT ?s) AS ?n)
  (SUM(IF(isBlank(?o), 1, 0)) AS ?blanks) (SUM(IF(isIRI(?o), 1, 0)) AS ?iris) (MAX(IF(isIRI(?o), STR(?o), "")) AS ?iri) WHERE {
  VALUES ?s { UNDEF }
  ?s ?p ?o .
} GROUP BY ?p`,

  /** The predicates of the nodes ?p1 reaches from some entities, with how many entities reach each. Parameters: ?s; ?p1. */
  'wrybill-coverage-next-of': `SELECT ?p2 (COUNT(DISTINCT ?s) AS ?n) WHERE {
  VALUES ?s { UNDEF }
  VALUES ?p1 { UNDEF }
  ?s ?p1 ?m .
  FILTER(!isLiteral(?m))
  ?m ?p2 ?o .
} GROUP BY ?p2`,

  /** One index's configuration as written, from luc:config. Parameter: ?selector, the index id. */
  'wrybill-lucene-config': `${LUC}
CONSTRUCT { ?s ?p ?o } WHERE {
  VALUES ?selector { UNDEF }
  (?s ?p ?o) luc:config (?selector) .
}`,

  /** Figures about one index's contents, from luc:stats. Parameter: ?selector, the index id. */
  'wrybill-lucene-stats': `${LUC}
CONSTRUCT { ?s ?p ?o } WHERE {
  VALUES ?selector { UNDEF }
  (?s ?p ?o) luc:stats (?selector) .
}`,

  /**
   * One page of hits from luc:query, with each entity's types. Parameters: ?index; ?fields,
   * the field spec the query string searches; ?text, the query string; ?filter, CQL2-JSON or
   * ""; ?sort, a sort spec as JSON or ""; ?limit; ?offset.
   */
  'wrybill-lucene-hits': `${LUC}
SELECT ?entity ?score ?totalHits ?rank ?type WHERE {
${HIT_PARAMS}
  (?hit ?entity ?score ?totalHits ?rank) luc:query (?index ?fields ?text ?filter ?sort ?limit ?offset) .
  OPTIONAL { ?entity a ?type }
}`,

  /**
   * As wrybill-lucene-hits, with ?matchField and ?matchValue from luc:match: the fields the
   * query string matched, with the stored value where the field stores one. luc:match reads the
   * hits luc:query fetched in the same query, through ?hit.
   */
  'wrybill-lucene-hits-matches': `${LUC}
SELECT ?entity ?score ?totalHits ?rank ?type ?matchField ?matchValue WHERE {
${HIT_PARAMS}
  (?hit ?entity ?score ?totalHits ?rank) luc:query (?index ?fields ?text ?filter ?sort ?limit ?offset) .
  OPTIONAL { ?entity a ?type }
  OPTIONAL { (?hit ?matchField ?matchValue ?snippet) luc:match () }
}`,

  /**
   * As wrybill-lucene-hits, paged by cursor: ?after is "*" to start, or a hit's ?cursor to
   * continue after that hit, and ?offset then counts from there. Each hit binds its ?cursor.
   * Needs a luc:query that takes an eighth argument.
   */
  'wrybill-lucene-hits-after': `${LUC}
SELECT ?entity ?score ?totalHits ?rank ?cursor ?type WHERE {
${HIT_PARAMS}
  VALUES ?after { UNDEF }
  (?hit ?entity ?score ?totalHits ?rank ?cursor) luc:query (?index ?fields ?text ?filter ?sort ?limit ?offset ?after) .
  OPTIONAL { ?entity a ?type }
}`,

  /** wrybill-lucene-hits-matches, paged by cursor as wrybill-lucene-hits-after. */
  'wrybill-lucene-hits-matches-after': `${LUC}
SELECT ?entity ?score ?totalHits ?rank ?cursor ?type ?matchField ?matchValue WHERE {
${HIT_PARAMS}
  VALUES ?after { UNDEF }
  (?hit ?entity ?score ?totalHits ?rank ?cursor) luc:query (?index ?fields ?text ?filter ?sort ?limit ?offset ?after) .
  OPTIONAL { ?entity a ?type }
  OPTIONAL { (?hit ?matchField ?matchValue ?snippet) luc:match () }
}`,

  /**
   * Value counts from luc:facet. A range request's rows bind ?low and ?high instead of ?value.
   * Parameters: ?index; ?fields and ?text, as for luc:query; ?facets, the facet requests as a
   * JSON list; ?filter, CQL2-JSON or ""; ?maxValues, 0 for every value.
   */
  'wrybill-lucene-facets': `${LUC}
SELECT ?field ?value ?low ?high ?count WHERE {
  VALUES ?index { UNDEF }
  VALUES ?fields { UNDEF }
  VALUES ?text { UNDEF }
  VALUES ?facets { UNDEF }
  VALUES ?filter { UNDEF }
  VALUES ?maxValues { UNDEF }
  (?field ?value ?low ?high ?count) luc:facet (?index ?fields ?text ?facets ?filter ?maxValues 0) .
}`,

  /**
   * As wrybill-lucene-facets, with ?countMode, luc:facet's eighth argument: "sideways" counts
   * each field the filter selects on without its own selection, where jena-facet can (see
   * countedSideways), and "drilldown" counts every field under the whole filter. Needs a
   * luc:facet that takes the argument.
   */
  'wrybill-lucene-facets-mode': `${LUC}
SELECT ?field ?value ?low ?high ?count WHERE {
  VALUES ?index { UNDEF }
  VALUES ?fields { UNDEF }
  VALUES ?text { UNDEF }
  VALUES ?facets { UNDEF }
  VALUES ?filter { UNDEF }
  VALUES ?maxValues { UNDEF }
  VALUES ?countMode { UNDEF }
  (?field ?value ?low ?high ?count) luc:facet (?index ?fields ?text ?facets ?filter ?maxValues 0 ?countMode) .
}`,

  /**
   * Entities of an index whose default-search fields match ?text, under ?filter, ranked.
   * Parameters: ?index; ?text, "" for every entity; ?filter, CQL2-JSON or ""; ?limit.
   */
  'wrybill-lucene-entities': `${LUC}
SELECT ?value ?totalHits WHERE {
  VALUES ?index { UNDEF }
  VALUES ?text { UNDEF }
  VALUES ?filter { UNDEF }
  VALUES ?limit { UNDEF }
  (?hit ?value ?score ?totalHits) luc:query (?index "default" ?text ?filter "" ?limit 0) .
}`,

  /**
   * For the first ?sample entities of a match-all luc:query, how many have a value for each
   * predicate. ?total is how many entities the index holds. Parameters: ?index; ?sample.
   */
  'wrybill-lucene-coverage': `${LUC}
SELECT ?p (COUNT(DISTINCT ?s) AS ?n) (SAMPLE(?totalHits) AS ?total) WHERE {
  {
    SELECT ?s ?totalHits WHERE {
      VALUES ?index { UNDEF }
      VALUES ?sample { UNDEF }
      (?hit ?s ?score ?totalHits) luc:query (?index "default" "" "" "" ?sample 0) .
    }
  }
  ?s ?p ?o .
} GROUP BY ?p`,

  /**
   * wrybill-lucene-coverage with the kinds of each predicate's values: ?blanks counts blank
   * nodes, ?iris IRIs, and ?iri is one of the IRIs. A result card can follow a predicate whose
   * values are nodes. Parameters: ?index, ?sample.
   */
  'wrybill-lucene-coverage-nodes': `${LUC}
SELECT ?p (COUNT(DISTINCT ?s) AS ?n) (SAMPLE(?totalHits) AS ?total)
  (SUM(IF(isBlank(?o), 1, 0)) AS ?blanks) (SUM(IF(isIRI(?o), 1, 0)) AS ?iris) (MAX(IF(isIRI(?o), STR(?o), "")) AS ?iri) WHERE {
  {
    SELECT ?s ?totalHits WHERE {
      VALUES ?index { UNDEF }
      VALUES ?sample { UNDEF }
      (?hit ?s ?score ?totalHits) luc:query (?index "default" "" "" "" ?sample 0) .
    }
  }
  ?s ?p ?o .
} GROUP BY ?p`,

  /**
   * The predicates of the nodes a predicate reaches from a sample of an index's entities, with
   * how many sampled entities reach each. Parameters: ?index, ?sample, ?p1.
   */
  'wrybill-lucene-coverage-next': `${LUC}
SELECT ?p2 (COUNT(DISTINCT ?s) AS ?n) WHERE {
  {
    SELECT ?s WHERE {
      VALUES ?index { UNDEF }
      VALUES ?sample { UNDEF }
      (?hit ?s) luc:query (?index "default" "" "" "" ?sample 0) .
    }
  }
  VALUES ?p1 { UNDEF }
  ?s ?p1 ?m .
  FILTER(!isLiteral(?m))
  ?m ?p2 ?o .
} GROUP BY ?p2`,

  /** The values of some predicates for some entities. Parameters: ?entity; ?p. */
  'wrybill-entity-values': `SELECT ?entity ?p ?o WHERE {
  VALUES ?entity { UNDEF }
  VALUES ?p { UNDEF }
  ?entity ?p ?o .
}`,

  /** The values at the end of two-step paths from some entities. Parameters: ?entity; (?p1 ?p2) rows. */
  'wrybill-entity-values2': `SELECT ?entity ?p1 ?p2 ?o WHERE {
  VALUES ?entity { UNDEF }
  VALUES (?p1 ?p2) { (UNDEF UNDEF) }
  ?entity ?p1 ?m .
  ?m ?p2 ?o .
}`,

  /**
   * The classes that have instances, most instances first, with one instance of each.
   * Parameters: LIMIT 0001 (classes).
   */
  'wrybill-profile-classes': `SELECT ?class (COUNT(DISTINCT ?s) AS ?instances) (SAMPLE(?s) AS ?example) WHERE {
  ?s a ?class .
  FILTER(isIRI(?class))
} GROUP BY ?class ORDER BY DESC(?instances) ?class LIMIT 0001`,

  /**
   * The properties of a sample of a class's instances: how many sampled instances have each, how
   * many values it has and of which kind, the literals' datatypes and lengths, and three of its
   * values. The sample is the first instances the source returns. Parameters: ?class;
   * LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-properties': `SELECT ?p ${PROFILE_COLUMNS} WHERE {
  { SELECT ?s WHERE { VALUES ?class { UNDEF } ?s a ?class } LIMIT 0001 }
  ?s ?p ?o .
${PROFILE_BINDS}
} GROUP BY ?p ORDER BY DESC(?subjects) ?p`,

  /**
   * The properties of the resources reached through ?property from a sample of a class's
   * instances, profiled as wrybill-profile-properties profiles a class: the second step of a path.
   * ?subjects counts the resources reached. Parameters: ?class; ?property; LIMIT 0001 (instances
   * sampled).
   */
  'wrybill-profile-next': `SELECT ?p ${PROFILE_COLUMNS} WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      { SELECT ?focus WHERE { VALUES ?class { UNDEF } ?focus a ?class } LIMIT 0001 }
      VALUES ?property { UNDEF }
      ?focus ?property ?s .
      FILTER(!isLiteral(?s))
    }
  }
  ?s ?p ?o .
${PROFILE_BINDS}
} GROUP BY ?p ORDER BY DESC(?subjects) ?p`,

  /**
   * The third step of a path: the properties of the resources reached through ?property1 and then
   * ?property2 from a sample of a class's instances, profiled as wrybill-profile-properties
   * profiles a class. Parameters: ?class; ?property1; ?property2; LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-next2': `SELECT ?p ${PROFILE_COLUMNS} WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      { SELECT ?focus WHERE { VALUES ?class { UNDEF } ?focus a ?class } LIMIT 0001 }
      VALUES ?property1 { UNDEF }
      VALUES ?property2 { UNDEF }
      ?focus ?property1 ?middle .
      ?middle ?property2 ?s .
      FILTER(!isLiteral(?s))
    }
  }
  ?s ?p ?o .
${PROFILE_BINDS}
} GROUP BY ?p ORDER BY DESC(?subjects) ?p`,

  /**
   * The properties that point at a sample of a class's instances, for an inverse first step:
   * ?subjects counts the sampled instances reached, ?values the resources that point at them.
   * Parameters: ?class; LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-inverse': `SELECT ?p (COUNT(DISTINCT ?focus) AS ?subjects) (COUNT(DISTINCT ?x) AS ?values) (COUNT(DISTINCT ?x) AS ?distinct)
  (COUNT(DISTINCT ?x) AS ?iris) (SAMPLE(?x) AS ?sample1) WHERE {
  { SELECT ?focus WHERE { VALUES ?class { UNDEF } ?focus a ?class } LIMIT 0001 }
  ?x ?p ?focus .
  FILTER(isIRI(?x))
} GROUP BY ?p ORDER BY DESC(?subjects) ?p`,

  /**
   * The second step of an inverse path: the properties of the resources that point at a sample
   * of a class's instances through ?property, profiled as wrybill-profile-properties profiles a
   * class. Parameters: ?class; ?property; LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-inverse-next': `SELECT ?p ${PROFILE_COLUMNS} WHERE {
  {
    SELECT DISTINCT ?s WHERE {
      { SELECT ?focus WHERE { VALUES ?class { UNDEF } ?focus a ?class } LIMIT 0001 }
      VALUES ?property { UNDEF }
      ?s ?property ?focus .
    }
  }
  ?s ?p ?o .
${PROFILE_BINDS}
} GROUP BY ?p ORDER BY DESC(?subjects) ?p`,

  /**
   * The concept schemes of the terms a property reaches from a sample of a class's instances: how
   * many of those terms each holds, and how many are instances of one of ?target, the classes a
   * reference index's shapes target. Parameters: ?class; ?property; ?target; LIMIT 0001
   * (instances sampled).
   */
  'wrybill-profile-schemes': `SELECT ?scheme (COUNT(DISTINCT ?o) AS ?terms) (COUNT(DISTINCT ?covered) AS ?coveredTerms) WHERE {
  { SELECT ?s WHERE { VALUES ?class { UNDEF } ?s a ?class } LIMIT 0001 }
  VALUES ?property { UNDEF }
  ?s ?property ?o .
  ?o <http://www.w3.org/2004/02/skos/core#inScheme> ?scheme .
  OPTIONAL { VALUES ?target { UNDEF } ?o a ?target . BIND(?o AS ?covered) }
} GROUP BY ?scheme ORDER BY DESC(?terms) ?scheme`,

  /**
   * wrybill-profile-schemes for a path of two forward steps: the schemes of the terms at its end.
   * Parameters: ?class, ?property1, ?property2, ?target (rows); LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-schemes2': `SELECT ?scheme (COUNT(DISTINCT ?o) AS ?terms) (COUNT(DISTINCT ?covered) AS ?coveredTerms) WHERE {
  { SELECT ?s WHERE { VALUES ?class { UNDEF } ?s a ?class } LIMIT 0001 }
  VALUES (?property1 ?property2) { (UNDEF UNDEF) }
  ?s ?property1 ?m1 .
  ?m1 ?property2 ?o .
  ?o <http://www.w3.org/2004/02/skos/core#inScheme> ?scheme .
  OPTIONAL { VALUES ?target { UNDEF } ?o a ?target . BIND(?o AS ?covered) }
} GROUP BY ?scheme ORDER BY DESC(?terms) ?scheme`,

  /**
   * wrybill-profile-schemes for a path of three forward steps.
   * Parameters: ?class, ?property1, ?property2, ?property3, ?target (rows); LIMIT 0001 (instances sampled).
   */
  'wrybill-profile-schemes3': `SELECT ?scheme (COUNT(DISTINCT ?o) AS ?terms) (COUNT(DISTINCT ?covered) AS ?coveredTerms) WHERE {
  { SELECT ?s WHERE { VALUES ?class { UNDEF } ?s a ?class } LIMIT 0001 }
  VALUES (?property1 ?property2 ?property3) { (UNDEF UNDEF UNDEF) }
  ?s ?property1 ?m1 .
  ?m1 ?property2 ?m2 .
  ?m2 ?property3 ?o .
  ?o <http://www.w3.org/2004/02/skos/core#inScheme> ?scheme .
  OPTIONAL { VALUES ?target { UNDEF } ?o a ?target . BIND(?o AS ?covered) }
} GROUP BY ?scheme ORDER BY DESC(?terms) ?scheme`,
} as const;

export type QueryName = keyof typeof QUERIES;
