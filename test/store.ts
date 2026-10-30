import { BUNDLE, storeSource, type Runner } from '@wrybill/core';

/** A runner over an Oxigraph store holding one Turtle document, as the app makes for Turtle in the page. */
export async function storeRunner(ttl: string, graph = 'urn:wrybill:test'): Promise<Runner> {
  return (await storeSource('test', [{ content: ttl, graph }], BUNDLE)).runner;
}
