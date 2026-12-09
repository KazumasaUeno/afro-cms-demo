// U-C: 診断（改善）の純粋な判定。AC I01 I02 I03 I04 I06 I09 I10 I11・NC-D1・NC-D2・UK-1・ST-17
// 契約（この表がテストの正。実装は functions/src/diagnosis/ の純モジュール＝firebase を import しない）:
//   plan.ts    planDiagnosisRequest({caller, project, mode, now, requestId, quota, job, globalCount}) -> {ok:true,cycle,seq,diagnosisId,useAi,reserve} | {ok:false,code}
//   apply.ts   applyDiagnosisSaved(operation, {cycle, seq, id, at}) -> {operation, stage}
//   settle.ts  settleReservation({reserved, aiCalled, failedAt}) -> {refund:boolean}
//   report.ts  buildReportCopy(diagnosis, {sharedAt}) -> allowlist の写し（shared でなければ throw）
//   followUp.ts buildFollowUpDraft({diagnosis, findingIds, byUid, now}) -> 下書き（新案件は作らない＝UK-1）
import { test } from 'node:test';
import assert from 'node:assert/strict';

const load = async (name) => {
  try { return await import(`../../functions/src/diagnosis/${name}.ts`); }
  catch (e) { assert.fail(`functions/src/diagnosis/${name}.ts を読めない（U-C 未実装）: ${e.message}`); }
};

const OP = { acceptedAt: '2026-01-31T16:00:00.000Z', diagnosis: { count: 0, lastCycle: 0 } }; // JST 2026-02-01 起点 -> 第1回 2026-06-01
const base = (over = {}) => ({
  caller: { uid: 'dev1', role: 'developer', active: true },
  project: { id: 'p1', assigneeUid: 'dev1', siteUrl: 'https://example.invalid/', operation: OP },
  mode: 'off',
  now: new Date('2026-06-02T10:00:00+09:00'),
  requestId: '3b241101-e2bb-4255-8caf-4136c566a962',
  quota: { cycle: 1, cycleCount: 0 },
  job: { state: 'idle' },
  globalCount: 0,
  ...over,
});
const plan = async (over) => (await load('plan')).planDiagnosisRequest(base(over));

// ---- AC-I01 認可 ----
test('AC-I01: admin と担当の開発者は実行できる', async () => {
  assert.equal((await plan({})).ok, true);
  assert.equal((await plan({ caller: { uid: 'a', role: 'admin', active: true } })).ok, true);
});
test('AC-I01: お客様・担当外の開発者・無効アカウント・未ログインは拒否', async () => {
  for (const caller of [
    { uid: 'c', role: 'customer', active: true },
    { uid: 'dev2', role: 'developer', active: true },
    { uid: 'dev1', role: 'developer', active: false },
    null,
  ]) {
    const r = await plan({ caller });
    assert.deepEqual([r.ok, r.code], [false, 'forbidden'], JSON.stringify(caller));
  }
});
test('AC-I01 偽申告: 呼び出し側の role をクライアントが書き換えても、project.assigneeUid で決まる（caller.uid が担当でない developer は拒否）', async () => {
  const r = await plan({ caller: { uid: 'dev1', role: 'developer', active: true }, project: { ...base().project, assigneeUid: 'dev9' } });
  assert.equal(r.code, 'forbidden');
});
test('段階: 運用・改善でない案件（operation 無し）は拒否', async () => {
  const r = await plan({ project: { ...base().project, operation: undefined } });
  assert.deepEqual([r.ok, r.code], [false, 'not-operation']);
});
test('requestId が UUID v4 でなければ拒否', async () => {
  for (const requestId of ['', 'abc', 123, undefined, '3b241101-e2bb-1255-8caf-4136c566a962']) {
    assert.equal((await plan({ requestId })).code, 'bad-request-id', String(requestId));
  }
});

