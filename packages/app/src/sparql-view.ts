import { sparqlLanguage } from '@kurrawongai/codemirror-lang-sparql12';
import { highlightCode, tagHighlighter, tags as t } from '@lezer/highlight';
import type { SyntaxNode } from '@lezer/common';
import { escapeHtml, unsafe, type SafeHtml } from '@wrybill/render';

/**
 * SPARQL for reading, from the SPARQL 1.2 grammar in @kurrawongai/codemirror-lang-sparql12: a
 * query laid out, and highlighted as static markup. The output is still valid SPARQL with the
 * same meaning, so it can be copied and run.
 *
 * Layout changes are limited to three:
 * - An IRI written in full, `<…>`, becomes a prefixed name when one of the given prefixes fits,
 *   and the prefixes used are declared at the top. IRIs inside string literals, such as the
 *   field IRIs in a JSON facet list, are text and stay as they are.
 * - The argument list of a property function such as luc:query, a collection whose predicate is
 *   a prefixed name, puts each argument on its own line.
 * - A string literal holding a JSON object or array is pretty-printed as a long string ('''…''').
 *   A string with double quotes and no single quotes is written in single quotes, so its quotes
 *   need no backslashes.
 */

const parse = (q: string) => sparqlLanguage.parser.parse(q);

/** The value of a short string literal, or undefined for a long or malformed one. */
function shortValue(s: string): string | undefined {
  if (s.length < 2 || s.startsWith('"""') || s.startsWith("'''")) return undefined;
  const ESC: Record<string, string> = { t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\' };
  return s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => ESC[c] ?? c);
}

/** A string literal written for reading, with `indent` before each continuation line. */
function readableString(s: string, indent: string): string {
  const v = shortValue(s);
  if (v === undefined) return s;
  if (/^\s*[[{]/.test(v)) {
    try {
      const pretty = JSON.stringify(JSON.parse(v), null, 2);
      if (pretty.includes('\n') && !pretty.includes('\\') && !pretty.includes("'''")) return `'''${pretty.replace(/\n/g, `\n${indent}`)}'''`;
    } catch { /* not JSON */ }
  }
  if (v.includes('"') && !/['\\\n\r]/.test(v)) return `'${v}'`;
  return s;
}

/** The whitespace at the start of the line that ends `text`. */
const lineIndent = (text: string) => /(?:^|\n)([ \t]*)[^\n]*$/.exec(text)![1];

const COLLECTIONS = new Set(['Collection', 'CollectionPath']);

/** The arguments of a property function's argument list, or undefined when `n` is not one to lay out. */
function propertyFunctionArgs(n: SyntaxNode): SyntaxNode[] | undefined {
  if (!COLLECTIONS.has(n.name)) return undefined;
  // The collection is an object (ObjectPath in ObjectListPath) whose predicate (the VerbPath
  // before it) is a single prefixed name.
  const object = n.parent, verb = object?.parent?.prevSibling;
  if (!object || !/^Object/.test(object.name) || !verb || !/^Verb/.test(verb.name)) return undefined;
  let pname: SyntaxNode | null = verb;
  while (pname && pname.name !== 'PrefixedName') pname = pname.firstChild;
  if (!pname || pname.from !== verb.from || pname.to !== verb.to) return undefined;
  const args: SyntaxNode[] = [];
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.name === '(' || c.name === ')') continue;
    // A comment or a nested list would not survive being moved onto lines of its own.
    if (c.name === 'Comment' || COLLECTIONS.has(c.name) || c.getChild('Collection') || c.getChild('CollectionPath')) return undefined;
    args.push(c);
  }
  return args.length > 1 ? args : undefined;
}

/** PN_LOCAL without escapes: what may follow `prefix:` unquoted. */
const LOCAL = /^(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])?)?$/u;

