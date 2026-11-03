import type { Quad, Term } from './term.ts';
import { compact } from './parse.ts';
import { index, iris, type Index } from './rdf.ts';
import { buildTree, type TreeOptions } from './tree.ts';
import { triplesAbout } from './values.ts';
import type { CardRow, Concept, Expr, ExprPart, Tree, Vocab } from './types.ts';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const OWL = 'http://www.w3.org/2002/07/owl#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const SDO = ['https://schema.org/', 'http://schema.org/'];

const CLASS_KINDS = new Set([OWL + 'Class', RDFS + 'Class']);
const PROPERTY_KINDS = new Set([OWL + 'ObjectProperty', OWL + 'DatatypeProperty', OWL + 'AnnotationProperty', RDF + 'Property']);
const CHARACTERISTICS: [string, string][] = [
  ['FunctionalProperty', 'functional'], ['InverseFunctionalProperty', 'inverse functional'], ['TransitiveProperty', 'transitive'],
  ['SymmetricProperty', 'symmetric'], ['AsymmetricProperty', 'asymmetric'], ['ReflexiveProperty', 'reflexive'], ['IrreflexiveProperty', 'irreflexive'],
];
const FACETS: Record<string, string> = {
  minInclusive: '>=', maxInclusive: '<=', minExclusive: '>', maxExclusive: '<',
  length: 'length', minLength: 'minLength', maxLength: 'maxLength', pattern: 'pattern', langRange: 'langRange',
};

/** The id of the class tree's node for properties with no domain among the classes. */
export const NO_DOMAIN = 'urn:wrybill:no-domain';

/** Most rows a class card shows; the rest are counted in a final row. */
export const MAX_CARD_ROWS = 10;

export interface PropertyUse {
  property: string;
  /** The range as a class expression; empty when the property has none. */
  range: Expr;
  /** For an inherited property, the superclass whose domain it is. */
  from?: string;
}

export interface ClassInfo {
  iri: string;
  /** Named superclasses. */
  superclasses: string[];
  /** Anonymous superclasses: restrictions, unions and so on. */
  restrictions: Expr[];
  equivalents: Expr[];
  disjoint: string[];
  subclasses: string[];
  /** Properties whose domain is this class, or a union that includes it. */
  properties: PropertyUse[];
  /** Properties whose domain is a superclass, nearest superclass first. */
  inherited: PropertyUse[];
  /** Properties whose range is this class, or a union that includes it. */
  rangeOf: string[];
  individuals: string[];
}

export interface PropertyInfo {
  iri: string;
  kind: string;
  domain: Expr[];
  range: Expr[];
  superproperties: string[];
  subproperties: string[];
  inverse: string[];
  characteristics: string[];
}

export interface IndividualInfo {
  iri: string;
  types: string[];
}

/** The parts of an ontology a LODE-style entry or a class card needs, read from a vocabulary's triples. */
export interface OntologyModel {
  classes: Map<string, ClassInfo>;
  properties: Map<string, PropertyInfo>;
  individuals: Map<string, IndividualInfo>;
  /** Properties with no domain among the classes. */
  unattached: PropertyUse[];
  /** The label of an IRI for display: its own label, else its prefixed name, else the full IRI. */
  label: (iri: string) => ExprPart;
}

const kw = (text: string): ExprPart => ({ text, kw: true });
const punct = (text: string): ExprPart => ({ text, punct: true });
const isCompound = (e: Expr) => e.some(p => p.kw);
const wrap = (e: Expr): Expr => (isCompound(e) && !(e[0].punct && e[0].text === '(') ? [punct('('), ...e, punct(')')] : e);
const join = (es: Expr[], sep: ExprPart): Expr => es.flatMap((e, i) => (i ? [sep, ...e] : e));

