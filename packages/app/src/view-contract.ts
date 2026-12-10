import { compact, findPageParameters, findSlots, partOf, readViewSettings, surfacesOf, wellKnownPrefixes, type Field } from '@wrybill/core';

/**
 * What a saved view's query takes and returns, read from its text, and for a scheme view how its
 * fields are shown. The Views page lists these so a view's contract is visible without reading
 * the SPARQL.
 */

export interface QueryContract {
  /** The sqlib table parameters: one tuple of variables per all-UNDEF VALUES clause, such as `['?x', '?y']`. */
  inputs: string[][];
  /** The named LIMIT and OFFSET parameters as written, such as `LIMIT 0001` and `OFFSET 0002`. */
  pages: string[];
  /** The projected variables of a SELECT, or what a DESCRIBE or CONSTRUCT returns. */
  outputs: string[];
}

/** The text without comments. A `#` inside an IRI follows no whitespace, so it stays. */
const uncommented = (q: string) => q.replace(/(^|\s)#[^\n]*/g, '$1');

export function queryContract(query: string): QueryContract {
  const text = uncommented(query);
  // The same parameter can appear more than once, as LIMIT 0001 does in each sub-select; it is one input.
  const inputs: string[][] = [];
  for (const s of findSlots(text)) {
    const tuple = s.vars.map(v => `?${v}`);
    if (!inputs.some(t => t.join(' ') === tuple.join(' '))) inputs.push(tuple);
  }
  const pages = [...new Set(findPageParameters(text).map(p => `${p.kind.toUpperCase()} 000${p.name}`))]
    .sort((a, b) => Number(a.startsWith('OFFSET')) - Number(b.startsWith('OFFSET')) || a.localeCompare(b));
  const body = text.replace(/^\s*(PREFIX\s+[\w-]*:\s*<[^>]*>|BASE\s+<[^>]*>)\s*$/gim, '').trim();
  let outputs: string[] = [];
  if (/^DESCRIBE\b/i.test(body)) outputs = ['triples (DESCRIBE)'];
  else if (/^CONSTRUCT\b/i.test(body)) outputs = ['triples (CONSTRUCT)'];
  else {
    const m = body.match(/^SELECT\s+(?:DISTINCT\s+|REDUCED\s+)?([\s\S]*?)\s*(?:WHERE\s*)?\{/i);
    if (m) {
      // `(expr AS ?x)` projects ?x; expressions nest at most one level of brackets in wrybill's queries.
      const proj = m[1].replace(/\((?:[^()]|\([^()]*\))*?\s+AS\s+(\?\w+)\s*\)/gi, ' $1 ');
      outputs = proj.trim() === '*' ? ['*'] : proj.match(/\?\w+/g) ?? [];
    }
  }
  return { inputs, pages, outputs };
}

const PART_NAMES: Record<string, string> = {
  label: 'Label', alt: 'Alt label', hidden: 'Hidden label', notation: 'Notation', definition: 'Definition',
  parent: 'Parent', child: 'Child', link: 'Link',
};
const SURFACE_NAMES: Record<string, string> = { canvas: 'Canvas', browse: 'Stepped', list: 'List', details: 'Details', search: 'Search only' };

/** The pattern that binds ?focus in a scheme view the designer writes (see buildViewQuery in @wrybill/core). */
const SCHEME_FOCUS = '?focus skos:inScheme|skos:topConceptOf ?scheme } UNION { ?scheme skos:hasTopConcept ?focus } UNION { ?scheme skos:hasTopConcept|^skos:topConceptOf ?top . ?focus (skos:broader|^skos:narrower)+ ?top';
const CLASS_FOCUS = '?focus a ?class';
/** How much of a focus pattern the Views page shows; the rest is in the line's tooltip. */
const FOCUS_SHOWN = 48;

export interface FieldLine {
  name: string;
  fields: string[];
  /** The fields with IRIs in full or as prefixed names, for a tooltip. */
  full?: string[];
  /** For the Focus line: the pattern in full, and that it is SPARQL to show in monospace. */
  code?: { full: string };
}

/**
 * A scheme view's field table as lines of a name and the fields it covers: the pattern that binds
 * ?focus, the parts fields play (label, parent and so on), then the surfaces that show them.
 * Undefined for a query with no table.
 */
export function fieldSummary(query: string): FieldLine[] | undefined {
  const settings = readViewSettings(query);
  if (!settings) return undefined;
  // The query's own PREFIX lines win over the well-known ones.
  const declared = Object.fromEntries([...query.matchAll(/^\s*PREFIX\s+([\w-]*):\s*<([^>]*)>/gim)].map(m => [m[1], m[2]]));
  const prefixes = { ...wellKnownPrefixes(), ...settings.prefixes, ...declared };
  // An IRI no prefix fits shows as its local name; the line's tooltip has it in full.
  const short = (i: string) => compact(i, prefixes) ?? (i.match(/[^/#]+[/#]?$/)?.[0] ?? i);
  const name = (f: Field) => f.name ?? f.path.map(short).join('/');
  const full = (f: Field) => f.name ?? f.path.map(p => compact(p, prefixes) ?? p).join('/');
  const focus = settings.focus !== undefined
    ? settings.focus.replace(/<([^<>\s]*)>/g, (m, i: string) => compact(i, prefixes) ?? m).replace(/\s+/g, ' ').trim()
    : settings.members === 'type' ? CLASS_FOCUS : SCHEME_FOCUS;
  // A scheme view's pattern is a UNION; its first branch says what it is.
  const shown = focus === SCHEME_FOCUS ? `${focus.slice(0, focus.indexOf(' }'))} …`
    : focus.length > FOCUS_SHOWN ? `${focus.slice(0, FOCUS_SHOWN).trimEnd()} …` : focus;
  const out: FieldLine[] = [{
    name: 'Focus',
    fields: [shown],
    code: { full: focus },
  }];
  const group = (label: string, pick: (f: Field) => boolean) => {
    const picked = settings.fields.filter(pick);
    const fields = [...new Set(picked.map(name))];
    if (fields.length) out.push({ name: label, fields, full: [...new Set(picked.map(full))] });
  };
  for (const part of Object.keys(PART_NAMES)) group(PART_NAMES[part], f => partOf(f) === part);
  for (const surface of Object.keys(SURFACE_NAMES)) group(SURFACE_NAMES[surface], f => surfacesOf(f).includes(surface as never));
  group('Required', f => !!f.required);
  return out;
}
