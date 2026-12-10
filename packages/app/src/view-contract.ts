import { compact, partOf, readViewSettings, surfacesOf, wellKnownPrefixes, type Field } from '@wrybill/core';

/**
 * What a saved view's query takes and returns, read from its text, and for a scheme view how its
 * fields are shown. The Views page lists these so a view's contract is visible without reading
 * the SPARQL.
 */

export interface QueryContract {
  /** The sqlib parameters: variables in an all-UNDEF VALUES row, then `LIMIT 0001` and `OFFSET 0002`. */
  params: string[];
  /** The projected variables of a SELECT, or what a DESCRIBE or CONSTRUCT returns. */
  returns: string[];
}

/** The text without comments. A `#` inside an IRI follows no whitespace, so it stays. */
const uncommented = (q: string) => q.replace(/(^|\s)#[^\n]*/g, '$1');

export function queryContract(query: string): QueryContract {
  const text = uncommented(query);
  const params: string[] = [];
  const add = (p: string) => { if (!params.includes(p)) params.push(p); };
  const values = /VALUES\s*(\?\w+|\(\s*(?:\?\w+\s*)+\))\s*\{\s*(?:\(\s*(?:UNDEF\s*)+\)|UNDEF)\s*\}/gi;
  for (const m of text.matchAll(values)) for (const v of m[1].match(/\?\w+/g) ?? []) add(v);
  for (const m of text.matchAll(/\b(LIMIT|OFFSET)\s+(000\d+)\b/gi)) add(`${m[1].toUpperCase()} ${m[2]}`);
  const body = text.replace(/^\s*(PREFIX\s+[\w-]*:\s*<[^>]*>|BASE\s+<[^>]*>)\s*$/gim, '').trim();
  let returns: string[] = [];
  if (/^DESCRIBE\b/i.test(body)) returns = ['triples (DESCRIBE)'];
  else if (/^CONSTRUCT\b/i.test(body)) returns = ['triples (CONSTRUCT)'];
  else {
    const m = body.match(/^SELECT\s+(?:DISTINCT\s+|REDUCED\s+)?([\s\S]*?)\s*(?:WHERE\s*)?\{/i);
    if (m) {
      // `(expr AS ?x)` projects ?x; expressions nest at most one level of brackets in wrybill's queries.
      const proj = m[1].replace(/\((?:[^()]|\([^()]*\))*?\s+AS\s+(\?\w+)\s*\)/gi, ' $1 ');
      returns = proj.trim() === '*' ? ['*'] : proj.match(/\?\w+/g) ?? [];
    }
  }
  return { params, returns };
}

const PART_NAMES: Record<string, string> = {
  label: 'Label', alt: 'Alt label', hidden: 'Hidden label', notation: 'Notation', definition: 'Definition',
  parent: 'Parent', child: 'Child', link: 'Link',
};
const SURFACE_NAMES: Record<string, string> = { canvas: 'Canvas', browse: 'Browse', list: 'List', details: 'Details', search: 'Search only' };

/**
 * A scheme view's field table as lines of a name and the fields it covers: the parts fields play
 * (label, parent and so on), then the surfaces that show them. Undefined for a query with no table.
 */
export function fieldSummary(query: string): { name: string; fields: string[] }[] | undefined {
  const settings = readViewSettings(query);
  if (!settings) return undefined;
  const prefixes = wellKnownPrefixes();
  const name = (f: Field) => f.name ?? f.path.map(p => compact(p, prefixes) ?? p).join('/');
  const out: { name: string; fields: string[] }[] = [];
  out.push({
    name: 'Members',
    fields: [settings.focus !== undefined ? 'custom ?focus pattern' : settings.members === 'type' ? 'instances of ?class' : 'concepts of ?scheme'],
  });
  const group = (label: string, pick: (f: Field) => boolean) => {
    const fields = [...new Set(settings.fields.filter(pick).map(name))];
    if (fields.length) out.push({ name: label, fields });
  };
  for (const part of Object.keys(PART_NAMES)) group(PART_NAMES[part], f => partOf(f) === part);
  for (const surface of Object.keys(SURFACE_NAMES)) group(SURFACE_NAMES[surface], f => surfacesOf(f).includes(surface as never));
  const required = settings.fields.filter(f => f.required).map(name);
  if (required.length) out.push({ name: 'Required', fields: required });
  return out;
}