// ---- 回の割り当て・ID（AC-I11 世代を鍵に）----
test('cycle = 今の回。seq = その回の何回目。ID は d{cycle}-{seq}', async () => {
  const r = await plan({ quota: { cycle: 1, cycleCount: 1 } });
  assert.deepEqual([r.cycle, r.seq, r.diagnosisId], [1, 2, 'd1-2']);
});
test('回が変わったら quota は 0 から数え直す（前の回の 3 回は持ち越さない）', async () => {
  const r = await plan({ now: new Date('2026-10-02T10:00:00+09:00'), quota: { cycle: 1, cycleCount: 3 } });
  assert.deepEqual([r.ok, r.cycle, r.seq, r.diagnosisId], [true, 2, 1, 'd2-1']);
});
test('第 1 回の期日前は cycle = 0（運用開始直後の初回診断を許す。NC-D3）', async () => {
  const r = await plan({ now: new Date('2026-03-01T10:00:00+09:00'), quota: { cycle: 0, cycleCount: 0 } });
  assert.deepEqual([r.ok, r.cycle, r.diagnosisId], [true, 0, 'd0-1']);
});
test('JST の期日の境界: 2026-05-31 23:59 JST は cycle 0、2026-06-01 00:00 JST は cycle 1', async () => {
  assert.equal((await plan({ now: new Date('2026-05-31T23:59:59+09:00'), quota: { cycle: 0, cycleCount: 0 } })).cycle, 0);
  assert.equal((await plan({ now: new Date('2026-06-01T00:00:00+09:00'), quota: { cycle: 0, cycleCount: 0 } })).cycle, 1);
});

// ---- AC-I04 上限 ----
test('AC-I04: 同じ回の 4 回目は cycle-cap で拒否（AI mode でも）', async () => {
  for (const mode of ['off', 'internal', 'on']) {
    const r = await plan({ mode, quota: { cycle: 1, cycleCount: 3 } });
    assert.deepEqual([r.ok, r.code], [false, 'cycle-cap'], mode);
  }
});
test('AC-I04: 全体の月 50 回に達したら 51 回目は global-cap で拒否（AI を使う mode のみ）。49 回目までは通る', async () => {
  assert.deepEqual([(await plan({ mode: 'internal', globalCount: 50 })).ok, (await plan({ mode: 'internal', globalCount: 50 })).code], [false, 'global-cap']);
  const ok = await plan({ mode: 'internal', globalCount: 49 });
  assert.equal(ok.ok, true);
  assert.equal(ok.reserve.globalCount, 50);
});
test('AC-I04/NC-D1: off では AI を呼ばない＝予約しない（reserve なし・useAi=false）。上限 50 に達していても基本チェックは通る', async () => {
  const r = await plan({ mode: 'off', globalCount: 50 });
  assert.equal(r.ok, true);
  assert.equal(r.useAi, false);
  assert.equal(r.reserve ?? null, null);
});
test('AI mode では useAi=true で quota（cycleCount+1）と全体（globalCount+1）を同じ予約で数える', async () => {
  const r = await plan({ mode: 'on', quota: { cycle: 1, cycleCount: 2 }, globalCount: 10 });
  assert.deepEqual([r.useAi, r.reserve.cycleCount, r.reserve.globalCount], [true, 3, 11]);
});
test('不明な mode は off と同じ（fail closed。AI を呼ばない）', async () => {
  for (const mode of ['', 'yes', undefined, 'ON ']) assert.equal((await plan({ mode })).useAi, false, String(mode));
});
test('JST の月境界: 全体の月は JST の暦月で数える（月が替われば globalCount は 0 から）', async () => {
  const m = await load('plan');
  assert.equal(typeof m.usageMonthKey, 'function', 'usageMonthKey(now) が無い');
  assert.equal(m.usageMonthKey(new Date('2026-06-30T15:00:00Z')), '202607'); // JST 7/1 00:00
  assert.equal(m.usageMonthKey(new Date('2026-06-30T14:59:59Z')), '202606');
});

// ---- AC-I11 二重 ----
test('AC-I11: job が running なら job-running（同時押し）。同じ回を二重に作らない', async () => {
  const r = await plan({ job: { state: 'running' } });
  assert.deepEqual([r.ok, r.code], [false, 'job-running']);
});

