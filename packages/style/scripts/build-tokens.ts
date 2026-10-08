// Writes packages/style/tokens.css from src/tokens.ts. Run with `pnpm tokens`.
import { writeFileSync } from 'node:fs';
import { tokensCss } from '../src/tokens.ts';

const out = new URL('../tokens.css', import.meta.url);
writeFileSync(out, tokensCss());
console.log(`wrote ${out.pathname}`);
