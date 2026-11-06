import { dedupe, namedNode, quad, termReader as bindingReader, type BlankNode, type Quad, type Row } from './term.ts';
import { isPristine, readDesign, withDesign } from './design.ts';
import { defaultPart, withParts, PARTS, type Part, type ReadRoles } from './roles.ts';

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

/**
 * Where a shown property appears: the byline under a card's label on the canvas, the byline
 * under a row in Browse, a column in List, a row in the details panel, or nowhere but the filter.
 */
export type Surface = 'canvas' | 'browse' | 'list' | 'details' | 'search';
export const SURFACES: Surface[] = ['canvas', 'browse', 'list', 'details', 'search'];

/**
 * One step of a property path: a property, read forwards or, when `inverse`, from object to
 * subject, taken once, one or more times (`+`), zero or more times (`*`) or optionally (`?`).
 */
export interface PathStep {
  p: string;
  inverse?: boolean;
  mod?: '+' | '*' | '?';
}

/**
 * One field of a view: a property path of one or two steps, and how its values are used.
 *
 * A path field has `steps`: a SPARQL property path of any length, with inverse, repeated and
 * optional steps. SPARQL cannot bind a path to a variable, so a path field is written into the
 * query as its own UNION branch. Its rows bind `?p1` to the field's key (`pathKey`), an IRI that
 * stands for the path, and `?v1` to each value the path reaches, so the rest of wrybill reads a
 * path field as one property.
 */
export interface Field {
  /** The property, or the two properties of a two-step field, or for a path field its key. */
  path: [string] | [string, string];
  /** For a path field, its steps. */
  steps?: PathStep[];
  /** For a path field, the name shown for it, such as a column heading. */
  name?: string;
  role: Exclude<Role, 'ignore'>;
  /** Concepts without a value are marked, not hidden. */
  required?: boolean;
  /**
   * For a card, details or search field, the surfaces that show it. Absent in views saved before
   * surfaces existed; `surfacesOf` gives their meaning then.
   */
  show?: Surface[];
  /**
   * The part the property plays when resources are read (see roles.ts): label, notation, parent
   * and so on, or 'none'. Absent: the SKOS default for the property, if it has one.
   */
  as?: Part | 'none';
}

/** The part a field plays: its own, else what its role meant before parts existed, else the SKOS default. */
export function partOf(f: Field): Part | undefined {
  if (f.as) return f.as === 'none' ? undefined : f.as;
  const p = f.path[0];
  if (f.path.length > 1) return undefined;
  if (f.role === 'label') return 'label';
  if (f.role === 'hierarchy') return p === 'http://www.w3.org/2004/02/skos/core#narrower' ? 'child' : 'parent';
  if (f.role === 'link') return 'link';
  return defaultPart(p);
}

/** The role that fetches a field playing `part` and shown on `show`. */
export function fieldRole(part: Part | undefined, show: Surface[]): Exclude<Role, 'ignore' | 'structure'> {
  if (show.length) return roleFor(show);
  if (part === 'label' || part === 'alt' || part === 'hidden') return 'label';
  if (part === 'parent' || part === 'child') return 'hierarchy';
  if (part === 'link') return 'link';
  return 'search';
}

/** The surfaces a field appears on: its own list, else what its role meant before surfaces existed. */
export function surfacesOf(f: Field): Surface[] {
  if (f.show) return f.show;
  return f.role === 'card' ? ['canvas', 'list'] : f.role === 'details' ? ['details'] : f.role === 'search' ? ['search'] : [];
}

/** The role that fetches a field shown on these surfaces. */
export const roleFor = (show: Surface[]): 'card' | 'details' | 'search' =>
  show.some(s => s === 'canvas' || s === 'browse' || s === 'list') ? 'card' : show.includes('details') ? 'details' : 'search';

export interface ViewSettings {
  /** Fields in the order the query lists them. A property not listed is not fetched. */
  fields: Field[];
  /**
   * Which resources the view is about: the members of a concept scheme (parameter ?scheme), or
   * the instances of a class (parameter ?class). A scheme when absent.
   */
  members?: 'scheme' | 'type';
  /**
   * A SPARQL group graph pattern that binds ?focus, used in place of the scheme's members or the
   * class's instances. It can use the view's parameter, ?scheme or ?class.
   */
  focus?: string;
  /** Prefixes the focus pattern uses, declared at the top of the query. */
  prefixes?: Record<string, string>;
}