// ---- AC-I06 URL・取得失敗 ----
test('URL が無い案件は no-site-url で拒否（予約しない）', async () => {
  const r = await plan({ mode: 'on', project: { ...base().project, siteUrl: undefined } });
  assert.deepEqual([r.ok, r.code], [false, 'no-site-url']);
});
test('AC-I06: 取得失敗は AI を呼ばず返金する。AI の失敗（呼んだ後）は返金しない', async () => {
  const s = await load('settle');
  assert.equal(s.settleReservation({ reserved: true, aiCalled: false, failedAt: 'fetch' }).refund, true);
  assert.equal(s.settleReservation({ reserved: true, aiCalled: true, failedAt: 'ai' }).refund, false);
  assert.equal(s.settleReservation({ reserved: false, aiCalled: false, failedAt: 'fetch' }).refund, false, '予約していなければ返金するものも無い');
});

// ---- AC-I02 / NC-D1 improvement へ ----
test('AC-I02/NC-D1: 最初の診断（count 0→1）で improvement。基本チェックだけでも進む', async () => {
  const a = await load('apply');
  const r = a.applyDiagnosisSaved({ ...OP, diagnosis: { count: 0, lastCycle: 0 } }, { cycle: 1, seq: 1, id: 'd1-1', at: '2026-06-02T01:00:00.000Z' });
  assert.equal(r.stage, 'improvement');
  assert.deepEqual([r.operation.diagnosis.count, r.operation.diagnosis.lastCycle, r.operation.diagnosis.lastId], [1, 1, 'd1-1']);
});
test('2 回目以降: count+1・lastCycle は最大値（古い回で戻さない）', async () => {
  const a = await load('apply');
  const r = a.applyDiagnosisSaved({ ...OP, diagnosis: { count: 2, lastCycle: 2, lastId: 'd2-1' } }, { cycle: 1, seq: 2, id: 'd1-2', at: '2026-06-03T00:00:00.000Z' });
  assert.deepEqual([r.operation.diagnosis.count, r.operation.diagnosis.lastCycle], [3, 2]);
  assert.equal(r.stage, 'improvement');
});
test('入力の operation を書き換えない（純関数）', async () => {
  const a = await load('apply');
  const op = Object.freeze({ ...OP, diagnosis: Object.freeze({ count: 0, lastCycle: 0 }) });
  assert.doesNotThrow(() => a.applyDiagnosisSaved(op, { cycle: 1, seq: 1, id: 'd1-1', at: '2026-06-02T01:00:00.000Z' }));
});

// ---- NC-D2 / ST-17 お客様への写し ----
const DIAG = {
  id: 'd1-1', cycle: 1, seq: 1, at: '2026-06-02T01:00:00.000Z', byUid: 'dev1', byName: '開発 太郎',
  targetUrls: ['https://example.invalid/'], costMicroUsd: 8900, model: 'claude-haiku-5-5', promptVersion: 'PRM-DIAG@1',
  checks: [{ id: 'R-S1', ok: true, display: '24字' }], rawOutput: 'RAW', shared: false,
  ai: { score: 61, categories: [{ name: 'seo', score: 70 }], findings: [{ id: 'f1', title: '**太字**', detail: '[x](javascript:alert(1)) <b>t</b>', priority: 'high' }], catalogVersion: 'diag-catalog@1' },
};
test('NC-D2: reports の写しは allowlist のみ（費用・モデル・実行者 uid・生出力・プロンプト版を含まない）', async () => {
  const r = await load('report');
  const copy = r.buildReportCopy(DIAG, { sharedAt: '2026-06-03T00:00:00.000Z', includeAi: true });
  const banned = ['costMicroUsd', 'model', 'byUid', 'byName', 'rawOutput', 'promptVersion', 'targetUrls'];
  for (const k of banned) assert.ok(!(k in copy), `${k} が写しにある`);
  assert.ok(!JSON.stringify(copy).includes('8900') && !JSON.stringify(copy).includes('dev1') && !JSON.stringify(copy).includes('RAW'));
  assert.equal(copy.sharedAt, '2026-06-03T00:00:00.000Z');
  assert.ok(Array.isArray(copy.ai?.findings ?? copy.findings));
});
test('NC-D2: 共有していない（ボタンを通らない）診断は写せない／AI 無しの診断（基本チェックだけ）も写せる', async () => {
  const r = await load('report');
  assert.throws(() => r.buildReportCopy(DIAG, {}), /shared|sharedAt/);
  const noAi = { ...DIAG, ai: undefined };
  assert.doesNotThrow(() => r.buildReportCopy(noAi, { sharedAt: '2026-06-03T00:00:00.000Z' }));
});
test('ST-17: 所見の文字列は加工しない（Markdown・HTML・リンクをそのまま文字として渡し、画面が文字ノードで描く）', async () => {
  const r = await load('report');
  const copy = r.buildReportCopy(DIAG, { sharedAt: '2026-06-03T00:00:00.000Z', includeAi: true });
  const f = (copy.ai?.findings ?? copy.findings)[0];
  assert.equal(f.title, '**太字**');
  assert.equal(f.detail, '[x](javascript:alert(1)) <b>t</b>');
});
test('NC-D2 認可: shareDiagnosis は admin・担当だけ（お客様は拒否）', async () => {
  const r = await load('report');
  assert.equal(typeof r.canShareDiagnosis, 'function');
  assert.equal(r.canShareDiagnosis({ uid: 'dev1', role: 'developer', active: true }, { assigneeUid: 'dev1' }), true);
  assert.equal(r.canShareDiagnosis({ uid: 'a', role: 'admin', active: true }, { assigneeUid: 'dev1' }), true);
  assert.equal(r.canShareDiagnosis({ uid: 'c', role: 'customer', active: true }, { assigneeUid: 'dev1' }), false);
  assert.equal(r.canShareDiagnosis({ uid: 'dev2', role: 'developer', active: true }, { assigneeUid: 'dev1' }), false);
});

