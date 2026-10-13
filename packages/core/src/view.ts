import { DataFactory, type Quad, type Term as RdfTerm } from 'n3';
import type { Binding, Row } from './sparql/client.ts';

/**
 * A view: which properties of a scheme's concepts to fetch and how to show them.
 *
 * A saved view is one SELECT query (see `buildViewQuery`). Its rows are in long format, one row
 * per value, keyed by `?focus`, the entity the row is about. The inner subquery chooses and pages
 * the focus nodes, so `LIMIT 0001` counts entities, not rows. Every focus node also gets one row
 * with no field, so a focus node with no values for any field is still listed.
 *
 * The view's settings are the field table: `VALUES` rows giving each field's role, whether it is
 * required, and its property path of one or two steps. A path of two steps reaches through an
 * intermediate node, `?n1`, such as a blank node holding an address; rows sharing `?focus` and
 * `?n1` belong to the same intermediate node. sqlib substitutes only all-UNDEF `VALUES` rows, so
 * the table is data to it and the query runs unchanged there. `readViewSettings` reads the table
 * back, so editing the rest of the query by hand does not stop the builder from opening it.
 *
 * `viewConstruct` turns the same query into a CONSTRUCT that returns the source triples the view
 * selects, for RDF export.
 */

export const WB = 'urn:wrybill:';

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

const ROLES: Role[] = ['structure', 'label', 'hierarchy', 'link', 'card', 'details', 'search', 'ignore'];

/** One field of a view: a property path of one or two steps, and how its values are used. */
export interface Field {
  path: [string] | [string, string];
  role: Exclude<Role, 'ignore'>;
  /** Concepts without a value are marked, not hidden. */
  required?: boolean;
}

