import MiniSearch from 'minisearch';
import { iriText, isPristine, readDesign, withDesign } from '../design.ts';
import { termToSparql, type Parameters, type TableArgument, type Term } from '../sparql/params.ts';
import type { Row } from '../term.ts';

/**
 * A form: a page for entering or editing one record, whose save runs one SPARQL update.
 *
 * The form's settings generate two queries. The read query fetches one record's values, one row
 * per value, labelled with the field it belongs to. The write query is a `DELETE … INSERT …
 * WHERE` update: each field adds a `VALUES` parameter for what the person typed, an `OPTIONAL`
 * that binds the value stored now, a line in each template, and its checks as `FILTER`s. A value
 * a check refuses leaves the `WHERE` clause with no solutions, so the update writes nothing.
 *
 * Everything a person types is an argument. What the designer chose (properties, patterns,
 * datatypes, a fixed option list, graphs) is written into the text, as in every designed query
 * (see design.ts). docs/forms.md describes the queries.
 */

export type FieldKind = 'text' | 'number' | 'date' | 'iri' | 'choice';

/** Where a form or a group writes. */
export type GraphChoice =
  | { kind: 'default' }
  | { kind: 'named'; iri: string }
  /** The record's own graph, named by the record's IRI. */
  | { kind: 'record' }
  /** One of a list, chosen by the person saving. */
  | { kind: 'choose'; iris: string[] };

export interface OptionRow { value: Term; label?: string }

/** Where a choice's options come from. */
export type OptionsQuery =
  /** Values the designer typed. Always fixed. */
  | { kind: 'list' }
  /** The concepts of a concept scheme. */
  | { kind: 'scheme'; scheme: string }
  /** The instances of a class. */
  | { kind: 'class'; class: string }
  /** A SELECT returning ?value and optionally ?label; for live options it reads the typed text as `VALUES ?q { UNDEF }`. */
  | { kind: 'sparql'; text: string };

export interface FieldOptions {
  query: OptionsQuery;
  /** Fixed: read when the form is saved and kept in it. Live: read as the person types. */
  when: 'fixed' | 'live';
  /** The source key (see the app's runner.ts) the options are read from; the form's own source when absent. */
  source?: string;
  /** Fixed options as last read, or as typed for a list. */
  rows?: OptionRow[];
  /** When fixed options were last read, as an ISO date-time. */
  read?: string;
}

export interface FormField {
  /** The field's variable name in the queries: a letter, then letters, digits or underscores. */
  id: string;
  label: string;
  property: string;
  /** Written as `?value property ?record` instead of `?record property ?value`. */
  inverse?: boolean;
  /** The group whose node the field describes; the record itself when absent. */
  group?: string;
  kind: FieldKind;
  /** For text, number and date: the datatype. xsd:string, xsd:integer and xsd:date when absent. */
  datatype?: string;
  /** For text: a language tag, which replaces the datatype. */
  lang?: string;
  required?: boolean;
  repeats?: boolean;
  /** For text: a regular expression the whole value must match. See `patternProblem`. */
  pattern?: string;
  /** For number and date: bounds, as lexical forms of the datatype. */
  min?: string;
  max?: string;
  /** For choice. */
  options?: FieldOptions;
  /** For choice: how it is drawn. Chosen from the number of options when absent. */
  control?: 'dropdown' | 'radio' | 'autocomplete';
  /** A value every save writes, such as the scheme a concept is in. The form does not show the field, and the value is in the query text, not a parameter. */
  fixed?: Term;
}

/** A node the record links to, such as an address, whose fields are drawn as one fieldset. */
export interface FormGroup {
  id: string;
  label: string;
  property: string;
  /** Written as the node's rdf:type when present. */
  class?: string;
  /** Where the group's triples go; the form's graph when absent. */
  graph?: GraphChoice;
}

export interface FormDesign {
  title: string;
  /** The class each record is written as. */
  class: string;
  /** New records are this base followed by a UUID. */
  base: string;
  graph: GraphChoice;
  /** Whether a save records who saved, from sqlib's `?authUser` slot. Such a form saves only through a sqlib server. */
  contributor: boolean;
  groups: FormGroup[];
  fields: FormField[];
}

