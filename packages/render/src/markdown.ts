import { narrowerOf, type Tree, type TreeNode } from '@wrybill/core';

export interface MarkdownOptions {
  /** Concepts at this depth or shallower start expanded. Top concepts are depth 1. Defaults to 1. */
  openDepth?: number;
  /** Path or URL of an image of the scheme (for example an SVG from the CLI), shown above the outline. */
  image?: string;
  /** Heading level for the scheme title. Defaults to 2. */
  headingLevel?: number;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A scheme as Markdown: a heading, an optional image, and the concept tree as nested
 * `<details>` elements that expand and collapse without scripts.
 *
 * The tree is one HTML block with no blank lines, so Markdown renderers pass it through
 * unchanged. It uses only tags and attributes that GitHub keeps in rendered Markdown
 * (details, summary, ul, li, a href/title, b, code), so it displays the same on github.com,
 * GitHub Pages (Jekyll) and other renderers that allow inline HTML.
 */
export function renderMarkdown(tree: Tree, opts: MarkdownOptions = {}): string {
  const openDepth = opts.openDepth ?? 1;
  const h = '#'.repeat(opts.headingLevel ?? 2);
  const root = tree.nodes.get(tree.root)!;
  const N = (id: string) => tree.nodes.get(id)!;

  const secondary = new Map<string, string[]>();
  for (const [b, n] of tree.poly) secondary.set(n, [...(secondary.get(n) ?? []), b]);
  const related = new Map<string, string[]>();
  for (const [a, b] of tree.related) {
    related.set(a, [...(related.get(a) ?? []), b]);
    related.set(b, [...(related.get(b) ?? []), a]);
  }

  // An array (a skos:Collection under a node label) is italic and always open: it is a grouping, not a concept.
  const label = (n: TreeNode, bold = false) => n.collection ? `<i>${esc(n.label)}</i>` : bold ? `<b>${esc(n.label)}</b>` : esc(n.label);
  // The link sits on the identifier, not the label, so clicking a label in a <summary> toggles it.
  const sub = (n: TreeNode) => {
    if (!n.concept) return '';
    const title = n.concept.definition ? ` title="${esc(n.concept.definition)}"` : '';
    // Without a notation or prefixed name to show, the link is a bare arrow, never a shortened IRI.
    return ` <a href="${esc(n.id)}"${title}>${n.sub ? `<code>${esc(n.sub)}</code>` : '↗'}</a>`;
  };
  const names = (ids: string[]) => ids.map(i => esc(N(i).label)).join(', ');
  const extras = (n: TreeNode) => {
    const parts: string[] = [];
    const also = secondary.get(n.id);
    if (also) parts.push(`also under ${names(also)}`);
    const rel = related.get(n.id);
    if (rel) parts.push(`related: ${names(rel)}`);
    return parts.length ? ` · <i>${parts.join(' · ')}</i>` : '';
  };

  const lines: string[] = [];
  function item(id: string, indent: string) {
    const n = N(id);
    if (!n.kids.length) {
      lines.push(`${indent}<li>${label(n)}${sub(n)}${extras(n)}</li>`);
      return;
    }
    lines.push(`${indent}<li><details${n.depth <= openDepth || n.collection ? ' open' : ''}><summary>${label(n, true)}${sub(n)} · ${narrowerOf(tree, id).length}${extras(n)}</summary>`);
    lines.push(`${indent}  <ul>`);
    n.kids.forEach(k => item(k, indent + '    '));
    lines.push(`${indent}  </ul>`);
    lines.push(`${indent}</details></li>`);
  }

  const out: string[] = [`${h} ${root.label}`, ''];
  if (root.scheme?.definition) out.push(root.scheme.definition, '');
  const depth = Math.max(...tree.order.map(i => N(i).depth));
  out.push(`${tree.order.length - 1} concepts · ${root.kids.length} top concepts · depth ${depth}`, '');
  if (root.scheme && !tree.root.startsWith('urn:wrybill:')) out.push(`<${tree.root}>`, '');
  if (opts.image) out.push(`![${root.label}](${opts.image})`, '');

  lines.push('<ul>');
  root.kids.forEach(k => item(k, '  '));
  lines.push('</ul>');
  out.push(...lines, '');
  return out.join('\n');
}
