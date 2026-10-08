import type { Layout, Tree, View } from '../types.ts';
import { visibleSet, type Expanded } from './common.ts';
import { compactLayout } from './compact.ts';
import { layeredLayout } from './layered.ts';
import { nestedLayout } from './nested.ts';

export * from './common.ts';

export interface LayoutOptions {
  /** Nested view only: target width:height ratio of the drawing. */
  aspect?: number;
}

export async function layout(view: View, tree: Tree, expanded: Expanded, opts: LayoutOptions = {}): Promise<Layout> {
  const visible = visibleSet(tree, expanded);
  const r =
    view === 'layered' ? await layeredLayout(tree, visible)
    : view === 'compact' ? compactLayout(tree, expanded)
    : nestedLayout(tree, expanded, opts);
  return { view, visible, ...r };
}
