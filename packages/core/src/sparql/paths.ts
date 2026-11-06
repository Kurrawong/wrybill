import type { Binding, Row } from '../term.ts';
import { pathText, type PathStep } from '../view.ts';
import type { Runner } from './client.ts';
import { table } from './params.ts';

/**
 * Queries the path builder runs while a path field is edited: which properties the nodes a path
 * reaches have, what the path does to one focus node step by step, and how many focus nodes it
 * reaches anything from. The path is chosen in the designer, so these run as text, not as named
 * queries (see docs/architecture.md, "Queries that are not in the library"). The focus nodes are
 * a parameter, `VALUES ?focus { UNDEF }`, and every query works on a small sample of them, so a
 * repeated step on a big endpoint stays cheap.
 */

/** Most focus nodes the suggestions and the coverage look at. */
export const PATH_SAMPLE = 50;
/** Most nodes the trace lists at each step. */
export const TRACE_LIMIT = 8;

/** A property the nodes a path reaches have, read forwards (`out`) or as an inverse step (`in`). */
export interface StepSuggestion {
  p: string;
  inverse: boolean;
  /** How many of the reached nodes have it. */
  nodes: number;
}

/** The nodes one prefix of a path reaches from one focus node. */
export interface TraceStep {
  /** How many distinct nodes, up to TRACE_LIMIT + 1. */
  count: number;
  nodes: Binding[];
}

const reach = (steps: readonly PathStep[]) => (steps.length ? `?focus ${pathText(steps)} ?n .` : 'BIND(?focus AS ?n)');

/** The text of the suggestions query for a path; exported for tests and for the query pane. */
export function nextStepQuery(steps: readonly PathStep[]): string {
  return `SELECT ?p ?dir (COUNT(DISTINCT ?n) AS ?nodes) WHERE {
  {
    SELECT DISTINCT ?n WHERE {
      VALUES ?focus { UNDEF }
      ${reach(steps)}
      FILTER(!isLiteral(?n))
    } LIMIT 500
  }
  { ?n ?p ?o . BIND("out" AS ?dir) } UNION { ?o ?p ?n . FILTER(!isLiteral(?o)) BIND("in" AS ?dir) }
} GROUP BY ?p ?dir ORDER BY DESC(?nodes) LIMIT 60`;
}

/**
 * The properties of the nodes a path reaches from a sample of focus nodes, most common first.
 * Incoming properties are offered as inverse steps. With no steps, the focus nodes' own.
 */
export async function suggestSteps(runner: Runner, focus: string[], steps: readonly PathStep[], signal?: AbortSignal): Promise<StepSuggestion[]> {
  if (!focus.length) return [];
  const rows = await runner.selectText(nextStepQuery(steps), { tables: [table('focus', focus.slice(0, PATH_SAMPLE))] }, signal);
  return rows.filter(r => r.p?.type === 'uri').map(r => ({ p: r.p!.value, inverse: r.dir?.value === 'in', nodes: Number(r.nodes?.value ?? 0) }));
}

/** What each step of a path reaches from one focus node: the nodes after step 1, after step 2 and so on. */
export async function tracePath(runner: Runner, focus: string, steps: readonly PathStep[], signal?: AbortSignal): Promise<TraceStep[]> {
  return Promise.all(steps.map(async (_, i) => {
    const rows = await runner.selectText(`SELECT DISTINCT ?n WHERE {
  VALUES ?focus { UNDEF }
  ${reach(steps.slice(0, i + 1))}
} LIMIT ${TRACE_LIMIT + 1}`, { tables: [table('focus', [focus])] }, signal);
    const nodes = rows.map(r => r.n).filter((b): b is Binding => !!b);
    return { count: nodes.length, nodes: nodes.slice(0, TRACE_LIMIT) };
  }));
}

/** How many of a sample of focus nodes the path reaches at least one value from. */
export async function pathCoverage(runner: Runner, focus: string[], steps: readonly PathStep[], signal?: AbortSignal): Promise<{ reached: number; sampled: number }> {
  const sample = focus.slice(0, PATH_SAMPLE);
  if (!sample.length || !steps.length) return { reached: 0, sampled: sample.length };
  const rows: Row[] = await runner.selectText(`SELECT (COUNT(DISTINCT ?focus) AS ?reached) WHERE {
  VALUES ?focus { UNDEF }
  ${reach(steps)}
}`, { tables: [table('focus', sample)] }, signal);
  return { reached: Number(rows[0]?.reached?.value ?? 0), sampled: sample.length };
}
