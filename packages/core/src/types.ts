import type { Quad } from './term.ts';
import type { StyleId } from './style.ts';


/** A skos:Concept as read from the source RDF. IRIs refer to other concepts in the same `Vocab`. */
export interface Concept {
  iri: string;
  /** The preferred label, or the full IRI when the source has no label. */
  label: string;
  /** True when the source gives no label and `label` is the IRI. */
  unlabelled?: boolean;
  notation?: string;
  definition?: string;
  altLabels: string[];
  /** skos:hiddenLabel: matched by search, never shown. */
  hiddenLabels?: string[];
  /** The language tag of `label`, when it has one. */
  lang?: string;
  scopeNote?: string;
  example?: string;
  /** Mapping links to concepts in other schemes: skos:exactMatch, closeMatch, broadMatch, narrowMatch, relatedMatch. */
  mappings?: Mapping[];
  /** owl:deprecated true. */
  deprecated?: boolean;
  /** For an ontology term defined outside the ontology: the prefix of its namespace, or its host. */
  external?: string;
  /** The collections (skos:Collection) the concept is a member of. */
  collections?: string[];
  broader: string[];
  narrower: string[];
  related: string[];
  /** Schemes from skos:inScheme, skos:topConceptOf and the inverse of skos:hasTopConcept. */
  schemes: string[];
  /** Extra text to search, from properties a view marks as searchable. */
  searchText?: string[];
  /** In an ontology, the type that decides its group: owl:Class, owl:ObjectProperty and so on. */
  kind?: string;
  /** True for a node that stands for a type and holds the terms of that type with no parent. */
  group?: boolean;
}

/** One mapping link: the mapping property and the concept it points to, usually in another scheme. */
export interface Mapping {
  property: string;
  target: string;
}

/**
 * A skos:Collection or skos:OrderedCollection: an array of concepts with a node label, such as
 * "milk by source animal". It is not a concept: it cannot be indexed with and has no scope note.
 */
export interface Collection {
  iri: string;
  label: string;
  unlabelled?: boolean;
  definition?: string;
  /** Member concepts, in skos:memberList order for an ordered collection. */
  members: string[];
  ordered: boolean;
  schemes: string[];
}

export interface Scheme {
  iri: string;
  /** The preferred label or title, or the full IRI when the source has none. */
  label: string;
  unlabelled?: boolean;
  definition?: string;
  topConcepts: string[];
}

export interface Vocab {
  schemes: Scheme[];
  /** skos:Collection groups, drawn as arrays under the concept their members share. */
  collections?: Collection[];
  concepts: Map<string, Concept>;
  prefixes: Record<string, string>;
  /** Language tags found on skos:prefLabel, sorted. */
  languages: string[];
  quads: Quad[];
  /** How the document was read; SKOS when absent. */
  style?: StyleId;
  /**
   * True when the concepts are the focus nodes of a closure query, which decided which concepts
   * belong (see `buildVocab`). `buildTree` then draws every concept.
   */
  closure?: boolean;
  /** For the instances of a class: the class IRI. Its members are counted as instances, not concepts. */
  instancesOf?: string;
}

export interface TreeNode {
  id: string;
  label: string;
  /** True when the source gives no label and `label` is the full IRI. */
  unlabelled: boolean;
  /** Second line on a card: notation, else a prefixed name, else empty. For an unlabelled concept, only its notation. */
  sub: string;
  parent: string | null;
  kids: string[];
  depth: number;
  /** Index of the top concept this node descends from; -1 for the scheme. */
  branch: number;
  concept?: Concept;
  scheme?: Scheme;
  /**
   * An array node: a collection whose members all sit under the same concept. Its kids are the
   * members. It is drawn as a group frame, not a card, and is neither a concept nor selectable.
   */
  collection?: Collection;
  /** The canvas byline: values of a view's canvas properties, shown after `sub` on the card. */
  note?: string;
  /** The Browse byline: values of a view's Browse properties, shown under the row's label. */
  byline?: string;
  /** Required properties (IRIs) this concept lacks, under the current view. */
  missing?: string[];
  /**
   * Rows listed on the card under its label, as on an ontology's class cards. When set, even to
   * an empty list, the nested layout draws the node as a card rather than a list row.
   */
  rows?: CardRow[];
}

/** One part of a class expression: a named term, a keyword such as "some", or a literal. */
export interface ExprPart {
  text: string;
  /** The term the part names. */
  iri?: string;
  /** True when `text` is the full IRI because the term has no label or prefixed name. */
  unlabelled?: boolean;
  /** A Manchester syntax keyword: some, only, and, or, not, min and so on. */
  kw?: boolean;
  /** A bracket, comma or similar, written without a space on its inner side. */
  punct?: boolean;
}

/** A class or data range expression in Manchester syntax, as parts. */
export type Expr = ExprPart[];

/**
 * A row on a class card. `head` is the property (or individual) and `tail` the rest: a range, or
 * the restriction after its property. A 'more' row counts the rows left off the card.
 */
export interface CardRow {
  kind: 'property' | 'restriction' | 'individual' | 'more';
  head: ExprPart;
  tail: Expr;
}

/**
 * A spanning tree over one scheme. Each concept appears once, under its primary broader concept.
 * `poly` holds the other broader links as [broader, narrower]; `related` holds skos:related pairs.
 */
export interface Tree {
  root: string;
  /** How siblings were ordered (see `buildTree`). */
  sorting: SiblingOrder;
  nodes: Map<string, TreeNode>;
  /** Depth-first order, parents before children. */
  order: string[];
  poly: [string, string][];
  related: [string, string][];
}

export type View = 'nested' | 'compact' | 'layered';

/**
 * How siblings are ordered. 'notation' orders by notation when every sibling has one, else by
 * label; 'label' orders by label alone. Members of a skos:OrderedCollection keep its order under both.
 */
export type SiblingOrder = 'notation' | 'label';

export type Shape = 'card' | 'row' | 'box' | 'group';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  shape: Shape;
}

/** How a tree edge reaches a child in the compact view, or 'layer' for the layered view. */
export type EdgeKind = 'sub' | 'col' | 'stack' | 'layer';

export interface Layout {
  view: View;
  boxes: Map<string, Box>;
  kinds: Map<string, EdgeKind>;
  visible: Set<string>;
}

export interface Edge {
  key: string;
  a: string;
  b: string;
  type: 'tree' | 'poly' | 'rel';
  /** The concepts the link was stated between, before collapsed concepts were mapped to a visible ancestor. */
  src: [string, string];
  /** True when either end was collapsed and the link is drawn to a visible ancestor instead. */
  indirect?: boolean;
}
