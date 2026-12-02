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

/** Turtle highlighted as markup, one string per line, so a page can mark some lines. A token that spans lines is split, each part in its own span. */
export function highlightTurtleLines(text: string): string[] {
  const lines: string[] = [''];
  highlightCode(text, turtleLanguage.parser.parse(text), rdfHighlighter,
    (code, cls) => {
      code.split('\n').forEach((part, i) => {
        if (i > 0) lines.push('');
        if (part) lines[lines.length - 1] += cls ? `<span class="${cls}">${escapeHtml(part)}</span>` : escapeHtml(part);
      });
    },
    () => { lines.push(''); });
  return lines;
}

/**
 * The lines (from 0) of the `[ … ]` blank nodes in `text` that name one of `names` after `idx:field`:
 * a shape's property shapes for a field, as config.ttl writes them.
 */
export function occurrenceLines(text: string, names: string[]): Set<number> {
  const out = new Set<number>();
  const lineAt = (i: number) => text.slice(0, i).split('\n').length - 1;
  for (const name of names) {
    const re = new RegExp(`idx:field\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s;,\\]])`, 'g');
    for (const m of text.matchAll(re)) {
      let depth = 0, start = -1;
      for (let i = m.index; i >= 0; i--) {
        if (text[i] === ']') depth++;
        else if (text[i] === '[') { if (depth === 0) { start = i; break; } depth--; }
      }
      if (start < 0) continue;
      let end = start;
      depth = 0;
      for (let i = start; i < text.length; i++) {
        if (text[i] === '[') depth++;
        else if (text[i] === ']' && --depth === 0) { end = i; break; }
      }
      for (let l = lineAt(start); l <= lineAt(end); l++) out.add(l);
    }
  }
  return out;
}
