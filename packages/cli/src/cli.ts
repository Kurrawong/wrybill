#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  EndpointRunner, ParseError, SparqlError, buildTree, buildVocab, expandAll, layout, listSchemes, loadScheme, parseTurtle, prefixesFor, type View,
} from '@wrybill/core';
import { renderMarkdown, renderSVG } from '@wrybill/render';

const USAGE = `Usage: wrybill <file.ttl | -> [options]
       wrybill --endpoint <url> --scheme <iri> [options]
       wrybill --endpoint <url> --list

  -e, --endpoint <url>  Read from this SPARQL endpoint instead of a file
      --list            With --endpoint: list the endpoint's concept schemes and stop

  -f, --format <fmt>    svg | md (default: svg)
  -o, --out <file>      Write the output here (default: stdout)
      --layout <name>   svg: nested | compact | layered (default: nested)
  -s, --scheme <iri>    Concept scheme to draw (default for a file: the first, sorted by IRI)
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

if (values.help || (values.endpoint ? positionals.length !== 0 || !(values.list || values.scheme) : positionals.length !== 1)) {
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

const source = values.endpoint ?? positionals[0];
let vocab;
try {
  if (values.endpoint) {
    const runner = new EndpointRunner(values.endpoint);
    if (values.list) {
      for (const s of await listSchemes(runner, values.lang)) console.log(`${String(s.concepts).padStart(6)}  ${s.label}  <${s.iri}>`);
      process.exit(0);
    }
    const quads = await loadScheme(runner, values.scheme!, { onProgress: n => process.stderr.write(`\rwrybill: loaded ${n} concepts`) });
    process.stderr.write('\n');
    vocab = buildVocab(quads, prefixesFor(values.scheme!, quads), values.lang);
  } else {
    vocab = parseTurtle(readFileSync(source === '-' ? 0 : source, 'utf8'), { lang: values.lang });
  }
} catch (e) {
  if (e instanceof ParseError || e instanceof SparqlError) {
    const where = e instanceof ParseError && e.line ? `${source}:${e.line}` : source;
    console.error(`wrybill: ${where}: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
if (values.scheme && !vocab.schemes.some(s => s.iri === values.scheme)) {
  console.error(`wrybill: no scheme <${values.scheme}> in ${source}; found: ${vocab.schemes.map(s => `<${s.iri}>`).join(', ') || 'none'}`);
  process.exit(1);
}
const tree = buildTree(vocab, values.scheme);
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
