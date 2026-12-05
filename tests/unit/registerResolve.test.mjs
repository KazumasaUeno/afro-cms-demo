// tests/unit/register.mjs: 拡張子なしの相対 import に .ts を補う規則の回帰テスト。
// 以前は /\.[a-z]+$/ で「.generated」を拡張子と誤認し、'./child.generated' を解決できなかった。
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('ドットを含むファイル名を拡張子なしで import できる', async () => {
  const m = await import('./fixtures/register/parent.ts');
  assert.equal(m.FROM_PARENT, 'child-generated');
});
