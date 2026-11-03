/**
 * The parts a property can play when wrybill reads resources into cards and rows: which
 * properties give the label, the notation, the definition, the parent, and so on. SKOS is the
 * default; a view can assign any property to any part, so instances of any class can be read
 * the way concepts are.
 */

const SKOS = 'http://www.w3.org/2004/02/skos/core#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const DCT = 'http://purl.org/dc/terms/';
const SDO = 'https://schema.org/';

/** A part a property plays. */
export type Part = 'label' | 'alt' | 'hidden' | 'notation' | 'definition' | 'parent' | 'child' | 'link';
export const PARTS: Part[] = ['label', 'alt', 'hidden', 'notation', 'definition', 'parent', 'child', 'link'];

/**
 * The properties that play each part, in the order they are tried. `parent` links a resource to
 * the one above it (child to parent, as skos:broader); `child` the other way (as skos:narrower);
 * `link` is read in both directions (as skos:related). `alt` labels are searched and shown;
 * `hidden` labels are searched and never shown.
 */
export type ReadRoles = Record<Part, string[]>;

export const SKOS_ROLES: ReadRoles = {
  label: [SKOS + 'prefLabel', RDFS + 'label', SDO + 'name', DCT + 'title'],
  alt: [SKOS + 'altLabel'],
  hidden: [SKOS + 'hiddenLabel'],
  notation: [SKOS + 'notation'],
  definition: [SKOS + 'definition'],
  parent: [SKOS + 'broader'],
  child: [SKOS + 'narrower'],
  link: [SKOS + 'related'],
};

/** The part a property plays by default, from SKOS_ROLES. */
export function defaultPart(p: string): Part | undefined {
  return PARTS.find(part => SKOS_ROLES[part].includes(p));
}

/**
 * Roles with the given parts replacing the defaults: a part a view assigns no property to keeps
 * the SKOS default, so a view that only names a parent property still reads skos:prefLabel.
 */
export function withParts(parts: Partial<ReadRoles>): ReadRoles {
  const out = { ...SKOS_ROLES };
  for (const part of PARTS) if (parts[part]?.length) out[part] = parts[part]!;
  return out;
}