/** Joins an expression's parts with single spaces, except inside brackets and before commas. */
export function joinExpr(e: Expr, render: (p: ExprPart) => string): string {
  let out = '';
  e.forEach((p, i) => {
    const prev = e[i - 1];
    const tight = !prev || (prev.punct && (prev.text === '(' || prev.text === '{' || prev.text === '[')) ||
      (p.punct && (p.text === ')' || p.text === '}' || p.text === ']' || p.text === ','));
    out += (tight ? '' : ' ') + render(p);
  });
  return out;
}

/** An expression as plain text, as in Manchester syntax. */
export const exprText = (e: Expr) => joinExpr(e, p => p.text);

const cache = new WeakMap<Vocab, OntologyModel>();

/** The ontology model of a vocabulary read as an ontology, built once per vocabulary. */
export function ontologyOf(vocab: Vocab): OntologyModel {
  let m = cache.get(vocab);
  if (!m) cache.set(vocab, (m = readOntology(vocab)));
  return m;
}

const isClass = (c: Concept | undefined) => !!c && !c.group && CLASS_KINDS.has(c.kind ?? '');
const isProperty = (c: Concept | undefined) => !!c && !c.group && PROPERTY_KINDS.has(c.kind ?? '');

function readOntology(vocab: Vocab): OntologyModel {
  const idx: Index = index(vocab.quads);
  const get = (s: string, p: string) => idx.get(s)?.get(p) ?? [];
  const one = (s: string, p: string) => get(s, p)[0] as Term | undefined;

  const label = (iri: string): ExprPart => {
    const c = vocab.concepts.get(iri);
    if (c && !c.unlabelled) return { text: c.label, iri };
    const short = compact(iri, vocab.prefixes);
    return short ? { text: short, iri } : { text: iri, iri, unlabelled: true };
  };

  const list = (head: Term | undefined): Term[] => {
    const out: Term[] = [];
    for (let n = head; n && n.value !== RDF + 'nil' && out.length < 200; n = one(n.value, RDF + 'rest')) {
      const f = one(n.value, RDF + 'first');
      if (!f) break;
      out.push(f);
    }
    return out;
  };

  const literal = (t: Term) => {
    const dt = (t as any).datatype?.value as string | undefined;
    return dt && /#(integer|decimal|double|float|int|long|short|byte|nonNegativeInteger|positiveInteger|boolean)$/.test(dt) ? t.value : JSON.stringify(t.value);
  };

  /** A class or data range expression in Manchester syntax. */
  const expr = (t: Term, depth = 0): Expr => {
    if (t.termType === 'NamedNode') return [label(t.value)];
    if (t.termType === 'Literal') return [{ text: literal(t) }];
    if (t.termType !== 'BlankNode' || depth > 8) return [punct('…')];
    const s = t.value, sub = (x: Term) => wrap(expr(x, depth + 1));
    const on = one(s, OWL + 'onProperty');
    if (on) {
      const P = expr(on, depth + 1);
      const filler = one(s, OWL + 'onClass') ?? one(s, OWL + 'onDataRange');
      for (const [p, k] of [['someValuesFrom', 'some'], ['allValuesFrom', 'only'], ['hasValue', 'value']] as const) {
        const v = one(s, OWL + p);
        if (v) return [...P, kw(k), ...sub(v)];
      }
      for (const [ps, k] of [[['minQualifiedCardinality', 'minCardinality'], 'min'], [['maxQualifiedCardinality', 'maxCardinality'], 'max'], [['qualifiedCardinality', 'cardinality'], 'exactly']] as const) {
        const v = ps.map(p => one(s, OWL + p)).find(Boolean);
        if (v) return [...P, kw(k), { text: v.value }, ...(filler ? sub(filler) : [])];
      }
      if (one(s, OWL + 'hasSelf')) return [...P, kw('Self')];
      return [...P, punct('…')];
    }
    const inv = one(s, OWL + 'inverseOf');
    if (inv) return [kw('inverse'), ...sub(inv)];
    for (const [p, k] of [['unionOf', 'or'], ['intersectionOf', 'and']] as const) {
      const v = one(s, OWL + p);
      if (v) return join(list(v).map(sub), kw(k));
    }
    const not = one(s, OWL + 'complementOf') ?? one(s, OWL + 'datatypeComplementOf');
    if (not) return [kw('not'), ...sub(not)];
    const enumeration = one(s, OWL + 'oneOf');
    if (enumeration) return [punct('{'), ...join(list(enumeration).map(x => expr(x, depth + 1)), punct(',')), punct('}')];
    const dt = one(s, OWL + 'onDatatype');
    if (dt) {
      const facets = list(one(s, OWL + 'withRestrictions')).flatMap(f => {
        const pv = [...(idx.get(f.value) ?? [])].find(([p]) => p.startsWith(XSD));
        return pv ? [[{ text: FACETS[pv[0].slice(XSD.length)] ?? pv[0].slice(XSD.length) }, { text: literal(pv[1][0]) }]] : [];
      });
      return [...expr(dt, depth + 1), punct('['), ...join(facets, punct(',')), punct(']')];
    }
    return [punct('…')];
  };

  /** Named classes in an expression that is a class or a union of classes, as for a domain or range. */
  const members = (t: Term): string[] => {
    if (t.termType === 'NamedNode') return [t.value];
    if (t.termType !== 'BlankNode') return [];
    const u = one(t.value, OWL + 'unionOf');
    return u ? list(u).flatMap(members) : [];
  };

  const domains = (p: string) => [...get(p, RDFS + 'domain'), ...SDO.flatMap(ns => get(p, ns + 'domainIncludes'))];
  const ranges = (p: string) => [...get(p, RDFS + 'range'), ...SDO.flatMap(ns => get(p, ns + 'rangeIncludes'))];
  const rangeExpr = (p: string): Expr => join(ranges(p).map(r => wrap(expr(r))), kw('or'));

  const concepts = [...vocab.concepts.values()];
  const classes = new Map<string, ClassInfo>();
  for (const c of concepts.filter(isClass)) {
    const sup = get(c.iri, RDFS + 'subClassOf');
    classes.set(c.iri, {
      iri: c.iri,
      superclasses: iris(sup).filter(s => s !== c.iri && s !== OWL + 'Thing'),
      restrictions: sup.filter(t => t.termType === 'BlankNode').map(t => expr(t)),
      equivalents: get(c.iri, OWL + 'equivalentClass').filter(t => t.value !== c.iri).map(t => expr(t)),
      disjoint: [...new Set([
        ...iris(get(c.iri, OWL + 'disjointWith')),
        ...vocab.quads.filter(q => q.predicate.value === OWL + 'disjointWith' && q.object.value === c.iri && q.subject.termType === 'NamedNode').map(q => q.subject.value),
      ])].filter(d => d !== c.iri),
      subclasses: [], properties: [], inherited: [], rangeOf: [], individuals: [],
    });
  }
  for (const k of classes.values())
    for (const s of k.superclasses) classes.get(s)?.subclasses.push(k.iri);

  const properties = new Map<string, PropertyInfo>();
  const unattached: PropertyUse[] = [];
  for (const c of concepts.filter(isProperty)) {
    const types = iris(get(c.iri, RDF + 'type'));
    properties.set(c.iri, {
      iri: c.iri,
      kind: c.kind!,
      domain: domains(c.iri).map(t => expr(t)),
      range: ranges(c.iri).map(t => expr(t)),
      superproperties: iris(get(c.iri, RDFS + 'subPropertyOf')).filter(s => s !== c.iri),
      subproperties: [],
      inverse: [...new Set([
        ...iris(get(c.iri, OWL + 'inverseOf')),
        ...vocab.quads.filter(q => q.predicate.value === OWL + 'inverseOf' && q.object.value === c.iri && q.subject.termType === 'NamedNode').map(q => q.subject.value),
      ])],
      characteristics: CHARACTERISTICS.filter(([t]) => types.includes(OWL + t)).map(([, name]) => name),
    });
    const use: PropertyUse = { property: c.iri, range: rangeExpr(c.iri) };
    const ds = domains(c.iri).flatMap(members).filter(d => classes.has(d));
    for (const d of new Set(ds)) classes.get(d)!.properties.push(use);
    if (!ds.length) unattached.push(use);
    for (const r of new Set(ranges(c.iri).flatMap(members))) classes.get(r)?.rangeOf.push(c.iri);
  }
  for (const p of properties.values())
    for (const s of p.superproperties) properties.get(s)?.subproperties.push(p.iri);

  const individuals = new Map<string, IndividualInfo>();
  for (const c of concepts.filter(c => !c.group && c.kind === OWL + 'NamedIndividual')) {
    const types = iris(get(c.iri, RDF + 'type')).filter(t => classes.has(t));
    individuals.set(c.iri, { iri: c.iri, types });
    for (const t of types) classes.get(t)!.individuals.push(c.iri);
  }

  // Inherited properties, breadth first up the named superclasses, so the nearest superclass comes first.
  for (const k of classes.values()) {
    const seen = new Set([k.iri]), own = new Set(k.properties.map(u => u.property));
    let level = k.superclasses;
    while (level.length) {
      const next: string[] = [];
      for (const s of level) {
        if (seen.has(s)) continue;
        seen.add(s);
        const S = classes.get(s);
        if (!S) continue;
        for (const u of S.properties) if (!own.has(u.property)) { own.add(u.property); k.inherited.push({ ...u, from: s }); }
        next.push(...S.superclasses);
      }
      level = next;
    }
  }

  const byLabel = (a: string, b: string) => label(a).text.localeCompare(label(b).text);
  const useByLabel = (a: PropertyUse, b: PropertyUse) => byLabel(a.property, b.property);
  for (const k of classes.values()) {
    k.properties.sort(useByLabel);
    k.subclasses.sort(byLabel);
    k.rangeOf.sort(byLabel);
    k.individuals.sort(byLabel);
  }
  unattached.sort(useByLabel);
  return { classes, properties, individuals, unattached, label };
}

