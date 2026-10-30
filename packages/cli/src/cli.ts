#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  BUNDLE, ParseError, RuntimeRunner, STORE_PAGE_SIZE, SparqlError, buildTree, discover, expandAll, firstItem, holds, layout, loadItem, prefixesOf, storeSource, vocabOf,
  type Item, type Runner, type View,
} from '@wrybill/core';
import { renderMarkdown, renderSVG } from '@wrybill/render';

const USAGE = `Usage: wrybill <file.ttl | -> [options]
       wrybill --endpoint <url> [options]
       wrybill <file.ttl | -> --list
       wrybill --endpoint <url> --list

  -e, --endpoint <url>  Read from this SPARQL endpoint instead of a file
      --list            List the concept schemes and ontologies and stop

  -f, --format <fmt>    svg | md (default: svg)
  -o, --out <file>      Write the output here (default: stdout)
      --layout <name>   svg: nested | compact | layered (default: nested)
  -s, --scheme <iri>    Concept scheme or ontology to draw (default: the first scheme by label,
                        else the first ontology, else the concepts in no scheme)
  -l, --lang <tag>      Label language (default: en)
  -a, --aspect <ratio>  Nested view: target width:height ratio (default: 1.6)
  -r, --related         svg: draw skos:related links
      --dark            svg: dark colours
      --open-depth <n>  md: expand concepts down to this depth; top concepts are 1 (default: 1)
      --image <path>    md: show this image above the outline, e.g. an SVG made with --format svg
  -h, --help`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    endpoint: { type: 'string', short: 'e' },
    list: { type: 'boolean', default: false },
    format: { type: 'string', short: 'f', default: 'svg' },
    out: { type: 'string', short: 'o' },
    'open-depth': { type: 'string', default: '1' },
    image: { type: 'string' },
    layout: { type: 'string', default: 'nested' },
    // Old name of --layout.
    view: { type: 'string', short: 'v' },
    scheme: { type: 'string', short: 's' },
    lang: { type: 'string', short: 'l', default: 'en' },
    aspect: { type: 'string', short: 'a', default: '1.6' },
    related: { type: 'boolean', short: 'r', default: false },
    dark: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help || positionals.length !== (values.endpoint ? 0 : 1)) {
  console.error(USAGE);
  process.exit(values.help ? 0 : 2);
}
if (!['svg', 'md'].includes(values.format!)) {
  console.error(`wrybill: unknown format "${values.format}"; use svg or md`);
  process.exit(2);
}
const view = (values.view ?? values.layout) as View;
if (!['nested', 'compact', 'layered'].includes(view)) {
  console.error(`wrybill: unknown layout "${view}"; use nested, compact or layered`);
  process.exit(2);
}

// A file is loaded into an Oxigraph store and read with the same queries as an endpoint.
const source = values.endpoint ?? positionals[0];
let vocab, item: Item;
try {
  let runner: Runner, declared: Record<string, string> = {};
  if (values.endpoint) runner = new RuntimeRunner(values.endpoint, BUNDLE);
  else {
    const graph = source === '-' ? 'urn:wrybill:stdin' : pathToFileURL(source).href;
    const store = await storeSource(source, [{ content: readFileSync(source === '-' ? 0 : source, 'utf8'), graph, baseIri: graph }], BUNDLE);
    runner = store.runner;
    declared = store.prefixes;
  }
  const contents = await discover(runner, values.lang);
  if (values.list) {
    for (const s of contents.schemes) console.log(`${String(s.concepts).padStart(6)}  scheme    ${s.label}  <${s.iri}>`);
    for (const o of contents.ontologies) console.log(`${String(o.terms).padStart(6)}  ontology  ${o.label}  <${o.iri}>`);
    process.exit(0);
  }
  item = firstItem(contents);
  if (values.scheme) {
    const named = [{ kind: 'scheme', iri: values.scheme }, { kind: 'ontology', iri: values.scheme }] as Item[];
    const found = named.find(i => holds(contents, i));
    if (!found) {
      const all = [...contents.schemes, ...contents.ontologies].map(s => `<${s.iri}>`).join(', ') || 'none';
      console.error(`wrybill: no scheme or ontology <${values.scheme}> in ${source}; found: ${all}`);
      process.exit(1);
    }
    item = found;
  }
  const loaded = await loadItem(runner, item, { pageSize: values.endpoint ? undefined : STORE_PAGE_SIZE, onProgress: n => { if (values.endpoint) process.stderr.write(`\rwrybill: loaded ${n} concepts`); } });
  if (values.endpoint) process.stderr.write('\n');
  vocab = vocabOf(loaded, prefixesOf(loaded, declared), values.lang);
} catch (e) {
  if (e instanceof ParseError || e instanceof SparqlError) {
    // A SparqlError already names the endpoint or file it came from.
    console.error(e instanceof ParseError ? `wrybill: ${source}${e.line ? `:${e.line}` : ''}: ${e.message}` : `wrybill: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
const tree = buildTree(vocab, item.kind === 'unschemed' ? undefined : item.iri);
let output: string;
if (values.format === 'md') {
  output = renderMarkdown(tree, { openDepth: Number(values['open-depth']), image: values.image });
} else {
  const l = await layout(view, tree, expandAll(tree), { aspect: Number(values.aspect) });
  output = renderSVG(tree, l, { showRelated: values.related, theme: values.dark ? 'dark' : 'light' }) + '\n';
}

if (values.out) {
  writeFileSync(values.out, output);
  const what = values.format === 'md' ? 'Markdown' : `${view} layout`;
  console.error(`wrybill: wrote ${values.out} (${tree.order.length - 1} concepts, ${what})`);
} else {
  process.stdout.write(output);
}
