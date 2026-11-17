import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5178 },
  // @sparql-query-lib/runtime-oxigraph is linked from a sqlib checkout and would otherwise resolve
  // oxigraph from that checkout's node_modules, putting a second 4 MB WebAssembly build in the bundle.
  resolve: { dedupe: ['oxigraph'] },
});