// ---- AC-I10 / UK-1 フォローアップ ----
const D2 = { ...DIAG, ai: { ...DIAG.ai, findings: [{ id: 'f1', title: 'A', detail: 'a', priority: 'high' }, { id: 'f2', title: 'B', detail: 'b', priority: 'low' }] } };
test('AC-I10/UK-1: 選んだ所見だけを followUps の下書きにする。新しい案件は作らない（siteKey・projectId を作らない）', async () => {
  const f = await load('followUp');
  const d = f.buildFollowUpDraft({ diagnosis: D2, findingIds: ['f2'], byUid: 'dev1', now: new Date('2026-06-05T00:00:00Z') });
  assert.equal(d.status, 'draft');
  assert.deepEqual(d.findings.map((x) => x.id), ['f2']);
  assert.ok(!('siteKey' in d) && !('newProjectId' in d) && !('siteUrl' in d));
  assert.equal(d.diagnosisId, 'd1-1');
});
test('AC-I10 偽申告 T-C2: 存在しない所見・空・重複・多すぎる選択は拒否', async () => {
  const f = await load('followUp');
  const mk = (findingIds) => () => f.buildFollowUpDraft({ diagnosis: D2, findingIds, byUid: 'dev1', now: new Date() });
  assert.throws(mk([]));
  assert.throws(mk(['zzz']));
  assert.throws(mk(['f1', 'zzz']));
  assert.throws(mk('f1'));
  assert.deepEqual(f.buildFollowUpDraft({ diagnosis: D2, findingIds: ['f1', 'f1'], byUid: 'dev1', now: new Date() }).findings.map((x) => x.id), ['f1'], '重複は 1 件にまとめる');
});

// ---- AI 無効時の画面向け: 基本チェックだけの診断の形 ----
test('NC-D1: 基本チェックだけの診断（ai なし）を保存用に組み立てられる。ai は無い・費用 0', async () => {
  const p = await load('plan');
  assert.equal(typeof p.buildBasicDiagnosis, 'function', 'buildBasicDiagnosis が無い');
  const d = p.buildBasicDiagnosis({ cycle: 1, seq: 1, at: '2026-06-02T01:00:00.000Z', byUid: 'dev1', byName: 'x', targetUrls: ['https://example.invalid/'], checks: [{ id: 'R-S1', ok: true, display: '24字' }] });
  assert.ok(!('ai' in d) || d.ai == null);
  assert.equal(d.costMicroUsd ?? 0, 0);
  assert.equal(d.shared, false);
  assert.equal(d.id, 'd1-1');
});
