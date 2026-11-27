import { iriText, isPristine, readDesign, withDesign } from '../design.ts';
import { QUERIES } from '../sparql/queries.ts';

/**
 * The resource page's query, as a designer chooses it: which of a resource's properties to read,
 * how deep to follow blank nodes, and whether to read what refers to it. Or DESCRIBE, which
 * leaves every choice to the store.
 *
 * Properties are left out with `FILTER(?p NOT IN (…))` rather than MINUS. MINUS evaluates a second
 * pattern and removes the solutions compatible with it; NOT IN tests the predicate each row has
 * already bound, which is the whole of what is wanted here and costs one comparison per row.
 */
export interface ResourceDesign {
  /** 'triples': SELECT ?s ?p ?o under the choices below. 'describe': DESCRIBE, as the store defines it. */
  form: 'triples' | 'describe';
  /** Every property, only the listed ones, or every one except the listed ones. */
  props: 'all' | 'only' | 'except';
  /** Property IRIs for 'only' and 'except'. They restrict the resource's own properties; blank nodes under a kept property keep all theirs. */
  list: string[];
  /** How many levels of blank nodes to read under the resource: 0 to 3. */
  depth: number;
  /** Whether the page reads what refers to the resource ('wrybill-referrers'). */
  inbound: boolean;
}

/**
 * The design a resource page uses when no design is saved for its source: DESCRIBE, with inbound
 * references. Its property and depth settings are the ones the Triples form starts from, which read
 * what 'wrybill-resource' reads.
 */
export const DEFAULT_RESOURCE_DESIGN: ResourceDesign = { form: 'describe', props: 'all', list: [], depth: 2, inbound: true };

const MAX_DEPTH = 3;

/** The condition on the resource's own predicate, `?v`, or '' when every property is read. */
function propFilter(d: ResourceDesign, v: string): string {
  if (d.props === 'all' || !d.list.length) return '';
  const iris = d.list.map(iriText);
  return d.props === 'only' ? `VALUES ${v} { ${iris.join(' ')} }` : `FILTER(${v} NOT IN (${iris.join(', ')}))`;
}

/** The query text, without the settings line. */
function text(d: ResourceDesign): string {
  if (d.form === 'describe') {
    return `DESCRIBE ?resource WHERE {
  VALUES ?resource { UNDEF }
}`;
  }
  const depth = Math.max(0, Math.min(MAX_DEPTH, Math.round(d.depth)));
  const branches: string[] = [];
  // Branch 0 reads the resource's own triples; branch n reads the triples of blank nodes n deep.
  for (let n = 0; n <= depth; n++) {
    const lines: string[] = [];
    if (n === 0) {
      lines.push('?resource ?p ?o .');
      const f = propFilter(d, '?p');
      if (f) lines.push(f);
    } else {
      lines.push('?resource ?p1 ?b1 .');
      const f = propFilter(d, '?p1');
      if (f) lines.push(f);
      lines.push('FILTER(isBlank(?b1))');
      for (let k = 2; k <= n; k++) lines.push(`?b${k - 1} ?p${k} ?b${k} .`, `FILTER(isBlank(?b${k}))`);
      lines.push(`?b${n} ?p ?o .`);
    }
    branches.push(`  {\n${lines.map(l => `    ${l}`).join('\n')}\n  }`);
  }
  const subject = depth ? `COALESCE(${Array.from({ length: depth }, (_, i) => `?b${depth - i}`).join(', ')}, ?resource)` : '?resource';
  return `SELECT (${subject} AS ?s) ?p ?o WHERE {
  VALUES ?resource { UNDEF }
${branches.join(' UNION\n')}
}`;
}

/** The resource query for a design, with its settings line. Parameter: ?resource. */
export const resourceQuery = (d: ResourceDesign): string => withDesign('resource', d, text(d));

/** The inbound references query: the named query 'wrybill-referrers', unchanged, or none. */
export const referrersQuery = (d: ResourceDesign): string | undefined => (d.inbound ? QUERIES['wrybill-referrers'] : undefined);

export const isPristineResource = (query: string) => isPristine<ResourceDesign>(query, 'resource', resourceQuery);

/**
 * The design a designer starts from for a query in use: its settings when the query is pristine,
 * otherwise the default. `edited` is set when the query is not what its settings generate, such
 * as one changed in a sqlib library; the designer then leaves it as it is.
 */
export function resourceDesignOf(query?: string): { design: ResourceDesign; edited: boolean } {
  const fresh = (): ResourceDesign => ({ ...DEFAULT_RESOURCE_DESIGN, list: [] });
  if (!query) return { design: fresh(), edited: false };
  if (!isPristineResource(query)) return { design: fresh(), edited: true };
  const d = readDesign<ResourceDesign>(query, 'resource')!;
  return { design: { ...d, list: [...d.list] }, edited: false };
}

/**
 * How the page runs a resource query: as DESCRIBE or as SELECT, and whether it also reads inbound
 * references. A query edited by hand is read from its text, with inbound references kept.
 */
export function resourceRunPlan(query: string): { describe: boolean; inbound: boolean } {
  const d = readDesign<ResourceDesign>(query, 'resource');
  const body = query.replace(/^\s*#.*$/gm, '');
  return { describe: d ? d.form === 'describe' : /^\s*(PREFIX\s+\S*\s+<[^>]*>\s*)*DESCRIBE\b/i.test(body), inbound: d?.inbound ?? true };
}