export const XSD = 'http://www.w3.org/2001/XMLSchema#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const DCT = 'http://purl.org/dc/terms/';

/** The options a fixed choice shows as a dropdown or buttons; more are an autocomplete. */
export const DROPDOWN_MAX = 15;
/** The designer preselects fixed options when the options query returns at most this many rows. */
export const FIXED_MAX = 1000;

/** The record metadata a save writes, as pseudo-fields of the read query. */
export const META_FIELDS = {
  created: DCT + 'created',
  modified: DCT + 'modified',
  contributor: DCT + 'contributor',
  conformsTo: DCT + 'conformsTo',
} as const;

const ID = /^[A-Za-z][A-Za-z0-9_]*$/;
/** Variable names the generated queries use for themselves. */
const RESERVED = new Set(['s', 'g', 'now', 'form', 'authUser', 'field', 'value', 'graph', 'created']);

/** The datatype a field's values have, or undefined for IRIs and language-tagged text. */
export function datatypeOf(f: FormField): string | undefined {
  if (f.kind === 'iri' || f.kind === 'choice') return undefined;
  if (f.kind === 'text' && f.lang) return undefined;
  return f.datatype ?? (f.kind === 'number' ? XSD + 'integer' : f.kind === 'date' ? XSD + 'date' : XSD + 'string');
}

// ---------- patterns ----------

/**
 * Why a pattern cannot be used, or undefined when it can. The same pattern is tested in the
 * browser with RegExp and in the write query with SPARQL's REGEX, so it must mean the same in
 * both. SPARQL uses XPath's syntax; Oxigraph evaluates it with Rust's regex crate, which has no
 * lookaround or backreferences, and XPath has no \b. Named groups and flags are left out too.
 */
