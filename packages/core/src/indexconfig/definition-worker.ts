/// <reference lib="webworker" />
import { DefinitionStore } from './definition-store.ts';

/**
 * A Web Worker that holds a DefinitionStore. DefinitionClient sends `{ id, method, args }`; the
 * worker answers `{ id, result }` or `{ id, error }`. The first message is `create`, with the
 * bundle and the saved N-Triples, and answers with the check query names.
 */
let store: DefinitionStore | undefined;
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (e: MessageEvent<{ id: number; method: string; args: unknown[] }>) => {
  const { id, method, args } = e.data;
  try {
    let result: unknown;
    if (method === 'create') {
      store = await DefinitionStore.create(args[0] as never, args[1] as string);
      result = store.checks;
    } else {
      if (!store) throw new Error('No definition store');
      result = await (store as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...args);
    }
    scope.postMessage({ id, result });
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
