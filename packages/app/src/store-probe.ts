import { table, type Runner } from '@wrybill/core';
import { GUESSES, rolesFor } from './lucene-indexes.ts';

/**
 * What an endpoint is, found by asking it: the time a first small query takes, whether it runs
 * Apache Jena (an ARQ function answers), and which Lucene indexes answer luc:config. SPARQL has
 * no way to list indexes, so the names tried are those saved or shipped for the endpoint, then
 * the usual guesses.
 */
export interface StoreFacts {
  /** Milliseconds for the first query to come back. */
  ms: number;
  jena: boolean;
  /** Index ids that answered luc:config. */
  lucene: string[];
}

const probed = new Map<string, Promise<StoreFacts>>();

/** The facts found for each endpoint so far. */
export const knownFacts = new Map<string, StoreFacts>();

export function probeStore(endpoint: string, runner: Runner): Promise<StoreFacts> {
  let p = probed.get(endpoint);
  if (!p) {
    p = (async () => {
      const t0 = performance.now();
      const jena = await runner.select('wrybill-probe-jena', {}).then(r => !!r[0]?.now?.value, () => false);
      const ms = performance.now() - t0;
      const saved = rolesFor(endpoint);
      const names = [...new Set([saved?.instance, saved?.reference, ...GUESSES.flatMap(g => [g.instance, g.reference])].filter((x): x is string => !!x))];
      const lucene: string[] = [];
      if (jena) {
        const answers = await Promise.all(names.map(n => runner.construct('wrybill-lucene-config', { tables: [table('selector', [n], 'literal')] })
          .then(q => q.length > 0, () => false)));
        names.forEach((n, i) => { if (answers[i]) lucene.push(n); });
      }
      const facts = { ms, jena, lucene };
      knownFacts.set(endpoint, facts);
      return facts;
    })();
    p.catch(() => probed.delete(endpoint));
    probed.set(endpoint, p);
  }
  return p;
}

