// U-B テスト先行: 配線（サーバー＋クライアント）。O01〜O17 が実体につながっているかを Grep で固定（呼び出し元 0 件 = 未実装）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, exists } from './stg58Cms/_f.mjs';
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const F = 'functions/src/cms';
const files = () => ['index.ts', 'callables.ts', 'transition.ts', 'save.ts', 'tick.ts', 'deliver.ts', 'image.ts', 'hash.ts'].filter((f) => exists(`${F}/${f}`)).map((f) => ({ f, s: strip(read(`${F}/${f}`)) }));

test('U-B: barrel が 9 つの関数を export する（saveCmsPage・transitionCmsPage・finalizeCmsAsset・deleteCmsAsset・setPublishTarget・retryPublish・deliverCmsPublishTask・cmsTick・runCmsTickNow）', () => {
  const all = files().map((x) => x.s).join('\n');
  for (const n of ['saveCmsPage', 'transitionCmsPage', 'finalizeCmsAsset', 'deleteCmsAsset', 'setPublishTarget', 'retryPublish', 'deliverCmsPublishTask', 'cmsTick', 'runCmsTickNow']) {
    assert.match(all, new RegExp(`export\\s+(const|function)\\s+${n}\\b|export\\s*\\{[^}]*\\b${n}\\b`), n);
  }
  assert.match(strip(read(`${F}/index.ts`)), /from '\.\/callables'|from '\.\/transition'/, 'barrel が実体を読む');
});

test('ST-05: publisher SA（serviceAccount）を持つのは deliverCmsPublishTask・cmsTick・runCmsTickNow の 3 本だけ。他は既定 SA', () => {
  const s = files().map((x) => x.s).join('\n');
  const withSa = [...s.matchAll(/export\s+const\s+(\w+)\s*=\s*guardedOn(?:Call|Schedule|Task)\('\w+',\s*([\s\S]*?)\n\}\);?/g)].filter((m) => /serviceAccount\s*:/.test(m[2])).map((m) => m[1]).sort();
  assert.deepEqual(withSa, ['cmsTick', 'deliverCmsPublishTask', 'runCmsTickNow']);
  assert.match(s, /serviceAccount\s*:\s*[A-Z_]*PUBLISHER[A-Z_]*|serviceAccount\s*:\s*'[^']*@[^']*\.iam\.gserviceaccount\.com'/, '完全形のメール（11-30 の 400 の再発防止）');
});

test('ST-05: ユーザー向け callable（transition/save/setPublishTarget/retry/asset）は AWS アダプタ・aws-sdk を import しない', () => {
  for (const f of ['callables.ts', 'transition.ts', 'save.ts', 'image.ts']) {
    if (!exists(`${F}/${f}`)) continue;
    const s = strip(read(`${F}/${f}`));
    assert.doesNotMatch(s, /publish\/aws|AwsPublisher|@aws-sdk|selectPublisher/, f);
  }
  assert.ok(exists(`${F}/callables.ts`) || exists(`${F}/transition.ts`), 'U-B の実体が無い');
});

