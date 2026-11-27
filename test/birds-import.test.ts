import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ExportBundle } from '../packages/core/src/sparql/bundle.ts';
import { DefinitionClient } from '../packages/core/src/indexconfig/definition-client.ts';
import { DefinitionStore } from '../packages/core/src/indexconfig/definition-store.ts';
import { exportConfig, importConfig, newBuilder } from '../packages/app/src/index-builder-model.ts';

const bundle = JSON.parse(readFileSync(new URL('./fixtures/index-config.bundle.json', import.meta.url), 'utf8')) as ExportBundle;
const birds = readFileSync(new URL('./fixtures/birds-config.ttl', import.meta.url), 'utf8');
const SHAPES = ['SpeciesShape', 'OccurrenceShape', 'SiteShape', 'ResightingShape', 'BandedBirdShape', 'ConceptShape'];

/**
 * Stands in for a Web Worker running definition-worker.ts: every message is structured-cloned in
 * both directions, as postMessage does, so terms that keep their value behind a getter lose it here
 * exactly as they do in a browser.
 */
function clonedWorker(): Worker {
  let store: DefinitionStore | undefined;
  const w = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    onerror: null,
    postMessage(m: { id: number; method: string; args: unknown[] }) {
      const { id, method, args } = structuredClone(m);
      void (async () => {
        let reply: unknown;
        try {
          if (method === 'create') { store = await DefinitionStore.create(args[0] as never, args[1] as string); reply = { id, result: store.checks }; }
          else reply = { id, result: await (store as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...args) };
        } catch (err) { reply = { id, error: (err as Error).message }; }
        w.onmessage?.({ data: structuredClone(reply) } as MessageEvent);
      })();
    },
  };
  return w as unknown as Worker;
}

describe('importing the birds dataset configuration', () => {
  it('keeps every shape, the nested block and the alternative paths', async () => {
    const b = await newBuilder(bundle);
    await importConfig(b, birds);
    const out = await exportConfig(b);
    for (const s of SHAPES) expect(out).toContain(s);
    expect(out).toContain('alternativePath');
    expect(out).toContain('nested');
  });

  it('imports through a store in a worker, whose messages are cloned', async () => {
    const store = await DefinitionClient.create(clonedWorker(), bundle);
    const b = await newBuilder(bundle, undefined, store);
    await importConfig(b, birds);
    const out = await exportConfig(b);
    for (const s of SHAPES) expect(out).toContain(s);
  });
});
