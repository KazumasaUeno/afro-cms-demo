// U-0S: 配線（R-3 gen-ai-shared・R-6 空の barrel）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { root, read, exists } from './stg58Shared/_h.mjs';
import { plan } from '../../scripts/gen-ai-shared.mjs';

const DIRS = ['stage58', 'cms', 'quality', 'diagnosis'];

test('R-3: gen-ai-shared の plan が src/shared/{stage58,cms,quality,diagnosis} を functions/src/shared/ へ写す', () => {
  const dests = plan().map((i) => i.path.replace(/\\/g, '/'));
  for (const d of DIRS) {
    assert.ok(dests.some((p) => p.includes(`/functions/src/shared/${d}/`)), `${d} の写しが plan に無い`);
  }
  assert.ok(dests.some((p) => p.endsWith('/functions/src/shared/cms/doc.ts')));
  assert.ok(dests.some((p) => p.endsWith('/functions/src/shared/stage58/stage.ts')));
});

test('R-3: 写しがディスクにあり --check が 0 で終わる', () => {
  for (const f of ['stage58/stage.ts', 'cms/doc.ts', 'quality/registry.ts', 'diagnosis/due.ts']) assert.ok(exists(`functions/src/shared/${f}`), f);
  const r = spawnSync(process.execPath, ['scripts/gen-ai-shared.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('R-6: 空の barrel があり、functions/src/index.ts が結線する（W1 は index.ts に触らない）', () => {
  const idx = read('functions/src/index.ts');
  for (const d of ['build', 'quality', 'cms', 'diagnosis']) {
    assert.ok(exists(`functions/src/${d}/index.ts`), `${d}/index.ts`);
    assert.match(idx, new RegExp(`from '\\./${d}'`), `index.ts が ./${d} を読む`);
  }
});

test('R-6: 4 つの barrel（build・quality・cms・diagnosis）はすべて実装済みで、export を持つ（cms は U-B で実装）', () => {
  for (const d of ['build', 'quality', 'cms', 'diagnosis']) {
    const code = read(`functions/src/${d}/index.ts`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim();
    assert.match(code, /export\s/, `${d} は export を持つ`);
  }
});
