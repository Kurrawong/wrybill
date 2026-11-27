import type { ExportBundle } from '@sparql-query-lib/runtime';
import type { Quad, Row, Term } from '../term.ts';
import type { Arg, Breach, DefinitionApi } from './definition-store.ts';

/**
 * A DefinitionApi whose store lives in a Web Worker running definition-worker.ts. The caller makes
 * the worker, so that its bundler can see the worker's module:
 * `new Worker(new URL('…/definition-worker.ts', import.meta.url), { type: 'module' })`.
 */
export class DefinitionClient implements DefinitionApi {
  readonly #worker: Worker;
  readonly #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  #next = 0;
  checks: string[] = [];

  private constructor(worker: Worker) {
    this.#worker = worker;
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const p = this.#pending.get(e.data.id);
      if (!p) return;
      this.#pending.delete(e.data.id);
      if (e.data.error !== undefined) p.reject(new Error(e.data.error)); else p.resolve(e.data.result);
    };
    worker.onerror = e => {
      for (const p of this.#pending.values()) p.reject(new Error(e.message || 'The definition worker failed'));
      this.#pending.clear();
    };
  }

  static async create(worker: Worker, bundle: ExportBundle, ntriples = ''): Promise<DefinitionClient> {
    const c = new DefinitionClient(worker);
    c.checks = await c.#call('create', bundle, ntriples) as string[];
    return c;
  }

  #call(method: string, ...args: unknown[]): Promise<unknown> {
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, method, args });
    });
  }

  quads() { return this.#call('quads') as Promise<Quad[]>; }
  dump() { return this.#call('dump') as Promise<string>; }
  replace(quads: Quad[]) { return this.#call('replace', plainQuads(quads)) as Promise<void>; }
  add(quads: Quad[]) { return this.#call('add', plainQuads(quads)) as Promise<void>; }
  update(name: string, a: Record<string, Arg>) { return this.#call('update', name, a) as Promise<boolean>; }
  select(name: string, a: Record<string, Arg> = {}) { return this.#call('select', name, a) as Promise<Row[]>; }
  addConstructed(name: string, a: Record<string, Arg>) { return this.#call('addConstructed', name, a) as Promise<void>; }
  check() { return this.#call('check') as Promise<Breach[]>; }
}

/**
 * Quads as plain objects. postMessage copies only an object's own data properties, and some RDF
 * libraries keep a term's value behind a getter (n3 keeps it in `id`), so such a term reaches the
 * worker without its value.
 */
function plainQuads(quads: Quad[]): Quad[] {
  const t = (x: Term): Term => (x.termType === 'Literal'
    ? { termType: 'Literal', value: x.value, language: x.language, datatype: { termType: 'NamedNode', value: x.datatype.value } }
    : { termType: x.termType, value: x.value } as Term);
  return quads.map(q => ({ subject: t(q.subject) as Quad['subject'], predicate: t(q.predicate) as Quad['predicate'], object: t(q.object) }));
}
