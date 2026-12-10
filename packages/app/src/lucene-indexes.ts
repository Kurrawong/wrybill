/**
 * Which Lucene indexes the Lucene page searches on an endpoint: the instance index, holding the
 * data searched, and the terminology index, holding the controlled terms its lists use. SPARQL
 * cannot list an endpoint's indexes, so they are named per endpoint and kept in localStorage.
 * The source pane sets them and the Lucene page reads them; this module imports neither, so the
 * pane does not load the Lucene page. Names a deployment ships (deployment.ts) stand in until the
 * visitor saves their own.
 */

import { fixedLucene, shippedRoles } from './deployment.ts';
import { siteKey } from './base.ts';

/** Index ids (text:indexId). `reference` is the terminology index; absent when one index holds both. */
export interface Roles { instance: string; reference?: string }

/** The names tried for an endpoint with none saved, in order, and offered as suggestions. */
export const GUESSES: Roles[] = [{ instance: 'instance', reference: 'reference' }, { instance: 'default' }];

const key = (endpoint: string) => siteKey(`wrybill:lucene-indexes:${endpoint}`);

/** The index names saved for an endpoint, else those the deployment ships for it, if any. */
export function rolesFor(endpoint: string): Roles | undefined {
  if (fixedLucene(endpoint)) return shippedRoles(endpoint);
  try {
    const v = JSON.parse(localStorage.getItem(key(endpoint)) ?? 'null');
    // Stored before roles: a list of selectors, the first taken as the instance index.
    if (Array.isArray(v) && v.length) return { instance: String(v[0]), ...(v[1] ? { reference: String(v[1]) } : {}) };
    if (v && typeof v.instance === 'string' && v.instance) return { instance: v.instance, ...(v.reference ? { reference: String(v.reference) } : {}) };
  } catch { /* storage unavailable or value unreadable */ }
  return shippedRoles(endpoint);
}

export function saveRoles(endpoint: string, roles: Roles) {
  const value = { instance: roles.instance, ...(roles.reference && roles.reference !== roles.instance ? { reference: roles.reference } : {}) };
  try { localStorage.setItem(key(endpoint), JSON.stringify(value)); } catch { /* storage unavailable */ }
}