export interface ViewSettings {
  /** Fields in the order the query lists them. A property not listed is not fetched. */
  fields: Field[];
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

const iri = (s: string) => {
  if (/[\s<>"{}|^`\\]/.test(s)) throw new Error(`Not a usable property IRI: ${s}`);
  return `<${s}>`;
};

const samePath = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((p, i) => p === b[i]);

/**
 * The view's SELECT query. Parameters follow sqlib's conventions: `?scheme`, page size
 * `LIMIT 0001`, page start `OFFSET 0002`. The structure properties are always fetched.
 *
 * Projected: `?focus`; for a one-step field `?p1 ?v1`; for a two-step field `?p1 ?n1 ?p2 ?v2`.
 * The two depths bind different variables so `viewConstruct` can rebuild each triple.
 */
export function buildViewQuery(view: ViewSettings): string {
  const fields: Field[] = [
    ...STRUCTURE.filter(p => !view.fields.some(f => samePath(f.path, [p]))).map(p => ({ path: [p], role: 'structure' }) as Field),
    ...view.fields,
  ];
  const cells = (f: Field) => `("${f.role}" ${f.required ? 'true' : 'false'} ${f.path.map(iri).join(' ')})`;
  const one = fields.filter(f => f.path.length === 1), two = fields.filter(f => f.path.length === 2);
  const branches = ['  {\n  }'];
  if (one.length) branches.push(`  {
    VALUES (?role ?required ?p1) {
      ${one.map(cells).join('\n      ')}
    }
    ?focus ?p1 ?v1 .
  }`);
  if (two.length) branches.push(`  {
    VALUES (?role ?required ?p1 ?p2) {
      ${two.map(cells).join('\n      ')}
    }
    ?focus ?p1 ?n1 .
    ?n1 ?p2 ?v2 .
  }`);
  return `PREFIX skos: <${SKOS}>
SELECT ?focus ?p1 ?v1 ?n1 ?p2 ?v2 WHERE {
  {
    SELECT DISTINCT ?focus WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?focus skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?focus
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?focus (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?focus LIMIT 0001 OFFSET 0002
  }
${branches.join(' UNION\n')}
}
`;
}

const OUTER_SELECT = /^SELECT\b[^{]*?\bWHERE\s*\{/m;

/**
 * The CONSTRUCT form of a view query: the same WHERE clause, returning the source triples its
 * rows came from. A blank node reached through a two-step field keeps one label throughout the
 * result, so the structure under it holds together.
 */
export function viewConstruct(query: string): string {
  if (!OUTER_SELECT.test(query)) throw new Error('Not a view query: no SELECT … WHERE {');
  return query.replace(OUTER_SELECT, `CONSTRUCT {
  ?focus ?p1 ?v1 .
  ?focus ?p1 ?n1 .
  ?n1 ?p2 ?v2 .
} WHERE {`);
}

/** Expands the prefixed names a hand-edited table may use, from the query's PREFIX lines. */
function termReader(query: string) {
  const prefixes = new Map<string, string>();
  for (const m of query.matchAll(/^\s*PREFIX\s+([\w-]*):\s*<([^>]*)>/gim)) prefixes.set(m[1], m[2]);
  return (t: string): string | undefined => {
    if (t.startsWith('<')) return t.slice(1, -1);
    const i = t.indexOf(':');
    const ns = prefixes.get(t.slice(0, i));
    return ns === undefined ? undefined : ns + t.slice(i + 1);
  };
}

const TERM = String.raw`(<[^>\s]*>|[\w-]*:[\w.-]*)`;

/**
 * The settings in a view query's field table, or undefined when it has none. The structure
 * properties, which every view fetches, are left out.
 */
export function readViewSettings(query: string): ViewSettings | undefined {
  const read = termReader(query);
  const fields: Field[] = [];
  let found = false;
  for (const block of query.matchAll(/VALUES\s*\(\s*\?role\s+\?required\s+\?p1(\s+\?p2)?\s*\)\s*\{([^}]*)\}/g)) {
    found = true;
    const two = !!block[1];
    const row = new RegExp(String.raw`\(\s*"(\w+)"\s+(true|false)\s+${TERM}${two ? String.raw`\s+${TERM}` : ''}\s*\)`, 'g');
    for (const m of block[2].matchAll(row)) {
      const role = m[1] as Role;
      const path = (two ? [m[3], m[4]] : [m[3]]).map(read);
      if (!ROLES.includes(role) || role === 'ignore' || path.some(p => p === undefined)) continue;
      if (role === 'structure' && path.length === 1 && STRUCTURE.includes(path[0]!)) continue;
      fields.push({ path: path as Field['path'], role, ...(m[2] === 'true' ? { required: true } : {}) });
    }
  }
  return found ? { fields } : undefined;
}

/** What a view says about how to show its results. Lists hold property IRIs. */
export interface ViewResult {
  label: string[];
  card: string[];
  details: string[];
  search: string[];
  link: string[];
  /** First steps of the required fields. */
  required: string[];
  /** For each concept, the paths of the required fields it lacks. */
  missing: Map<string, string[][]>;
}

/**
 * How to show a view's fields. A two-step field is shown through its first property: the panel
 * shows the intermediate node and its Turtle shows what is under it.
 */
export function viewResult(view: ViewSettings): ViewResult {
  const by = (role: Role) => [...new Set(view.fields.filter(f => f.role === role).map(f => f.path[0]))];
  return {
    label: by('label'), card: by('card'), details: by('details'), search: by('search'), link: by('link'),
    required: [...new Set(view.fields.filter(f => f.required).map(f => f.path[0]))],
    missing: new Map(),
  };
}

const { namedNode, literal, blankNode, quad } = DataFactory;

let responses = 0;

/** Turns a view's SELECT rows into triples, and lists the focus nodes in the order they first appear. */
export function viewRowsToQuads(rows: Row[]): { quads: Quad[]; focus: string[] } {
  // Blank node labels are scoped to one response; prefix them so two pages cannot share one.
  const scope = `v${responses++}_`;
  const term = (b: Binding): RdfTerm => b.type === 'uri' ? namedNode(b.value)
    : b.type === 'bnode' ? blankNode(scope + b.value)
    : literal(b.value, b['xml:lang'] || (b.datatype ? namedNode(b.datatype) : undefined));
  const quads: Quad[] = [];
  const focus = new Set<string>();
  for (const r of rows) {
    if (!r.focus || r.focus.type !== 'uri') continue;
    focus.add(r.focus.value);
    const s = namedNode(r.focus.value);
    if (r.p1?.type !== 'uri') continue;
    const p1 = namedNode(r.p1.value);
    if (r.v1) quads.push(quad(s, p1, term(r.v1) as never));
    else if (r.n1 && r.p2?.type === 'uri' && r.v2) {
      const n1 = term(r.n1);
      quads.push(quad(s, p1, n1 as never), quad(n1 as never, namedNode(r.p2.value), term(r.v2) as never));
    }
  }
  return { quads: dedupe(quads), focus: [...focus] };
}

function dedupe(quads: Quad[]): Quad[] {
  const seen = new Set<string>();
  return quads.filter(q => {
    const k = `${q.subject.termType}${q.subject.value} ${q.predicate.value} ${q.object.termType}${q.object.value}${'language' in q.object ? q.object.language : ''}${'datatype' in q.object ? q.object.datatype.value : ''}`;
    return !seen.has(k) && !!seen.add(k);
  });
}

/** For each focus node, the required fields it has no value for. */
export function missingFields(view: ViewSettings, quads: Quad[], focus: string[]): Map<string, string[][]> {
  const out = new Map<string, string[][]>();
  const required = view.fields.filter(f => f.required);
  if (!required.length) return out;
  const objects = new Map<string, Quad[]>();
  for (const q of quads) objects.set(q.subject.value, [...(objects.get(q.subject.value) ?? []), q]);
  const reach = (subject: string, path: readonly string[]): boolean => {
    const [p, ...rest] = path;
    return (objects.get(subject) ?? []).some(q => q.predicate.value === p && (!rest.length || reach(q.object.value, rest)));
  };
  for (const c of focus) {
    const lacks = required.filter(f => !reach(c, f.path)).map(f => [...f.path]);
    if (lacks.length) out.set(c, lacks);
  }
  return out;
}