/** Card rows for a class: its properties, then its restrictions, then its individuals. */
export function classRows(model: OntologyModel, iri: string): CardRow[] {
  const k = model.classes.get(iri);
  if (!k) return [];
  const rows: CardRow[] = [
    ...k.properties.map(u => ({ kind: 'property' as const, head: model.label(u.property), tail: u.range })),
    ...k.restrictions.map(restrictionRow),
    ...k.individuals.map(i => ({ kind: 'individual' as const, head: model.label(i), tail: [] })),
  ];
  return capRows(rows);
}

const RESTRICTION_KEYWORDS = new Set(['some', 'only', 'value', 'min', 'max', 'exactly', 'Self']);

/** A restriction splits into its property and the rest; any other expression goes whole into the tail. */
function restrictionRow(e: Expr): CardRow {
  return e[0]?.iri && e[1]?.kw && RESTRICTION_KEYWORDS.has(e[1].text)
    ? { kind: 'restriction', head: e[0], tail: e.slice(1) }
    : { kind: 'restriction', head: kw('⊑'), tail: e };
}

function capRows(rows: CardRow[]): CardRow[] {
  if (rows.length <= MAX_CARD_ROWS) return rows;
  const shown = rows.slice(0, MAX_CARD_ROWS - 1);
  return [...shown, { kind: 'more', head: punct(`+${rows.length - shown.length}`), tail: [] }];
}

