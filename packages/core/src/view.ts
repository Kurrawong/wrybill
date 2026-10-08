import type { Quad } from 'n3';

/**
 * A view: which properties of a scheme's concepts to fetch and how to show them.
 *
 * A saved view is one CONSTRUCT query (see `buildViewQuery`). The query fetches only the chosen
 * properties and also returns the view's settings as triples in the `wb:` namespace, so whatever
 * runs the query (this app, sqlib, a CDN) needs nothing besides its text. A JSON comment at the
 * top of the query carries the same settings so the builder can open it again for editing.
 */

export const WB = 'urn:wrybill:';
export const VIEW_IRI = `${WB}view`;

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const DCT = 'http://purl.org/dc/terms/';
const SDO = 'https://schema.org/';

export type Role =
  | 'structure' // always fetched: type and scheme membership
  | 'label'     // a label property, used in the order skos:prefLabel, rdfs:label, schema:name, dcterms:title
  | 'hierarchy' // skos:broader / skos:narrower
  | 'link'      // drawn as a link between cards
  | 'card'      // shown on the card
  | 'details'   // shown in the details panel
  | 'search'    // fetched and searched, not shown
  | 'ignore';   // not fetched

export interface ViewSettings {
  version: 1;
  name: string;
  /** Role for each property IRI. Properties not listed are ignored. */
  roles: Record<string, Role>;
  /** Properties every concept should have. Concepts without one are marked, not hidden. */
  required: string[];
}

export const STRUCTURE = [RDF + 'type', SKOS + 'inScheme', SKOS + 'topConceptOf'];
export const LABELS = [SKOS + 'prefLabel', RDFS + 'label', SDO + 'name', DCT + 'title'];
const HIERARCHY = [SKOS + 'broader', SKOS + 'narrower'];
const LINKS = [SKOS + 'related'];

/** The roles a property can take in the builder, first being the default for a new view. */
export function rolesFor(p: string): Role[] {
  if (STRUCTURE.includes(p)) return ['structure'];
  if (HIERARCHY.includes(p)) return ['hierarchy', 'ignore'];
  if (LINKS.includes(p)) return ['link', 'details', 'ignore'];
  if (p === SKOS + 'prefLabel') return ['label'];
  if (LABELS.includes(p)) return ['label', 'details', 'ignore'];
  if (p === SKOS + 'altLabel' || p === SKOS + 'hiddenLabel') return ['search', 'details', 'ignore'];
  if (p === SKOS + 'notation') return ['card', 'details', 'ignore'];
  if ([SKOS + 'definition', SKOS + 'scopeNote', SKOS + 'note', SKOS + 'example'].includes(p)) return ['details', 'card', 'search', 'ignore'];
  return ['ignore', 'details', 'card', 'search'];
}

export const defaultRole = (p: string): Role => rolesFor(p)[0];

/** Properties the query must fetch for a role. */
const fetched = (r: Role) => r !== 'ignore';

const iri = (s: string) => {
  if (/[\s<>"{}|^`\\]/.test(s)) throw new Error(`Not a usable property IRI: ${s}`);
  return `<${s}>`;
};

/**
 * The view's CONSTRUCT query. Parameters follow sqlib's conventions: `?scheme`, page size
 * `LIMIT 0001`, page start `OFFSET 0002`.
 *
 * Each required property is checked in its own OPTIONAL, because a FILTER there is evaluated
 * against the concept already bound by the subquery; in a UNION branch `?c` would be unbound and
 * the check would never fire. Each OPTIONAL contributes at most one row per concept.
 */
export function buildViewQuery(view: ViewSettings): string {
  const props = new Set(STRUCTURE);
  for (const [p, r] of Object.entries(view.roles)) if (fetched(r)) props.add(p);
  const byRole = (role: Role) => Object.entries(view.roles).filter(([, r]) => r === role).map(([p]) => p);
  const config = [
    ...byRole('label').map(p => `wb:view wb:label ${iri(p)} .`),
    ...byRole('card').map(p => `wb:view wb:card ${iri(p)} .`),
    ...byRole('details').map(p => `wb:view wb:details ${iri(p)} .`),
    ...byRole('search').map(p => `wb:view wb:search ${iri(p)} .`),
    ...byRole('link').map(p => `wb:view wb:link ${iri(p)} .`),
    ...view.required.map(p => `wb:view wb:required ${iri(p)} .`),
  ];
  const missing = view.required.map((p, i) =>
    `  OPTIONAL { BIND(${iri(p)} AS ?missing${i}) FILTER NOT EXISTS { ?c ${iri(p)} ?present${i} } }`);
  return `# wrybill-view ${JSON.stringify(view)}
PREFIX skos: <${SKOS}>
PREFIX wb: <${WB}>
CONSTRUCT {
  ?c ?p ?o .
${view.required.map((_, i) => `  ?c wb:missing ?missing${i} .`).join('\n')}
  ${config.join('\n  ')}
}
WHERE {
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
${missing.join('\n')}
  VALUES ?p { ${[...props].map(iri).join(' ')} }
  ?c ?p ?o .
}
`.replace(/\n{3,}/g, '\n\n');
}

/** The settings from the comment at the top of a view query, or undefined if it has none. */
export function readViewSettings(query: string): ViewSettings | undefined {
  const m = query.match(/^# wrybill-view (\{.*\})$/m);
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[1]);
    return v && v.version === 1 ? v as ViewSettings : undefined;
  } catch { return undefined; }
}

/** What a view's results say about how to show them. */
export interface ViewResult {
  label: string[];
  card: string[];
  details: string[];
  search: string[];
  link: string[];
  required: string[];
  /** Required properties each concept lacks. */
  missing: Map<string, string[]>;
}

/**
 * Splits a view query's results into the data and the view's settings. The `wb:` triples are
 * removed from the data, so they do not appear in Turtle snippets or as concept properties.
 */
export function splitViewResult(quads: Quad[]): { data: Quad[]; view: ViewResult } {
  const view: ViewResult = { label: [], card: [], details: [], search: [], link: [], required: [], missing: new Map() };
  const data: Quad[] = [];
  for (const q of quads) {
    const p = q.predicate.value;
    if (!p.startsWith(WB)) { data.push(q); continue; }
    const key = p.slice(WB.length);
    if (q.subject.value === VIEW_IRI && key in view && key !== 'missing') (view as unknown as Record<string, string[]>)[key].push(q.object.value);
    else if (key === 'missing') view.missing.set(q.subject.value, [...(view.missing.get(q.subject.value) ?? []), q.object.value]);
  }
  for (const k of ['label', 'card', 'details', 'search', 'link', 'required'] as const) view[k] = [...new Set(view[k])];
  return { data, view };
}