/** The query with each full IRI that a prefix fits written as a prefixed name, and those prefixes declared. */
function compactIris(q: string, prefixes: Record<string, string>): string {
  const tree = parse(q);
  // The query's own declarations come first; a given prefix whose name the query uses for another IRI is left out.
  const declared = new Map<string, string>();
  let lastDecl = 0;
  tree.iterate({ enter: ref => {
    if (ref.name !== 'PrefixDecl') return undefined;
    const name = ref.node.getChild('PNameNS'), iri = ref.node.getChild('IRIRef');
    if (name && iri) declared.set(q.slice(name.from, name.to - 1), q.slice(iri.from + 1, iri.to - 1));
    lastDecl = ref.to;
    return false;
  } });
  const table = [...declared, ...Object.entries(prefixes).filter(([p, ns]) => !declared.has(p) && ![...declared.values()].includes(ns))]
    .sort((a, b) => b[1].length - a[1].length);
  const used = new Map<string, string>();
  let out = '', cursor = 0;
  tree.iterate({ enter: ref => {
    if (ref.name === 'PrefixDecl' || ref.name === 'BaseDecl' || ref.name === 'String') return false;
    if (ref.name !== 'IRIRef') return undefined;
    const iri = q.slice(ref.from + 1, ref.to - 1);
    const hit = table.find(([, ns]) => iri.startsWith(ns) && LOCAL.test(iri.slice(ns.length)));
    if (!hit) return false;
    out += q.slice(cursor, ref.from) + `${hit[0]}:${iri.slice(hit[1].length)}`;
    cursor = ref.to;
    if (!declared.has(hit[0])) used.set(hit[0], hit[1]);
    return false;
  } });
  out += q.slice(cursor);
  if (!used.size) return out;
  const decls = [...used].sort(([a], [b]) => a.localeCompare(b)).map(([p, ns]) => `PREFIX ${p}: <${ns}>`).join('\n');
  return lastDecl ? `${out.slice(0, lastDecl)}\n${decls}${out.slice(lastDecl)}` : `${decls}\n${out}`;
}

/**
 * A query laid out for reading. See the module comment for what changes. `prefixes` maps
 * prefix names to namespaces, for writing IRIs as prefixed names.
 */
export function formatQuery(source: string, prefixes: Record<string, string> = {}, opts: { args?: boolean } = {}): string {
  const q = compactIris(source, prefixes);
  let out = '', cursor = 0;
  const replace = (from: number, to: number, text: (indent: string) => string) => {
    out += q.slice(cursor, from);
    out += text(lineIndent(out));
    cursor = to;
  };
  const text = (n: SyntaxNode) => q.slice(n.from, n.to);
  parse(q).iterate({
    enter: ref => {
      const n = ref.node;
      if (n.from < cursor) return false;
      const args = opts.args === false ? undefined : propertyFunctionArgs(n);
      if (args) {
        replace(n.from, n.to, base => {
          const inner = `${base}  `;
          const lines = args.map(a => `\n${inner}${a.name === 'RDFLiteral' && a.getChild('String') ? readableString(text(a), inner) : text(a)}`);
          return `(${lines.join('')}\n${base})`;
        });
        return false;
      }
      if (n.name === 'String') { replace(n.from, n.to, indent => readableString(text(n), indent)); return false; }
      return undefined;
    },
  });
  return out + q.slice(cursor);
}

/** The classes the SPARQL and Turtle views give each kind of token; app.css styles them (`sq-…`). */
export const rdfHighlighter = tagHighlighter([
  { tag: t.keyword, class: 'sq-keyword' },
  { tag: t.variableName, class: 'sq-var' },
  { tag: t.url, class: 'sq-iri' },
  { tag: t.namespace, class: 'sq-pname' },
  { tag: t.string, class: 'sq-string' },
  { tag: [t.number, t.bool], class: 'sq-number' },
  { tag: [t.annotation, t.typeName], class: 'sq-lang' },
  { tag: t.comment, class: 'sq-comment' },
]);

/**
 * A query laid out for reading and highlighted, for a <pre>. See formatQuery. With `layout: false`,
 * the text as written; with `layout: 'strings'`, its IRIs as written but its property function
 * arguments one per line and its long strings, such as JSON arguments, laid out.
 */
export function highlightQuery(q: string, prefixes: Record<string, string> = {}, opts: { layout?: boolean | 'strings' } = {}): SafeHtml {
  const laid = opts.layout === false ? q : opts.layout === 'strings' ? formatQuery(q, {}) : formatQuery(q, prefixes);
  let out = '';
  highlightCode(laid, parse(laid), rdfHighlighter,
    (code, cls) => { out += cls ? `<span class="${cls}">${escapeHtml(code)}</span>` : escapeHtml(code); },
    () => { out += '\n'; });
  return unsafe(out);
}