export function patternProblem(p: string): string | undefined {
  if (!p) return undefined;
  try { new RegExp(p, 'u'); } catch (e) { return (e as Error).message.replace(/^Invalid regular expression: /, ''); }
  if (/\(\?<?[=!]/.test(p)) return 'Lookahead and lookbehind are not supported by SPARQL REGEX';
  if (/\\[1-9]|\\k</.test(p)) return 'Backreferences are not supported by SPARQL REGEX';
  if (/\(\?</.test(p)) return 'Named groups are not supported by SPARQL REGEX';
  if (/\\[bB]/.test(p)) return '\\b is not supported by SPARQL REGEX';
  // JavaScript reads these as ASCII; XPath and Rust's regex as Unicode classes, so the update would take digits or letters of other scripts that the browser refuses.
  if (/\\[dDwWsS]/.test(p)) return 'Use [0-9], [A-Za-z0-9_] or a space: \\d, \\w and \\s match more in SPARQL than in the browser';
  if (/\(\?[a-z]/i.test(p)) return 'Inline flags are not supported';
  // An HTML pattern attribute compiles with the v flag, which refuses some classes the u flag takes, such as [a-z-].
  try { new RegExp(p, 'v'); } catch { return 'Not valid as an HTML pattern: escape - ( ) [ ] { } / | in a class'; }
  return undefined;
}

/** The pattern anchored to the whole value: JavaScript's test and SPARQL's REGEX both match anywhere. An HTML `pattern` attribute anchors it the same way itself. */
export const anchored = (p: string) => `^(?:${p})$`;

/**
 * The lexical forms of the XSD datatypes a form checks, as patterns that an HTML `pattern`
 * attribute, JavaScript's RegExp and SPARQL's REGEX read alike: no \d (XPath's matches any
 * Unicode digit, JavaScript's only 0-9), no shorthand classes, no lookaround. They check the
 * form of a value, not the calendar: 2026-02-30 matches xsd:date. The browser also checks dates
 * against the calendar; the update does not.
 */
export const LEXICAL: Record<string, string> = {
  [XSD + 'integer']: '[+\\-]?[0-9]+',
  [XSD + 'nonNegativeInteger']: '[+]?[0-9]+',
  [XSD + 'positiveInteger']: '[+]?0*[1-9][0-9]*',
  [XSD + 'decimal']: '[+\\-]?([0-9]+([.][0-9]*)?|[.][0-9]+)',
  [XSD + 'double']: '[+\\-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+\\-]?[0-9]+)?',
  [XSD + 'float']: '[+\\-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+\\-]?[0-9]+)?',
  [XSD + 'boolean']: 'true|false|1|0',
  [XSD + 'date']: '-?[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])',
  [XSD + 'dateTime']: '-?[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?(Z|[+\\-][0-9]{2}:[0-9]{2})?',
  [XSD + 'time']: '([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?(Z|[+\\-][0-9]{2}:[0-9]{2})?',
  [XSD + 'gYear']: '-?[0-9]{4}',
};

const NUMERIC = new Set(['integer', 'nonNegativeInteger', 'positiveInteger', 'decimal', 'double', 'float'].map(t => XSD + t));

/**
 * The attributes of a field's HTML input: the first of the three places a check runs. The browser
 * uses them for the keyboard it offers, its date picker, `:invalid` and what a screen reader
 * announces; the page still checks every value with `toTerm` and `checkTerm`, and the update
 * checks it again with the same patterns (see `guards`).
 */
export interface InputAttrs { type: string; inputmode?: string; pattern?: string; required: boolean; min?: string; max?: string; lang?: string }

export function inputAttrs(f: FormField): InputAttrs {
  const dt = datatypeOf(f);
  const required = !!f.required && !f.repeats;
  if (f.kind === 'date' && dt === XSD + 'date') return { type: 'date', required, min: f.min, max: f.max };
  if (f.kind === 'iri') return { type: 'url', required };
  if (f.kind === 'number') return { type: 'text', inputmode: dt === XSD + 'integer' || dt?.endsWith('Integer') ? 'numeric' : 'decimal', pattern: dt ? LEXICAL[dt] : undefined, required };
  return { type: 'text', pattern: f.pattern || (dt ? LEXICAL[dt] : undefined), required, ...(f.lang ? { lang: f.lang } : {}) };
}

// ---------- values ----------

/** A typed value as a term of the field's type, or the reason it is not one. */
export function toTerm(f: FormField, raw: string): { term?: Term; error?: string } {
  const v = raw.trim();
  if (!v) return {};
  if (f.kind === 'iri') {
    if (!/^[a-z][a-z0-9+.-]*:[^\s<>"{}|^`\\]*$/i.test(v)) return { error: 'Not an IRI' };
    return { term: { type: 'uri', value: v } };
  }
  const dt = datatypeOf(f);
  const lex = dt ? LEXICAL[dt] : undefined;
  if (lex && !new RegExp(anchored(lex), 'v').test(v)) {
    if (dt && NUMERIC.has(dt)) return { error: /integer/i.test(dt) ? 'Not a whole number' : 'Not a number' };
    return { error: dt === XSD + 'date' ? 'Not a date' : `Not an ${dt!.slice(XSD.length)}` };
  }
  // The calendar, which the lexical pattern does not check: 2026-02-30 is refused here only.
  if (dt === XSD + 'date' && new Date(`${v.replace(/^-/, '')}T00:00:00Z`).toISOString().slice(0, 10) !== v.replace(/^-/, '')) return { error: 'Not a date' };
  return { term: f.lang ? { type: 'literal', value: v, lang: f.lang } : { type: 'literal', value: v, datatype: dt } };
}

const compare = (f: FormField, a: string, b: string) => (f.kind === 'number' ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0);

/** Why a value is refused by the field's checks, or undefined. The write query holds the same checks. */
export function checkTerm(f: FormField, t: Term): string | undefined {
  if (f.kind === 'choice') {
    const rows = f.options?.when === 'fixed' ? f.options.rows : undefined;
    if (rows && !rows.some(r => sameTerm(r.value, t))) return 'Not one of the options';
    return undefined;
  }
  if (t.type !== 'literal') return undefined;
  if (f.pattern && !patternProblem(f.pattern) && !new RegExp(anchored(f.pattern), 'v').test(t.value)) return 'Does not match the pattern';
  if (f.min && compare(f, t.value, f.min) < 0) return `Less than ${f.min}`;
  if (f.max && compare(f, t.value, f.max) > 0) return `More than ${f.max}`;
  return undefined;
}

export const sameTerm = (a: Term, b: Term) => a.type === b.type && a.value === b.value
  && (a.type === 'uri' || (b.type === 'literal' && (a.lang ?? '') === (b.lang ?? '') && (a.lang ? true : (a.datatype ?? XSD + 'string') === (b.datatype ?? XSD + 'string'))));

// ---------- design problems ----------

/** Why the design cannot generate its queries, or undefined. */
export function designProblem(d: FormDesign): string | undefined {
  const ids = new Set<string>();
  for (const x of [...d.groups, ...d.fields]) {
    if (!ID.test(x.id)) return `"${x.id}" is not a usable name: use letters, digits and underscores, starting with a letter`;
    if (RESERVED.has(x.id) || x.id.endsWith('_old') || x.id.endsWith('_g') || x.id.endsWith('_new') || x.id.endsWith('_in')) return `"${x.id}" is a name the queries use`;
    if (ids.has(x.id)) return `Two fields are named "${x.id}"`;
    ids.add(x.id);
  }
  // Each field deletes every stored value of its property on its node, so two fields with one property would delete each other's values.
  const seen = new Map<string, string>();
  for (const f of d.fields) {
    if (!f.property) continue;
    const key = `${f.group ?? ''} ${f.inverse ? '^' : ''}${f.property}`;
    const other = seen.get(key);
    if (other) return `${other} and ${f.label} write the same property`;
    seen.set(key, f.label);
  }
  for (const f of d.fields) {
    if (f.group && !d.groups.some(g => g.id === f.group)) return `${f.label} is in a group that does not exist`;
    if (f.pattern) { const p = patternProblem(f.pattern); if (p) return `${f.label}: ${p}`; }
  }
  const choices = [d.graph, ...d.groups.map(x => x.graph)].filter((g): g is GraphChoice & { kind: 'choose' } => g?.kind === 'choose');
  if (choices.some(g => !g.iris.length)) return 'A graph chosen when saving needs at least one graph to choose from';
  if (choices.some(g => !sameGraph(g, choices[0]))) return 'A form and its groups can choose from one list of graphs only';
  return undefined;
}

// ---------- the queries ----------

const v = (name: string) => `?${name}`;
const indent = (lines: string[], by = '  ') => lines.map(l => by + l);

/** A string literal for query text. */
const str = (s: string) => termToSparql({ type: 'literal', value: s });

interface Block {
  /** Wraps triples for the INSERT template. */
  ins(triples: string[]): string[];
  /** The OPTIONAL pattern that binds an old value, and the DELETE template that removes it. `key` names the graph variable when the graph is chosen. */
  old(key: string, triple: string): { where: string; del: string };
  /** A FILTER on the chosen graph, once per operation. */
  filter?: string;
}

function block(g: GraphChoice): Block {
  const wrap = (graph: string) => (triples: string[]) => (triples.length ? [`GRAPH ${graph} {`, ...indent(triples), '}'] : []);
  switch (g.kind) {
    case 'default':
      return { ins: t => t, old: (_k, t) => ({ where: `OPTIONAL { ${t} }`, del: t }) };
    case 'named':
      return { ins: wrap(iriText(g.iri)), old: (_k, t) => ({ where: `OPTIONAL { GRAPH ${iriText(g.iri)} { ${t} } }`, del: `GRAPH ${iriText(g.iri)} { ${t} }` }) };
    case 'record':
      return { ins: wrap('?s'), old: (_k, t) => ({ where: `OPTIONAL { GRAPH ?s { ${t} } }`, del: `GRAPH ?s { ${t} }` }) };
    case 'choose': {
      const list = g.iris.map(iriText).join(', ');
      return {
        ins: wrap('?g'),
        old: (k, t) => ({ where: `OPTIONAL { GRAPH ?${k}_g { ${t} } FILTER(?${k}_g IN (${list})) }`, del: `GRAPH ?${k}_g { ${t} }` }),
        filter: `FILTER(?g IN (${list}))`,
      };
    }
  }
}

const sameGraph = (a: GraphChoice, b: GraphChoice) => JSON.stringify(a) === JSON.stringify(b);

/** The graph choices a design uses that are chosen when saving: at most one, shared through `?g`. */
function chosen(d: FormDesign): GraphChoice | undefined {
  return [d.graph, ...d.groups.map(g => g.graph)].find((g): g is GraphChoice => g?.kind === 'choose');
}

const SKOS_MEMBER = '(<http://www.w3.org/2004/02/skos/core#inScheme>|<http://www.w3.org/2004/02/skos/core#topConceptOf>|^<http://www.w3.org/2004/02/skos/core#hasTopConcept>)';

const subjectOf = (f: FormField) => v(f.group ?? 's');
const tripleOf = (f: FormField, value: string) => f.inverse ? `${value} ${iriText(f.property)} ${subjectOf(f)} .` : `${subjectOf(f)} ${iriText(f.property)} ${value} .`;

/** The FILTER lines that check one field's value. They all hold when the value is unbound, except Required. */
function guards(f: FormField, repeat = false): string[] {
  const x = v(f.id);
  const out: string[] = [];
  const unless = (cond: string) => out.push(`FILTER(!BOUND(${x}) || ${cond})`);
  if (f.required && !repeat) out.push(`FILTER(BOUND(${x}))`);
  if (f.kind === 'iri') unless(`isIRI(${x})`);
  else if (f.kind === 'choice') {
    const o = f.options;
    const rows = o?.when === 'fixed' || o?.query.kind === 'list' ? o.rows : undefined;
    if (rows?.length) unless(`${x} IN (${rows.map(r => termToSparql(r.value)).join(', ')})`);
    // Live options read from the source written to can be checked there. Both the default graph and the named graphs are read, as a store in the page keeps documents in named graphs.
    else if (o?.when === 'live' && !o.source && o.query.kind === 'scheme' && o.query.scheme) {
      const m = `${x} ${SKOS_MEMBER} ${iriText(o.query.scheme)}`;
      unless(`EXISTS { { ${m} } UNION { GRAPH ?${f.id}_in { ${m} } } }`);
    } else if (o?.when === 'live' && !o.source && o.query.kind === 'class' && o.query.class) {
      const m = `${x} a ${iriText(o.query.class)}`;
      unless(`EXISTS { { ${m} } UNION { GRAPH ?${f.id}_in { ${m} } } }`);
    }
  } else {
    const dt = datatypeOf(f);
    const lex = dt ? LEXICAL[dt] : undefined;
    unless(dt ? `DATATYPE(${x}) = ${iriText(dt)}${lex ? ` && REGEX(STR(${x}), ${str(anchored(lex))})` : ''}` : `LANGMATCHES(LANG(${x}), ${str(f.lang ?? '')})`);
    if (f.kind === 'text' && f.pattern) unless(`REGEX(STR(${x}), ${str(anchored(f.pattern))})`);
    const bound = (s: string) => termToSparql({ type: 'literal', value: s, datatype: dt });
    if (f.min) unless(`${x} >= ${bound(f.min)}`);
    if (f.max) unless(`${x} <= ${bound(f.max)}`);
  }
  return out;
}

/** The parts of the WHERE clause every operation shares: the record, the groups' nodes, the single-valued fields and their checks. */
function shared(d: FormDesign, blocks: Map<string, Block>, choice: GraphChoice | undefined): { where: string[]; del: string[] } {
  const where = ['VALUES ?s { UNDEF }'];
  const del: string[] = [];
  for (const g of d.groups) where.push(`VALUES ?${g.id}_new { UNDEF }`);
  for (const f of d.fields) if (!f.repeats || f.fixed) where.push(f.fixed ? `BIND(${termToSparql(f.fixed)} AS ${v(f.id)})` : `VALUES ${v(f.id)} { UNDEF }`);
  where.push('VALUES (?now ?form) { (UNDEF UNDEF) }');
  if (choice) where.push('VALUES ?g { UNDEF }', block(choice).filter!);
  if (d.contributor) where.push('VALUES ?authUser { UNDEF }');
  for (const g of d.groups) {
    const o = blocks.get(g.id)!.old(g.id, `?s ${iriText(g.property)} ?${g.id}_old .`);
    where.push(o.where, `BIND(COALESCE(?${g.id}_old, ?${g.id}_new) AS ?${g.id})`);
    del.push(o.del);
  }
  for (const f of d.fields) if (!f.repeats && !f.fixed) where.push(...guards(f));
  return { where, del };
}

/** The write query's text, without the settings line. */
function writeText(d: FormDesign): string {
  const problem = designProblem(d);
  if (problem) throw new Error(problem);
  const blocks = new Map<string, Block>([['', block(d.graph)], ...d.groups.map(g => [g.id, block(g.graph ?? d.graph)] as [string, Block])]);
  const blockOf = (f: FormField) => blocks.get(f.group ?? '')!;
  const choice = chosen(d);
  const base = shared(d, blocks, choice);
  const form = blocks.get('')!;
  const moves = choice !== undefined;

  // The main operation: the record's type, its single-valued fields, its groups' links and its metadata.
  const del: string[] = [...base.del];
  const where: string[] = [...base.where];
  const insBy = new Map<string, string[]>();
  const add = (key: string, t: string) => insBy.set(key, [...(insBy.get(key) ?? []), t]);
  add('', `?s a ${iriText(d.class)} .`);
  if (moves && form.filter) { const o = form.old('type', `?s a ${iriText(d.class)} .`); where.push(o.where); del.push(o.del); }
  for (const g of d.groups) {
    add('', `?s ${iriText(g.property)} ?${g.id} .`);
    if (!g.class) continue;
    add(g.id, `?${g.id} a ${iriText(g.class)} .`);
    const b = blocks.get(g.id)!;
    if (b.filter) { const o = b.old(`${g.id}_type`, `?${g.id} a ${iriText(g.class)} .`); where.push(o.where); del.push(o.del); }
  }
  for (const f of d.fields) {
    if (f.repeats && !f.fixed) continue;
    const o = blockOf(f).old(f.id, tripleOf(f, `?${f.id}_old`));
    where.push(o.where);
    del.push(o.del);
    add(f.group ?? '', tripleOf(f, v(f.id)));
  }
  const meta: [string, string, string][] = [
    ['created', META_FIELDS.created, '?created'],
    ['modified', META_FIELDS.modified, '?now'],
    ['conformsTo', META_FIELDS.conformsTo, '?form'],
    ...(d.contributor ? [['contributor', META_FIELDS.contributor, '?authUser'] as [string, string, string]] : []),
  ];
  for (const [k, p, value] of meta) {
    const o = form.old(k, `?s ${iriText(p)} ?${k}_old .`);
    where.push(o.where);
    del.push(o.del);
    add('', `?s ${iriText(p)} ${value} .`);
  }
  where.push('BIND(COALESCE(?created_old, ?now) AS ?created)');
  const ins = [...blocks].flatMap(([key, b]) => b.ins(insBy.get(key) ?? []));
  const ops = [op(del, ins, where)];

  // One operation per repeating field, so two of them do not multiply each other's rows.
  for (const f of d.fields) {
    if (!f.repeats || f.fixed) continue;
    const b = blockOf(f);
    const o = b.old(f.id, tripleOf(f, `?${f.id}_old`));
    ops.push(op([o.del], b.ins([tripleOf(f, v(f.id))]), [...base.where, `VALUES ${v(f.id)} { UNDEF }`, o.where, ...guards(f, true)]));
  }
  return ops.join(' ;\n');
}

function op(del: string[], ins: string[], where: string[]): string {
  return ['DELETE {', ...indent(del), '}', 'INSERT {', ...indent(ins), '}', 'WHERE {', ...indent(where), '}'].join('\n');
}

/** The read query's text, without the settings line: one row per stored value, with ?field naming the field. */
function readText(d: FormDesign): string {
  const problem = designProblem(d);
  if (problem) throw new Error(problem);
  const graphOf = (g: GraphChoice, triple: string): string[] => {
    switch (g.kind) {
      case 'default': return [triple];
      case 'named': return [`GRAPH ${iriText(g.iri)} { ${triple} }`];
      case 'record': return [`GRAPH ?s { ${triple} }`];
      case 'choose': return [`GRAPH ?graph { ${triple} }`, `FILTER(?graph IN (${g.iris.map(iriText).join(', ')}))`];
    }
  };
  const groupGraph = (id?: string) => (id ? d.groups.find(g => g.id === id)?.graph ?? d.graph : d.graph);
  const branches: string[][] = [];
  const branch = (field: string, lines: string[]) => branches.push([...lines, `BIND(${str(field)} AS ?field)`]);
  for (const g of d.groups) branch(g.id, graphOf(groupGraph(g.id), `?s ${iriText(g.property)} ?value .`));
  for (const f of d.fields) {
    const own = f.inverse ? `?value ${iriText(f.property)} ?node .` : `?node ${iriText(f.property)} ?value .`;
    if (!f.group) { branch(f.id, graphOf(d.graph, own.replace('?node', '?s'))); continue; }
    const g = d.groups.find(x => x.id === f.group)!;
    branch(f.id, [...graphOf(groupGraph(g.id), `?s ${iriText(g.property)} ?node .`), ...graphOf(groupGraph(g.id), own)]);
  }
  for (const [k, p] of Object.entries(META_FIELDS)) {
    if (k === 'contributor' && !d.contributor) continue;
    branch(`_${k}`, graphOf(d.graph, `?s ${iriText(p)} ?value .`));
  }
  const body = branches.map((b, i) => [...(i ? ['UNION'] : []), '{', ...indent(b), '}']).flat();
  return ['SELECT ?field ?value ?graph WHERE {', '  VALUES ?s { UNDEF }', ...indent(body), '}'].join('\n');
}

/** The write query: the update a save runs, with the design as its settings line. */
export const formWriteQuery = (d: FormDesign): string => withDesign('form', d, writeText(d), 2);

/** The read query: one record's stored values. It carries the design too, so either query defines the form. */
export const formReadQuery = (d: FormDesign): string => withDesign('form', d, readText(d), 2);

export const readFormDesign = (query: string): FormDesign | undefined => readDesign<FormDesign>(query, 'form');

export const formIsPristine = (query: string): boolean => isPristine<FormDesign>(query, 'form', formWriteQuery);

// ---------- arguments and results ----------

/** What a save sends. `values` holds each field's terms; an empty list leaves the field empty, which deletes its stored values. */
export interface FormSave {
  record: string;
  /** Each group's node: the one read with the record, else a new IRI. */
  nodes: Record<string, string>;
  values: Record<string, Term[]>;
  /** The form's IRI, written as dcterms:conformsTo. */
  form: string;
  /** The save's time, as an xsd:dateTime lexical form. */
  now: string;
  /** The graph chosen, when the form's graph is chosen when saving. */
  graph?: string;
}

const one = (name: string, t: Term | undefined): TableArgument => ({ vars: [name], rows: [t ? { [name]: t } : {}] });

/**
 * The write query's arguments. An empty field is passed as one row with the variable unbound, not
 * as no rows: no rows would leave the WHERE clause with no solutions and write nothing at all.
 */
export function formWriteArgs(d: FormDesign, s: FormSave): Parameters {
  const tables: TableArgument[] = [one('s', { type: 'uri', value: s.record })];
  for (const g of d.groups) tables.push(one(`${g.id}_new`, { type: 'uri', value: s.nodes[g.id] }));
  for (const f of d.fields) {
    if (f.fixed && !f.repeats) continue;
    const terms = s.values[f.id] ?? [];
    if (f.repeats && terms.length) tables.push({ vars: [f.id], rows: terms.map(t => ({ [f.id]: t })) });
    else tables.push(one(f.id, terms[0]));
  }
  tables.push({ vars: ['now', 'form'], rows: [{ now: { type: 'literal', value: s.now, datatype: XSD + 'dateTime' }, form: { type: 'uri', value: s.form } }] });
  if (chosen(d)) tables.push(one('g', s.graph ? { type: 'uri', value: s.graph } : undefined));
  return { tables };
}

export const formReadArgs = (record: string): Parameters => ({ tables: [one('s', { type: 'uri', value: record })] });

/** A record as the read query returns it. */
export interface FormRecord {
  values: Record<string, Term[]>;
  nodes: Record<string, string>;
  /** The graph the record was read from, when the form's graph is chosen when saving. */
  graph?: string;
  created?: string;
  modified?: string;
  contributor?: string;
}

const asTerm = (b: Row[string]): Term | undefined => {
  if (!b) return undefined;
  if (b.type === 'uri') return { type: 'uri', value: b.value };
  if (b.type === 'literal' || (b.type as string) === 'typed-literal') return { type: 'literal', value: b.value, ...(b['xml:lang'] ? { lang: b['xml:lang'] } : { datatype: b.datatype ?? XSD + 'string' }) };
  return undefined;
};

export function readFormRecord(d: FormDesign, rows: Row[]): FormRecord {
  const out: FormRecord = { values: {}, nodes: {} };
  for (const r of rows) {
    const field = r.field?.value, t = asTerm(r.value);
    if (!field || !t) continue;
    if (r.graph?.type === 'uri') out.graph ??= r.graph.value;
    if (field.startsWith('_')) {
      const k = field.slice(1) as 'created' | 'modified' | 'contributor';
      if (k === 'created' || k === 'modified' || k === 'contributor') out[k] = t.value;
      continue;
    }
    if (d.groups.some(g => g.id === field)) { if (t.type === 'uri') out.nodes[field] ??= t.value; continue; }
    const list = (out.values[field] ??= []);
    if (!list.some(x => sameTerm(x, t))) list.push(t);
  }
  return out;
}

/** The design for a new form on a class, with no fields. */
export const emptyForm = (cls: string, title: string): FormDesign => ({
  title, class: cls, base: 'urn:uuid:', graph: { kind: 'default' }, contributor: false, groups: [], fields: [],
});

/** A field name from a label or property: letters, digits and underscores, starting with a letter, unique among `taken`. */
export function fieldId(from: string, taken: Iterable<string>): string {
  const local = from.replace(/.*[/#:]/, '') || from;
  let base = local.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^[^A-Za-z]+/, '').replace(/_+$/, '') || 'field';
  if (RESERVED.has(base) || /_(old|g|new|in)$/.test(base)) base = `${base}_f`;
  const used = new Set(taken);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}${n}`;
  return id;
}

/**
 * A search over fixed options, for an autocomplete: MiniSearch with prefix matching, and fuzzy
 * matching for words of five letters or more, over each option's label and value.
 */
export function optionSearch(rows: OptionRow[]): (q: string, limit?: number) => OptionRow[] {
  const ms = new MiniSearch<{ id: number; label: string; value: string }>({
    fields: ['label', 'value'],
    searchOptions: { prefix: true, fuzzy: t => (t.length >= 5 ? 1 : 0), boost: { label: 3 }, combineWith: 'AND' },
  });
  ms.addAll(rows.map((r, id) => ({ id, label: r.label ?? '', value: r.value.value.replace(/.*[/#:]/, '') })));
  return (q, limit = 10) => (q.trim() ? ms.search(q).slice(0, limit).map(h => rows[h.id as number]) : rows.slice(0, limit));
}
