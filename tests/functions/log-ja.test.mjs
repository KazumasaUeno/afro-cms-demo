// ローカルのログを日本語の 1 行にする（logJa）。本番は JSON のまま
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { jaLogLine, useJaLog } = req(join(libDir, 'ai/logJa.js'));
const RUN = 'rfec4f4d426173433268b2722e6bd3f770bd1a7d';

test('jaLogLine: 主なログは日本語の 1 行（案の番号・円・秒）', () => {
  assert.equal(jaLogLine('info', 'present.review', { runId: RUN, index: 1, status: 'ok', slots: 5, swapped: 0, removed: 1, ms: 12781 }), '・ [rfec4f4] 案2 違和感チェック: 5枠を確認・差し替え0・外した1（12.8秒）');
  assert.equal(jaLogLine('warn', 'present.review', { runId: RUN, index: 0, mobile: true, status: 'failed', code: 'review-bad-shape', finish: 'MAX_TOKENS', ms: 1000 }), '⚠ [rfec4f4] 案1（スマホ） 違和感チェックできず（review-bad-shape・MAX_TOKENS）→ チェック前のまま（1.0秒）');
  assert.equal(jaLogLine('info', 'present.ledger', { op: 'settle', runId: RUN, callKey: `present_${RUN}_v1_0_image-2`, worstJpy: 8, jpy: 8 }), '・ [rfec4f4] 案2 費用 画像生成2: 精算 8円（予約 8円）');
  assert.equal(jaLogLine('info', 'present.ledger.reserved', { runId: RUN, callKey: `present_${RUN}_v0_0_claude-check`, worstJpy: 6 }), '・ [rfec4f4] 案1 費用 文章の確認: 予約 6円');
  assert.equal(jaLogLine('info', 'present.task.done', { runId: RUN, taskKey: `present:${RUN}:m2:0`, durationMs: 130925 }), '・ [rfec4f4] 案3（スマホ） 完了（130.9秒）');
  assert.match(jaLogLine('warn', 'present stitch failed', { provider: 'gemini', index: 0, code: 'stitch-failed', httpStatus: 429, durationMs: 2907 }), /案1 デザイン生成（gemini） 失敗（stitch-failed・HTTP 429＝利用上限）/);
});

test('jaLogLine: 知らない名前は名前と主な項目（入れ子・ID の項目は出さない）', () => {
  assert.equal(jaLogLine('error', 'cms.tick', { runId: RUN, n: 3, nested: { a: 1 }, monthKey: '202612' }), '✖ [rfec4f4] cms.tick n=3');
});

test('useJaLog: エミュレータだけ（PRESENT_LOG_FORMAT=json で JSON に戻す）', () => {
  assert.equal(useJaLog({ FUNCTIONS_EMULATOR: 'true' }), true);
  assert.equal(useJaLog({ FUNCTIONS_EMULATOR: 'true', PRESENT_LOG_FORMAT: 'json' }), false);
  assert.equal(useJaLog({}), false);
});
