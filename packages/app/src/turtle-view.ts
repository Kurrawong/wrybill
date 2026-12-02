import { turtleLanguage } from '@kurrawongai/codemirror-lang-turtle12';
import { highlightCode } from '@lezer/highlight';
import { escapeHtml, unsafe, type SafeHtml } from '@wrybill/render';
import { rdfHighlighter } from './sparql-view.ts';

/** Turtle highlighted as static markup for a <pre>, from the RDF 1.2 Turtle grammar in @kurrawongai/codemirror-lang-turtle12. */
export function highlightTurtle(text: string): SafeHtml {
  let out = '';
  highlightCode(text, turtleLanguage.parser.parse(text), rdfHighlighter,
    (code, cls) => { out += cls ? `<span class="${cls}">${escapeHtml(code)}</span>` : escapeHtml(code); },
    () => { out += '\n'; });
  return unsafe(out);
}