/** The prefix of a path field's key. */
export const PATH_KEY = WB + 'path:';

/** A path in SPARQL syntax, each property as `<iri>`, or as `short(iri)` when given. */
export function pathText(steps: readonly PathStep[], short?: (iri: string) => string): string {
  if (!steps.length) throw new Error('A path needs at least one step');
  return steps.map(s => `${s.inverse ? '^' : ''}${short ? short(s.p) : iri(s.p)}${s.mod ?? ''}`).join('/');
}

/**
 * The IRI that stands for a path in a view's rows: one per distinct path, from a 52-bit hash of
 * the path's text, so the key stays short in the query.
 */
export function pathKey(steps: readonly PathStep[]): string {
  const text = pathText(steps);
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return PATH_KEY + ((a >>> 0).toString(36) + ((b >>> 0) & 0xfffff).toString(36)).padStart(10, '0');
}

export const isPathKey = (p: string) => p.startsWith(PATH_KEY);

/** A path field: its key, steps and name, and how it is shown. */
export function pathField(steps: PathStep[], name: string, show: Surface[], opts: { required?: boolean; as?: Part | 'none' } = {}): Field {
  const part = opts.as && opts.as !== 'none' ? opts.as : undefined;
  return {
    path: [pathKey(steps)], steps: steps.map(s => ({ ...s })), name, role: fieldRole(part, show), show,
    ...(opts.required ? { required: true } : {}), ...(opts.as ? { as: opts.as } : {}),
  };
}

/**
 * Whether a focus pattern can go into the query: it names ?focus and its braces balance, so it
 * cannot close the subquery it sits in. Returns the reason when it cannot.
 */
export function focusProblem(pattern: string): string | undefined {
  if (!/\?focus\b/.test(pattern)) return 'The pattern must bind ?focus';
  // Braces inside strings and IRIs do not count.
  const bare = pattern.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|<[^>\s]*>|#[^\n]*/g, '');
  let depth = 0;
  for (const c of bare) {
    if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return 'Unbalanced braces';
  }
  if (depth) return 'Unbalanced braces';
  if (/(?<![:\w?$])(INSERT|DELETE|LOAD|CLEAR|DROP|CREATE|WITH|USING)(?![:\w])/i.test(bare)) return 'Only a graph pattern is allowed';
  return undefined;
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
  // Settings that use paths or a focus pattern are version 2; a view without them is written as before.
  const v2 = view.focus !== undefined || view.fields.some(f => f.steps);
  return withDesign('scheme', view, viewQueryText(view), v2 ? 2 : 1);
}

/** Whether a view query is exactly what the designer writes for the settings it carries. */
export const isPristineView = (query: string) => isPristine<ViewSettings>(query, 'scheme', buildViewQuery);

