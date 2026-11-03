import { SKOS_ROLES, conceptsOf, PARTS, type Part, type Tree, type ViewResult } from '@wrybill/core';

/** One List column after the label: a property, and the part it plays when it plays one. */
export interface ListChoice {
  property: string;
  part?: Part;
}

/**
 * The List columns. With a view, exactly the view's List properties, in order. Without one, the
 * columns a new design starts with: the notation, the parent and the definition, each only when
 * at least one member has a value for it.
 */
export function listChoice(tree: Tree, view?: ViewResult): ListChoice[] {
  if (view) return view.list.map(property => ({ property, part: PARTS.find(part => view.roles[part].includes(property)) }));
  const members = conceptsOf(tree).map(id => tree.nodes.get(id)!.concept!);
  const out: ListChoice[] = [];
  if (members.some(c => c.notation)) out.push({ property: SKOS_ROLES.notation[0], part: 'notation' });
  if (members.some(c => c.broader.some(b => tree.nodes.has(b)))) out.push({ property: SKOS_ROLES.parent[0], part: 'parent' });
  if (members.some(c => c.definition)) out.push({ property: SKOS_ROLES.definition[0], part: 'definition' });
  return out;
}