/**
 * A tree of an ontology's classes only, for class cards. Each class sits under its first named
 * superclass, with any others as poly links. Its card rows list the properties whose domain is
 * the class, its restrictions and its individuals. Properties with no domain among the classes
 * go on one more top-level node, `NO_DOMAIN`. An object property links each class in its domain
 * to each class in its range, as a related link.
 */
export function buildClassTree(vocab: Vocab, schemeIri?: string, opts: TreeOptions = {}): Tree {
  const model = ontologyOf(vocab);
  const concepts = new Map<string, Concept>();
  const schemes = vocab.schemes.map(s => s.iri);
  for (const c of vocab.concepts.values()) {
    if (!isClass(c)) continue;
    const k = model.classes.get(c.iri)!;
    concepts.set(c.iri, {
      ...c,
      broader: c.broader.filter(b => model.classes.has(b)),
      narrower: c.narrower.filter(n => model.classes.has(n)),
      related: [],
      searchText: [...k.properties.map(u => model.label(u.property).text), ...k.individuals.map(i => model.label(i).text)],
    });
  }
  for (const k of model.classes.values())
    for (const u of k.properties) {
      if (model.properties.get(u.property)?.kind !== OWL + 'ObjectProperty') continue;
      for (const r of u.range) if (r.iri && concepts.has(r.iri) && r.iri !== k.iri) {
        const a = concepts.get(k.iri)!, b = concepts.get(r.iri)!;
        if (!a.related.includes(b.iri)) a.related.push(b.iri);
        if (!b.related.includes(a.iri)) b.related.push(a.iri);
      }
    }
  if (model.unattached.length)
    concepts.set(NO_DOMAIN, {
      iri: NO_DOMAIN, label: 'No domain', group: true, altLabels: [], broader: [], narrower: [], related: [], schemes,
      searchText: model.unattached.map(u => model.label(u.property).text),
    });

  const tree = buildTree({ ...vocab, concepts, collections: [], schemes: vocab.schemes.map(s => ({ ...s, topConcepts: [] })) }, schemeIri, opts);
  let n = 0;
  for (const node of tree.nodes.values()) {
    if (node.id === NO_DOMAIN) node.rows = capRows(model.unattached.map(u => ({ kind: 'property', head: model.label(u.property), tail: u.range })));
    else if (node.concept) { node.rows = classRows(model, node.id); n++; }
  }
  tree.nodes.get(tree.root)!.sub = `${n} class${n === 1 ? '' : 'es'}`;
  return tree;
}

