import type { Quad } from 'n3';

export type { Quad };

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
  broader: string[];
  narrower: string[];
  related: string[];
  /** Schemes from skos:inScheme, skos:topConceptOf and the inverse of skos:hasTopConcept. */
  schemes: string[];
  /** Extra text to search, from properties a view marks as searchable. */
  searchText?: string[];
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
  concepts: Map<string, Concept>;
  prefixes: Record<string, string>;
  /** Language tags found on skos:prefLabel, sorted. */
  languages: string[];
  quads: Quad[];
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
  /** Values of a view's card properties, shown after `sub` on the card. */
  note?: string;
  /** Required properties (IRIs) this concept lacks, under the current view. */
  missing?: string[];
}

/**
 * A spanning tree over one scheme. Each concept appears once, under its primary broader concept.
 * `poly` holds the other broader links as [broader, narrower]; `related` holds skos:related pairs.
 */
export interface Tree {
  root: string;
  nodes: Map<string, TreeNode>;
  /** Depth-first order, parents before children. */
  order: string[];
  poly: [string, string][];
  related: [string, string][];
}

export type View = 'nested' | 'compact' | 'layered';

export type Shape = 'card' | 'row' | 'box';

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
