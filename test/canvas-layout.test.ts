import { readFileSync } from 'node:fs';
import { buildTree, defaultExpanded, expandAll, expandToDepth, layout, subtree, type Box } from '@wrybill/core';
import { parseTurtle } from '@wrybill/core/n3';
import { renderSVG } from '@wrybill/render';
import { describe, expect, it } from 'vitest';

/** Layout and SVG behaviour behind the canvas: arrays as group frames, focus on a subtree, and a stable packing. */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DY = 'https://example.org/def/dairy/';
const RT = 'https://example.org/def/rock-types/';
const inside = (a: Box, b: Box) => a.x >= b.x - .01 && a.y >= b.y - .01 && a.x + a.w <= b.x + b.w + .01 && a.y + a.h <= b.y + b.h + .01;

describe('arrays on the canvas', () => {
  const tree = buildTree(parseTurtle(read('../examples/dairy.ttl')));

  it('nested: an array is a group frame holding its members, open whenever its parent is', async () => {
    const l = await layout('nested', tree, expandToDepth(tree, 2));
    const fat = l.boxes.get(`${DY}by-fat`)!;
    expect(fat.shape).toBe('group');
    for (const m of tree.nodes.get(`${DY}by-fat`)!.kids) {
      expect(l.visible.has(m)).toBe(true);
      expect(inside(l.boxes.get(m)!, fat)).toBe(true);
    }
    // Opening the parent alone shows the array and its members.
    const one = await layout('nested', tree, new Set([tree.root, `${DY}milk`]));
    expect(one.visible.has(`${DY}skim-milk`)).toBe(true);
  });

  it('compact: an array is a card its members hang from', async () => {
    const l = await layout('compact', tree, expandAll(tree));
    expect(l.boxes.get(`${DY}by-fat`)!.shape).toBe('card');
    expect(l.visible.has(`${DY}skim-milk`)).toBe(true);
  });

  it('exports the array as a dashed frame with its label', async () => {
    const l = await layout('nested', tree, expandAll(tree));
    const svg = renderSVG(tree, l);
    expect(svg).toContain('milk by fat content');
    expect(svg).toMatch(/font-style="italic"[^>]*>milk by source animal/);
  });
});

describe('focus on a subtree', () => {
  const tree = buildTree(parseTurtle(read('../examples/rock-types.ttl')));
  const sub = subtree(tree, `${RT}igneous`);

  it('counts depth from the focused concept', () => {
    const top = expandToDepth(sub, 1);
    expect(top.has(sub.root)).toBe(true);
    expect([...top].every(id => id === sub.root)).toBe(true);
    expect(defaultExpanded(sub).size).toBe(expandAll(sub).size);
  });

  it('lays out and exports the subtree alone', async () => {
    const l = await layout('nested', sub, expandAll(sub), { aspect: 1.6 });
    expect(l.visible.size).toBe(sub.order.length);
    expect(l.boxes.has(`${RT}sedimentary`)).toBe(false);
    const svg = renderSVG(sub, l);
    expect(svg).toContain(`<title>${sub.nodes.get(sub.root)!.label}</title>`);
    expect(svg).not.toContain('Sedimentary');
  });
});

describe('stable packing', () => {
  const tree = buildTree(parseTurtle(read('../examples/rock-types.ttl')));
  const tops = tree.nodes.get(tree.root)!.kids;
  const reading = (boxes: Map<string, Box>) =>
    [...tops].sort((a, b) => boxes.get(a)!.y - boxes.get(b)!.y || boxes.get(a)!.x - boxes.get(b)!.x);

  it('keeps the siblings in their order when a card inside one of them collapses', async () => {
    const all = await layout('nested', tree, expandAll(tree), { aspect: 1.6 });
    for (const c of tree.nodes.get(`${RT}igneous`)!.kids) {
      const less = new Set(expandAll(tree));
      less.delete(c);
      const l = await layout('nested', tree, less, { aspect: 1.6 });
      expect(reading(l.boxes), c).toEqual(reading(all.boxes));
    }
  });
});