test('F-6: deliverCmsPublishTask は onTaskDispatched（maxAttempts 1・maxConcurrent 5）。cmsTick は onSchedule 15 分・Asia/Tokyo・retryCount 0', () => {
  const s = files().map((x) => x.s).join('\n');
  assert.match(s, /guardedOnTask\(/); assert.match(s, /maxAttempts:\s*1/); assert.match(s, /maxConcurrentDispatches:\s*5|maxConcurrent:\s*5/);
  assert.match(s, /guardedOnSchedule\(/); assert.match(s, /\*\/15 \* \* \* \*/); assert.match(s, /Asia\/Tokyo/);
});

test('F-6: callable は TX の中で publishJobs を積み、TX の後で enqueue。enqueue 失敗は WARN cms.enqueue.failed だけ（throw しない）', () => {
  const s = files().map((x) => x.s).join('\n');
  const tx = s.indexOf('runTransaction'); const enq = s.search(/enqueue\(|getFunctions\(\)\.taskQueue|taskQueue\(/);
  assert.ok(tx >= 0 && enq > tx, 'runTransaction の後に enqueue がある');
  assert.match(s, /publishJobs/); assert.match(s, /cms\.enqueue\.failed/); assert.match(s, /cms\.enqueue\.duplicate/);
  assert.match(s, /catch\s*\([^)]*\)\s*\{[^}]*logger\.warn\(\s*'cms\.enqueue\.failed'/);
});

test('ST-01/ST-15①: cmsEvents・approvals への set/update/delete 経路が 0 件（create() だけ）', () => {
  for (const { f, s } of files()) {
    assert.doesNotMatch(s, /cmsEvents[^;\n]{0,200}\.(set|update|delete)\(/, `${f}: cmsEvents の書き換え`);
    assert.doesNotMatch(s, /\.(set|update|delete)\(\s*[A-Za-z_.]*(event|Event)Ref/, `${f}: event ref の書き換え`);
  }
  const s = files().map((x) => x.s).join('\n');
  assert.match(s, /collection\('cmsEvents'\)|cmsEvents/); assert.match(s, /\.create\(/);
});

test('ST-06/ST-13: 配信と予約到来で archived・stage・mode を読み直し、現行スキーマで再検査し、共有の renderCmsHtml/renderLayout を使う', () => {
  const d = strip(read(`${F}/deliver.ts`)); const t = files().map((x) => x.s).join('\n');
  for (const w of ['archived', 'stage', 'mode']) assert.match(d, new RegExp(w));
  assert.match(d, /validateCmsDoc/); assert.match(d, /renderCmsHtml/); assert.match(d, /renderLayout/); assert.match(d, /checkLayout/); assert.match(d, /selectPublisher/);
  assert.match(t, /scheduledCancelled/);
});

test('UK-5/ST-12: レイアウトは admin だけの setPublishTarget（layoutHtml）で受ける。mode:aws は verifying で保存し verify job を積む。Storage の直書き経路を作らない', () => {
  const s = files().map((x) => x.s).join('\n');
  assert.match(s, /layoutHtml/); assert.match(s, /checkLayout/); assert.match(s, /'verifying'/); assert.match(s, /kind:\s*'verify'/); assert.match(s, /verify-\$\{/);
  const sr = read('storage.rules');
  const blk = sr.match(/match \/cms\/\{[^}]*\}\/layout\/[^{]*\{([\s\S]*?)\n\s*\}/);
  assert.ok(blk, 'layout の match 節がある');
  assert.doesNotMatch(blk[1].replace(/allow write: if false;/g, ''), /allow\s+(write|create|update|delete)\b/, 'クライアントがレイアウトを書けない');
});

test('ST-18: runCmsTickNow は admin 判定と lastRedeliverAllAt を持つ', () => {
  const s = files().map((x) => x.s).join('\n');
  assert.match(s, /lastRedeliverAllAt/); assert.match(s, /system\/cmsTick|doc\('cmsTick'\)/);
});

test('クライアント配線: src/live/cmsActions.ts が saveCmsPage / transitionCmsPage / setPublishTarget / retryPublish を httpsCallable で呼ぶ（東京リージョン）', () => {
  assert.ok(exists('src/live/cmsActions.ts'), 'src/live/cmsActions.ts が無い（呼び出し元 0 件 = 未実装）');
  const s = read('src/live/cmsActions.ts');
  for (const n of ['saveCmsPage', 'transitionCmsPage', 'setPublishTarget', 'retryPublish']) assert.match(s, new RegExp(`httpsCallable[^;]*'${n}'`), n);
  assert.match(s, /FUNCTIONS_REGION|functionsRegion/);
});

test('クライアント配線: cmsActions.ts は cmsPages / cmsEvents / publishJobs / cmsAssets をクライアント SDK で直接書かない（画面配線は W2。ここでは import 元を要求しない）', () => {
  assert.ok(exists('src/live/cmsActions.ts'), 'src/live/cmsActions.ts が無い');
  assert.doesNotMatch(read('src/live/cmsActions.ts'), /\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction)\(/);
});