function viewQueryText(view: ViewSettings): string {
  const fields: Field[] = [
    ...STRUCTURE.filter(p => !view.fields.some(f => samePath(f.path, [p]))).map(p => ({ path: [p], role: 'structure' }) as Field),
    ...view.fields,
  ];
  const cells = (f: Field) => `("${f.role}" ${f.required ? 'true' : 'false'} ${f.path.map(iri).join(' ')})`;
  // A view of a class has no scheme to name; its members are typed, so rdf:type is all the structure it needs.
  const one = fields.filter(f => f.path.length === 1 && !f.steps), two = fields.filter(f => f.path.length === 2);
  const paths = fields.filter(f => f.steps);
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
  // A path cannot be a variable, so each path field is a branch of its own.
  for (const f of paths) {
    if (f.path[0] !== pathKey(f.steps!)) throw new Error(`Path field key does not match its steps: ${f.name ?? f.path[0]}`);
    branches.push(`  {
    VALUES (?role ?required ?p1) {
      ${cells(f)}
    }
    ?focus ${pathText(f.steps!)} ?v1 .
  }`);
  }
  const param = view.members === 'type' ? 'class' : 'scheme';
  if (view.focus !== undefined) {
    const problem = focusProblem(view.focus);
    if (problem) throw new Error(`Focus pattern: ${problem}`);
  }
  const focus = view.focus !== undefined ? `    SELECT DISTINCT ?focus WHERE {
      VALUES ?${param} { UNDEF }
      ${view.focus.trim().split('\n').join('\n      ')}
      FILTER(isIRI(?focus))
    } ORDER BY ?focus LIMIT 0001 OFFSET 0002` : undefined;
  const declared = Object.entries(view.prefixes ?? {}).filter(([k]) => k !== 'skos' && /^[\w-]*$/.test(k)).map(([k, ns]) => `PREFIX ${k}: ${iri(ns)}\n`).join('');
  return `PREFIX skos: <${SKOS}>
${declared}SELECT ?focus ?p1 ?v1 ?n1 ?p2 ?v2 WHERE {
  {
${focus ?? (view.members === 'type' ? `    SELECT DISTINCT ?focus WHERE {
      VALUES ?class { UNDEF }
      ?focus a ?class .
      FILTER(isIRI(?focus))
    } ORDER BY ?focus LIMIT 0001 OFFSET 0002` : `    SELECT DISTINCT ?focus WHERE {
      VALUES ?scheme { UNDEF }
      {
        ?focus skos:inScheme|skos:topConceptOf ?scheme
      } UNION {
        ?scheme skos:hasTopConcept ?focus
      } UNION {
        ?scheme skos:hasTopConcept|^skos:topConceptOf ?top .
        ?focus (skos:broader|^skos:narrower)+ ?top .
      }
    } ORDER BY ?focus LIMIT 0001 OFFSET 0002`)}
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
  // The settings line the designer writes holds the surfaces, which the table cannot.
  const designed = readDesign<ViewSettings>(query, 'scheme');
  if (designed && Array.isArray(designed.fields)) return designed;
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
  /** The canvas byline. */
  card: string[];
  /** The Browse byline. */
  browse: string[];
  /** List columns. */
  list: string[];
  details: string[];
  search: string[];
  link: string[];
  /** First steps of the required fields. */
  required: string[];
  /** Which properties give the label, notation, parent and the other parts, for reading the results. */
  roles: ReadRoles;
  /** For each concept, the paths of the required fields it lacks. */
  missing: Map<string, string[][]>;
  /** The names of the view's path fields, by key: a path field is shown under its name. */
  names: Record<string, string>;
}

/**
 * How to show a view's fields. A two-step field is shown through its first property: the panel
 * shows the intermediate node and its Turtle shows what is under it.
 */
export function viewResult(view: ViewSettings): ViewResult {
  const by = (role: Role) => [...new Set(view.fields.filter(f => f.role === role).map(f => f.path[0]))];
  const on = (s: Surface) => [...new Set(view.fields.filter(f => surfacesOf(f).includes(s)).map(f => f.path[0]))];
  return {
    roles: withParts(Object.fromEntries(PARTS.map(part => [part, view.fields.filter(f => f.path.length === 1 && partOf(f) === part).map(f => f.path[0])]))),
    label: by('label'), card: on('canvas'), browse: on('browse'), list: on('list'), details: on('details'), search: on('search'), link: by('link'),
    required: [...new Set(view.fields.filter(f => f.required).map(f => f.path[0]))],
    missing: new Map(),
    names: Object.fromEntries(view.fields.filter(f => f.steps && f.name).map(f => [f.path[0], f.name!])),
  };
}


/** Turns a view's SELECT rows into triples, and lists the focus nodes in the order they first appear. */
export function viewRowsToQuads(rows: Row[]): { quads: Quad[]; focus: string[] } {
  // Blank node labels are scoped to one response; the reader prefixes them so two pages cannot share one.
  const term = bindingReader();
  const quads: Quad[] = [];
  const focus = new Set<string>();
  for (const r of rows) {
    if (!r.focus || r.focus.type !== 'uri') continue;
    focus.add(r.focus.value);
    const s = namedNode(r.focus.value);
    if (r.p1?.type !== 'uri') continue;
    const p1 = namedNode(r.p1.value);
    if (r.v1) quads.push(quad(s, p1, term(r.v1)));
    else if (r.n1 && r.p2?.type === 'uri' && r.v2) {
      const n1 = term(r.n1);
      quads.push(quad(s, p1, n1));
      if (n1.termType !== 'Literal') quads.push(quad(n1 as BlankNode, namedNode(r.p2.value), term(r.v2)));
    }
  }
  return { quads: dedupe(quads), focus: [...focus] };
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