// ---------- entries ----------

export interface EntryField {
  key: string;
  items: Expr[];
}

/** One term as a LODE-style entry: its kind, label, definition and fields, in a fixed order. */
export interface Entry {
  iri: string;
  kind: 'class' | 'property' | 'individual';
  /** The rdf:type that decides its section, such as owl:ObjectProperty. */
  type: string;
  label: ExprPart;
  definition?: string;
  fields: EntryField[];
}

/** The entry for a class, property or individual of the ontology; undefined for anything else. */
export function ontologyEntry(vocab: Vocab, iri: string): Entry | undefined {
  const m = ontologyOf(vocab), c = vocab.concepts.get(iri);
  if (!c) return undefined;
  const names = (ids: string[]) => ids.map(i => [m.label(i)]);
  const use = (u: PropertyUse): Expr => [m.label(u.property), ...(u.range.length ? [kw('→'), ...u.range] : [])];
  const fields: EntryField[] = [];
  const add = (key: string, items: Expr[]) => { if (items.length) fields.push({ key, items }); };
  const base = { iri, type: c.kind ?? '', label: m.label(iri), definition: c.definition };

  const k = m.classes.get(iri);
  if (k) {
    add('superclasses', [...names(k.superclasses), ...k.restrictions]);
    add('equivalent', k.equivalents);
    add('disjoint', names(k.disjoint));
    add('subclasses', names(k.subclasses));
    add('properties', k.properties.map(use));
    add('inherited', k.inherited.map(u => [...use(u), kw('from'), m.label(u.from!)]));
    add('in range of', names(k.rangeOf));
    add('individuals', names(k.individuals));
    return { ...base, kind: 'class', fields };
  }
  const p = m.properties.get(iri);
  if (p) {
    add('characteristics', p.characteristics.map(t => [{ text: t }]));
    add('domain', p.domain);
    add('range', p.range);
    add('inverse', names(p.inverse));
    add('superproperties', names(p.superproperties));
    add('subproperties', names(p.subproperties));
    return { ...base, kind: 'property', fields };
  }
  const i = m.individuals.get(iri);
  if (i) {
    add('types', names(i.types));
    return { ...base, kind: 'individual', fields };
  }
  return undefined;
}

