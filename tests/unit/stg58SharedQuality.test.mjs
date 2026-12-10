// U-0S: 品質の共用（NC-3 checklist-missing・AC-Q14・ST-14）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CHECKLISTS, resolveChecklist, validateItemIds, checksHash } from '../../src/shared/quality/registry.ts';

test('NC-3: 登録簿は v1 だけ。未登録の版は checklist-missing', () => {
  assert.deepEqual(Object.keys(CHECKLISTS), ['1']);
  assert.equal(resolveChecklist(1).ok, true);
  assert.deepEqual(resolveChecklist(2), { ok: false, code: 'checklist-missing' });
});

test('AC-Q14: 版に無い項目 ID は拒否（宙に浮かない）', () => {
  const cl = { version: 1, hash: 'h', itemIds: ['a1', 'a2'] };
  assert.deepEqual(validateItemIds(cl, ['a1', 'a2']), { ok: true });
  assert.deepEqual(validateItemIds(cl, ['a1', 'zz']), { ok: false, unknown: ['zz'] });
  assert.equal(validateItemIds(cl, []).ok, false);
});

const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v);
const ev = (u) => ({ afro: { uid: 'a' + u, at: '2026-12-01T00:00:00.000Z' }, client: { uid: 'c' + u, at: '2026-12-02T00:00:00.000Z' } });
const input = { projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'h', items: { a1: ev(1), a2: ev(2) } };

test('ST-14: checksHash = sha256(canonicalJSON({projectId, revision, checklistVersion, checklistHash, items}))（キー順に依存しない）', () => {
  const want = createHash('sha256').update(canon(input)).digest('hex');
  assert.equal(checksHash(input), want);
  assert.equal(checksHash({ items: input.items, checklistHash: 'h', checklistVersion: 1, revision: 1, projectId: 'p1' }), want);
});

test('ST-14: projectId・revision・版・版の hash・項目 ID のどれを変えても hash が変わる', () => {
  const h0 = checksHash(input);
  const variants = [
    { ...input, projectId: 'p2' }, { ...input, revision: 2 }, { ...input, checklistVersion: 2 }, { ...input, checklistHash: 'h2' },
    { ...input, items: { a1: ev(1), a3: ev(2) } },
    { ...input, items: { a1: ev(2), a2: ev(1) } },
  ];
  for (const v of variants) assert.notEqual(checksHash(v), h0);
});
