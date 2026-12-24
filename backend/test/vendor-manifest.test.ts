// SEC-L2: the vendored security-judging files (copied from afro-cms-demo @ 8e94c35) must match the recorded sha256, so a silent hand edit or a bad re-copy fails CI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../src/shared/vendor/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('MANIFEST.json', DIR), 'utf8')) as { sourceCommit: string; files: Record<string, string> };

test('vendor manifest: source commit recorded and every vendored file matches its sha256 (no extra, no missing)', () => {
  assert.equal(manifest.sourceCommit, '8e94c35afafce90b32d36bd75419b03b43b4c61c');
  const onDisk = readdirSync(DIR).filter((f) => f.endsWith('.ts')).sort();
  assert.deepEqual(onDisk, Object.keys(manifest.files).sort());
  for (const f of onDisk) assert.equal(createHash('sha256').update(readFileSync(new URL(f, DIR))).digest('hex'), manifest.files[f], `${f} differs from MANIFEST.json (hand edit?)`);
});