/** Predicates every entry's fixed parts cover: its type, label, definition and the hierarchy, domain and range fields. */
const ENTRY_PREDICATES = new Set([
  RDF + 'type', RDFS + 'label', RDFS + 'comment', RDFS + 'subClassOf', RDFS + 'domain', RDFS + 'range',
]);

/**
 * The triples about `iri` that an entry's fields do not show: every statement whose predicate is
 * neither one of the fixed entry predicates nor in `covered`, in source order. Blank-node objects
 * are kept; the caller decides how to show them.
 */
export function otherStatements(vocab: Vocab, iri: string, covered: Set<string>): Quad[] {
  return triplesAbout(vocab, iri).filter(q => !ENTRY_PREDICATES.has(q.predicate.value) && !covered.has(q.predicate.value));
}

// ---------- document ----------

export interface DocSection {
  /** The rdf:type the section holds, such as owl:Class. */
  type: string;
  title: string;
  entries: Entry[];
}

export interface TocNode {
  iri: string;
  label: ExprPart;
  kids: TocNode[];
}

/** An ontology laid out as a LODE-style document: its classes as a tree for the contents, then one section per kind of term. */
export interface OntologyDoc {
  iri: string;
  title: string;
  unlabelled: boolean;
  definition?: string;
  classes: TocNode[];
  sections: DocSection[];
}

const SECTIONS: [string, string][] = [
  [OWL + 'Class', 'Classes'], [OWL + 'ObjectProperty', 'Object properties'], [OWL + 'DatatypeProperty', 'Datatype properties'],
  [OWL + 'AnnotationProperty', 'Annotation properties'], [RDF + 'Property', 'Other properties'], [OWL + 'NamedIndividual', 'Individuals'],
];

/**
 * The document for one ontology of a vocabulary. Classes come in the class tree's order, each
 * under its first superclass; properties and individuals come by label.
 */
export function ontologyDoc(vocab: Vocab, schemeIri?: string): OntologyDoc {
  const tree = buildClassTree(vocab, schemeIri);
  const root = tree.nodes.get(tree.root)!;
  const m = ontologyOf(vocab);
  const toc = (id: string): TocNode => ({ iri: id, label: m.label(id), kids: tree.nodes.get(id)!.kids.map(toc) });
  const classIds = tree.order.filter(id => id !== tree.root && id !== NO_DOMAIN);
  const inScheme = (c: Concept) => !root.scheme || !c.schemes.length || c.schemes.includes(root.scheme.iri);
  const others = [...vocab.concepts.values()].filter(c => !c.group && !isClass(c) && inScheme(c))
    .sort((a, b) => m.label(a.iri).text.localeCompare(m.label(b.iri).text));
  const sections = SECTIONS.map(([type, title]) => ({
    type, title,
    entries: (type === OWL + 'Class' ? classIds : others.filter(c => c.kind === type).map(c => c.iri))
      .map(id => ontologyEntry(vocab, id)).filter((e): e is Entry => !!e),
  })).filter(s => s.entries.length);
  return {
    iri: root.id, title: root.label, unlabelled: root.unlabelled, definition: root.scheme?.definition,
    classes: root.kids.filter(k => k !== NO_DOMAIN).map(toc), sections,
  };
}
