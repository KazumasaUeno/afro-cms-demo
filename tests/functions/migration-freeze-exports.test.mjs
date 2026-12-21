// 移行の書き込み停止 F-2: functions の export を**すべて列挙**し、各 export が包み（common/freeze.ts）を通り、分類表（common/freezeTable.ts）にあることを検査する。
// 新しい関数を足して分類を忘れる／包みを通さずに登録すると、ここが落ちる（読み込みの時点でも落ちる）。test:functions が functions をビルドしてから走る（エミュレータは使わない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const KIND_OF_TRIGGER = { callableTrigger: 'callable', taskQueueTrigger: 'task', scheduleTrigger: 'schedule', eventTrigger: 'trigger' };

function triggerKind(fn) {
  const ep = fn.__endpoint;
  const kinds = Object.keys(KIND_OF_TRIGGER).filter((k) => ep[k] !== undefined);
  assert.ok(kinds.length === 1, `${JSON.stringify(Object.keys(ep))} は想定外のトリガ種別（onRequest などは包みが無い。freeze.ts に包みと分類を足す）`);
  return KIND_OF_TRIGGER[kinds[0]];
}

const index = require('../../functions/lib/index.js');
const { FREEZE_CLASSES } = require('../../functions/lib/common/freezeTable.js');
const { registeredFreezeGuards } = require('../../functions/lib/common/freeze.js');
const deployed = Object.entries(index).filter(([, v]) => typeof v === 'function' && v.__endpoint);

test('export された関数を 1 本以上列挙できる（0 件成功を防ぐ）。callable 42・task 7・schedule 2・trigger 1', () => {
  const byKind = {};
  for (const [, fn] of deployed) byKind[triggerKind(fn)] = (byKind[triggerKind(fn)] ?? 0) + 1;
  assert.deepEqual(byKind, { callable: 42, task: 7, schedule: 2, trigger: 1 });
});

test('すべての export が包みに登録されている（名前＝export 名・種別が一致）', () => {
  const guards = registeredFreezeGuards();
  const problems = [];
  for (const [name, fn] of deployed) {
    const cls = guards.get(name);
    if (!cls) { problems.push(`${name}: 包みを通っていない`); continue; }
    const kind = triggerKind(fn);
    const ok = kind === 'callable' ? cls.startsWith('callable:') : cls === kind;
    if (!ok) problems.push(`${name}: 実際は ${kind}・分類は ${cls}`);
  }
  assert.deepEqual(problems, []);
});

test('すべての export が分類表にある。表にあるのに export されていない名前もない（双方向）', () => {
  const exported = new Set(deployed.map(([n]) => n));
  assert.deepEqual([...exported].filter((n) => !(n in FREEZE_CLASSES)), [], '分類表に無い export');
  assert.deepEqual(Object.keys(FREEZE_CLASSES).filter((n) => !exported.has(n)), [], 'export されていない分類表の行');
  assert.deepEqual([...registeredFreezeGuards().keys()].filter((n) => !exported.has(n)), [], '登録されたが export されていない包み');
});
