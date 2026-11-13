import type { Binding, Row } from '../term.ts';

/**
 * SPARQL SELECT results in the tabular formats of SPARQL 1.1 Query Results CSV and TSV.
 * Both are far smaller than SPARQL JSON, which repeats each value's type and datatype IRI in
 * every cell, and quicker to produce and parse.
 *
 * - TSV keeps each term as written in Turtle (`<iri>`, `"text"@en`, `"1"^^<…#integer>`, `_:b`),
 *   so `parseTsvResults` returns the same rows as SPARQL JSON.
 * - CSV keeps only each term's text, so `parseCsvResults` returns strings: enough when the
 *   query's author knows what each column holds.
 */

/** Rows of a CSV result: one record per row, keyed by variable name, values as text. */
export function parseCsvResults(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, any = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') { quoted = true; any = true; }
    else if (ch === ',') { row.push(field); field = ''; any = true; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = ''; any = false;
    } else { field += ch; any = true; }
  }
  if (any || row.length) { row.push(field); rows.push(row); }
  const [head = [], ...body] = rows;
  return body.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const ESCAPES: Record<string, string> = { t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\' };
const unescape = (s: string) => s.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_, c: string) =>
  c.length > 1 ? String.fromCodePoint(parseInt(c.slice(1), 16)) : ESCAPES[c] ?? c);

const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** One TSV cell as a SPARQL JSON binding; an empty cell is unbound. */
export function tsvTerm(cell: string): Binding | undefined {
  if (cell === '') return undefined;
  if (cell.startsWith('<') && cell.endsWith('>')) return { type: 'uri', value: cell.slice(1, -1) };
  if (cell.startsWith('_:')) return { type: 'bnode', value: cell.slice(2) };
  if (cell.startsWith('"')) {
    const end = cell.lastIndexOf('"');
    const value = unescape(cell.slice(1, end));
    const rest = cell.slice(end + 1);
    if (rest.startsWith('@')) return { type: 'literal', value, 'xml:lang': rest.slice(1) };
    if (rest.startsWith('^^<')) return { type: 'literal', value, datatype: rest.slice(3, -1) };
    return { type: 'literal', value };
  }
  // Turtle's bare numbers and booleans.
  if (cell === 'true' || cell === 'false') return { type: 'literal', value: cell, datatype: `${XSD}boolean` };
  if (/^[+-]?\d+$/.test(cell)) return { type: 'literal', value: cell, datatype: `${XSD}integer` };
  if (/^[+-]?\d*\.\d+$/.test(cell)) return { type: 'literal', value: cell, datatype: `${XSD}decimal` };
  if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(cell)) return { type: 'literal', value: cell, datatype: `${XSD}double` };
  return { type: 'literal', value: cell };
}

/** Rows of a TSV result, in the same shape as SPARQL JSON bindings. */
export function parseTsvResults(text: string): Row[] {
  const lines = text.split(/\r?\n/);
  const head = (lines.shift() ?? '').split('\t').map(v => v.replace(/^[?$]/, ''));
  return lines.filter(l => l.length).map(line => {
    const cells = line.split('\t');
    const row: Row = {};
    head.forEach((v, i) => { const t = tsvTerm(cells[i] ?? ''); if (t) row[v] = t; });
    return row;
  });
}
