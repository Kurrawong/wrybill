import { defineConfig } from 'vite';

// Workspace packages and their dependencies are bundled into dist/, so the built CLI
// needs no node_modules. ELK, loaded only for the layered view, is a separate chunk in dist/assets.
export default defineConfig({
  ssr: { noExternal: true },
  build: { emptyOutDir: true },
});
