// W1b ub-cms-docs: docs/operations/RUNBOOK_CMS.md の存在と必須節を検査する。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(root, 'docs/operations/RUNBOOK_CMS.md');
const exists = fs.existsSync(file);
const text = exists ? fs.readFileSync(file, 'utf8') : '';

test('RUNBOOK_CMS.md が存在し空ではない', () => {
  assert.ok(exists, 'docs/operations/RUNBOOK_CMS.md がありません');
  assert.ok(text.length > 500, `短すぎる: ${text.length} 文字`);
});

for (const kw of ['CMS_PUBLISH_MODE', 'Cloud Tasks', 'Scheduler', 'retryPublish', 'rollback']) {
  test(`RUNBOOK_CMS.md に「${kw}」を含む節がある`, () => {
    assert.ok(exists, 'RUNBOOK_CMS.md がありません');
    const re = new RegExp(kw, 'i');
    const heads = text.split(/\r?\n/).filter((l) => /^#{1,4}\s/.test(l));
    assert.ok(re.test(text), `本文に ${kw} が無い`);
    assert.ok(heads.some((h) => re.test(h)), `見出しに ${kw} が無い（節として存在しない）`);
  });
}

test('RUNBOOK_CMS.md が主要関数と運用チェックに触れている', () => {
  assert.ok(exists, 'RUNBOOK_CMS.md がありません');
  for (const kw of ['cmsTick', 'deliverCmsPublishTask', 'runCmsTickNow', 'DryRun', 'overdueScheduled30m', 'heartbeat']) {
    assert.ok(text.includes(kw), `${kw} への言及が無い`);
  }
});

test('RUNBOOK_CMS.md に 11-30 の 400 エラー対策（SA のフルメール）がある', () => {
  assert.ok(exists, 'RUNBOOK_CMS.md がありません');
  assert.match(text, /400/, '400 エラーへの言及が無い');
  assert.match(text, /iam\.gserviceaccount\.com/, 'SA のフルメールアドレス（…@…iam.gserviceaccount.com）の記載が無い');
});
