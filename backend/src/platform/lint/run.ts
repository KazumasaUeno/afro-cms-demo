// CLI: `npm run lint` in backend/. Exit 1 on any forbidden import in backend/contracts, backend/src (and transitive relative imports).
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { format, scan } from './import-guard.ts';

const backendRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const violations = scan([join(backendRoot, 'contracts'), join(backendRoot, 'src')]);
if (violations.length) {
  for (const v of violations) console.error(format(v, backendRoot));
  console.error(`lint: ${violations.length} forbidden Firebase import(s)`);
  process.exit(1);
}
console.log('lint: OK (0 forbidden Firebase imports in backend/contracts + backend/src)');
