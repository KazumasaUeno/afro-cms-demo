// dist is an ESM package of its own (Code.fromAsset points at backend/dist). Nothing else is copied: the Lambda nodejs22 runtime provides AWS SDK v3.
import { writeFileSync } from 'node:fs';
writeFileSync(new URL('../dist/package.json', import.meta.url), JSON.stringify({ type: 'module' }) + '\n');
