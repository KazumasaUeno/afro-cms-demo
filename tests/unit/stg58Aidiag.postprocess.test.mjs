// U-AI: ガード G-1..G-10（I07 点数は AI が出さない・I08 数字を作らない）・ST-16/17（文字ノード前提）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postprocessDiagnosis } from '../../functions/src/ai/diagnosisPostprocess.ts';
import { baseRaw, CTX, AI_IDS, deep, banNetwork } from './stg58Aidiag/stg58AidiagCommon.mjs';

test.before(() => banNetwork());
const run = (raw, ctx = CTX) => postprocessDiagnosis(raw, ctx);
const item = (r, id) => r.items.find((i) => i.id === id);

test('G-0: 正常系。items は 11 件ちょうど・サーバー値の欄（score/total）を持たない', () => {
  const r = run(baseRaw());
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 11);
  assert.deepEqual(r.items.map((i) => i.id).sort(), [...AI_IDS].sort());
  for (const k of ['score', 'total', 'categories', 'model', 'promptVersion']) assert.ok(!(k in r), `${k} は AI 後処理の出力に無い`);
});

test('G-1: JSON でない・Schema 違反（未知の verdict・欠けた必須・型違い）は全体を失敗', () => {
  for (const bad of [null, 'text', 42, [], {}, { ...baseRaw(), items: 'x' }, { ...baseRaw(), summary: 3 }]) assert.equal(run(bad).ok, false, JSON.stringify(bad));
  const raw = baseRaw(); raw.items[0].verdict = 'excellent';
  assert.equal(run(raw).ok, false);
  const raw2 = baseRaw(); raw2.proposals[0].priority = 'urgent';
  assert.equal(run(raw2).ok, false);
});

test('G-1: AI が点数の欄を出しても採用しない（score・total は結果に出ない）', () => {
  const r = run({ ...baseRaw(), score: 99, total: 99, categories: { seo: 99 } });
  assert.equal(r.ok, true);
  assert.ok(!('score' in r) && !('total' in r) && !('categories' in r));
});

test('G-2: 欠け→unknown で補う・重複→先頭だけ・未知 id は捨てる・欠け+未知が 3 件以上は全体失敗', () => {
  const raw = baseRaw(); raw.items = raw.items.filter((i) => i.id !== 'A-T2');
  const r = run(raw); assert.equal(r.ok, true); assert.equal(item(r, 'A-T2').verdict, 'unknown'); assert.equal(r.items.length, 11);
  const dup = baseRaw(); dup.items.push({ id: 'A-S1', verdict: 'poor', evidence: [], note: '後勝ちにしない' });
  assert.equal(item(run(dup), 'A-S1').verdict, 'good');
  const unk = baseRaw(); unk.items.push({ id: 'A-ZZ', verdict: 'good', evidence: [], note: 'x' });
  const ru = run(unk); assert.equal(ru.ok, true); assert.ok(!ru.items.some((i) => i.id === 'A-ZZ'));
  const many = baseRaw(); many.items = many.items.filter((i) => !['A-T1', 'A-T2'].includes(i.id)); many.items.push({ id: 'A-ZZ', verdict: 'good', evidence: [], note: 'x' });
  assert.equal(run(many).ok, false);
});

test('G-3: 字数・件数の上限で切り詰める（summary 300・note 120・title 60・detail 300・所見 6・提案 8・evidence 2）', () => {
  const raw = baseRaw({ summary: 'あ'.repeat(500) });
  raw.items[0].note = 'い'.repeat(500);
  raw.findings = Array.from({ length: 9 }, (_, i) => ({ categoryId: 'seo', title: 'う'.repeat(100), detail: 'え'.repeat(500), basedOn: ['R-S2'] }));
  raw.proposals = Array.from({ length: 12 }, () => ({ categoryId: 'seo', title: 'お', detail: 'か', priority: 'low', effort: 'S', basedOn: ['R-S2'] }));
  const r = run(raw);
  assert.equal(r.ok, true);
  assert.ok([...r.summary].length <= 300);
  assert.ok([...item(r, 'A-S1').note].length <= 120);
  assert.equal(r.findings.length, 6);
  assert.ok(r.findings.every((f) => [...f.title].length <= 60 && [...f.detail].length <= 300));
  assert.equal(r.proposals.length, 8);
});

test('G-4: 出力の連絡先・ドメインが置き換わった所見・提案は捨てる（ごまかさない）', () => {
  const raw = baseRaw();
  raw.findings.push({ categoryId: 'seo', title: '連絡', detail: 'info@example.co.jp へ連絡', basedOn: ['R-S2'] });
  raw.proposals.push({ categoryId: 'seo', title: 'URL', detail: 'www.example.co.jp を直す', priority: 'low', effort: 'S', basedOn: ['R-S2'] });
  const r = run(raw);
  assert.equal(r.findings.length, 1);
  assert.equal(r.proposals.length, 1);
  assert.ok(!JSON.stringify(r).includes('example.co.jp'));
});

test('G-5: 引用は NFKC・空白正規化のうえで部分一致。全角数字・改行差は一致扱い', () => {
  const raw = baseRaw();
  raw.items.find((i) => i.id === 'A-N2').verdict = 'good';
  raw.items.find((i) => i.id === 'A-N2').evidence = [{ pageKey: 'p0', quote: '診療時間は9時から18時までです' }]; // 本文は全角数字
  raw.items.find((i) => i.id === 'A-N3').verdict = 'good';
  raw.items.find((i) => i.id === 'A-N3').evidence = [{ pageKey: 'p1', quote: '初診料 は 3,000円 です' }];
  const r = run(raw);
  assert.equal(item(r, 'A-N2').verdict, 'good');
  assert.equal(item(r, 'A-N3').verdict, 'good');
  assert.equal(r.flags.unverifiedEvidence, 0);
});

test('G-5: 引用が本文に無い／別ページの本文だけにある／送っていない pageKey → 捨てて unknown に落とす・件数を flags に', () => {
  const raw = baseRaw();
  const a = raw.items.find((i) => i.id === 'A-S1'); a.evidence = [{ pageKey: 'p0', quote: '当院は新宿の眼科です' }];
  const b = raw.items.find((i) => i.id === 'A-F1'); b.evidence = [{ pageKey: 'p1', quote: 'ご予約はお電話からどうぞ' }];
  const c = raw.items.find((i) => i.id === 'A-C1'); c.evidence = [{ pageKey: 'p4', quote: '初診料' }];
  const r = run(raw);
  for (const id of ['A-S1', 'A-F1', 'A-C1']) assert.equal(item(r, id).verdict, 'unknown', id);
  assert.equal(r.flags.unverifiedEvidence, 3);
});

test('G-5: 引用が 1 つでも有効なら判定は残る（無効な引用だけ捨てる）', () => {
  const raw = baseRaw();
  raw.items.find((i) => i.id === 'A-S1').evidence = [{ pageKey: 'p0', quote: '当院は渋谷駅前の歯科医院です' }, { pageKey: 'p0', quote: '存在しない文' }];
  const r = run(raw);
  assert.equal(item(r, 'A-S1').verdict, 'good');
  assert.equal(item(r, 'A-S1').evidence.length, 1);
  assert.equal(r.flags.unverifiedEvidence, 1);
});

test('G-6: 引用つき判定の照合失敗率が 30% を超えたら全体失敗（30% ちょうどは通す）', () => {
  const mkRaw = (bad) => {
    const raw = baseRaw();
    const ids = ['A-S1', 'A-F1', 'A-C1', 'A-C2', 'A-N1', 'A-N2', 'A-N3', 'A-T1', 'A-T2', 'A-S2'];
    ids.forEach((id, i) => {
      const it = raw.items.find((x) => x.id === id);
      it.verdict = 'good';
      it.evidence = [{ pageKey: 'p0', quote: i < bad ? `存在しない文${i}` : '当院は渋谷駅前の歯科医院です' }];
    });
    return raw;
  };
  assert.equal(run(mkRaw(3)).ok, true, '3/10 = 30% は通る');
  const over = run(mkRaw(4));
  assert.equal(over.ok, false, '4/10 = 40% は失敗');
});

test('G-7 (I08): 根拠の無い数字を含む所見・提案は捨てる。summary は空にする。件数を flags に', () => {
  const raw = baseRaw({ summary: 'アクセスが 35% 増えます。' });
  raw.findings.push({ categoryId: 'seo', title: '効果', detail: '直すと問い合わせが 2 倍になります', basedOn: ['R-S2'] });
  raw.proposals.push({ categoryId: 'seo', title: '順位', detail: '検索 3 位を狙えます', priority: 'low', effort: 'S', basedOn: ['R-S2'] });
  const r = run(raw);
  assert.equal(r.summary, '');
  assert.equal(r.findings.length, 1);
  assert.equal(r.proposals.length, 1);
  assert.equal(r.flags.unsupportedNumbers, 3);
});

test('G-7 (I08): 送った本文・ルールの表示値にある数字は許す（全角→半角・カンマ差も同じ数字）', () => {
  const raw = baseRaw();
  raw.findings.push({ categoryId: 'speed', title: '速度', detail: '応答は 1850ms でした。初診料は 3000円 と書かれています。診療は 9時 から。', basedOn: ['R-P1'] });
  raw.findings.push({ categoryId: 'mobile', title: 'サイズ', detail: 'ページは約 1.2MB です。', basedOn: ['R-M2'] });
  const r = run(raw);
  assert.equal(r.findings.length, 3);
  assert.equal(r.flags.unsupportedNumbers, 0);
});

test('G-8: basedOn の id が実在しない／根拠が合格のルールだけ／unknown だけ → 提案を捨てる', () => {
  const raw = baseRaw();
  raw.proposals.push({ categoryId: 'seo', title: 'a', detail: 'a', priority: 'low', effort: 'S', basedOn: ['R-ZZ'] });
  raw.proposals.push({ categoryId: 'seo', title: 'b', detail: 'b', priority: 'low', effort: 'S', basedOn: ['R-S1'] }); // R-S1 は合格
  raw.proposals.push({ categoryId: 'seo', title: 'c', detail: 'c', priority: 'low', effort: 'S', basedOn: ['A-S2'] }); // unknown
  raw.proposals.push({ categoryId: 'seo', title: 'd', detail: 'd', priority: 'low', effort: 'S', basedOn: ['A-S1'] }); // good
  raw.proposals.push({ categoryId: 'seo', title: 'e', detail: 'e', priority: 'low', effort: 'S', basedOn: [] });
  raw.proposals.push({ categoryId: 'seo', title: 'f', detail: 'f', priority: 'low', effort: 'M', basedOn: ['A-F1'] }); // partial: 残る
  const r = run(raw);
  assert.deepEqual(r.proposals.map((p) => p.title), ['説明文を足す', 'f']);
});

test('G-8: 根拠にした AI 項目の引用が G-5 で落ちたら（unknown になるので）その提案も捨てる', () => {
  const raw = baseRaw();
  raw.items.find((i) => i.id === 'A-F1').evidence = [{ pageKey: 'p0', quote: '存在しない文' }];
  raw.proposals = [{ categoryId: 'firstView', title: 'x', detail: 'x', priority: 'low', effort: 'S', basedOn: ['A-F1'] }];
  raw.findings = [{ categoryId: 'seo', title: '説明文が無い', detail: 'なし', basedOn: ['R-S2'] }];
  const r = run(raw);
  assert.equal(r.proposals.length, 0);
});

test('G-9: priority high は不合格ルールか poor を根拠に含むときだけ。それ以外は medium に下げる', () => {
  const raw = baseRaw();
  raw.proposals = [
    { categoryId: 'seo', title: 'p1', detail: 'd', priority: 'high', effort: 'S', basedOn: ['R-S2'] },
    { categoryId: 'conversion', title: 'p2', detail: 'd', priority: 'high', effort: 'S', basedOn: ['A-C1'] },
    { categoryId: 'firstView', title: 'p3', detail: 'd', priority: 'high', effort: 'S', basedOn: ['A-F1'] }, // partial のみ
  ];
  const r = run(raw);
  const by = Object.fromEntries(r.proposals.map((p) => [p.title, p.priority]));
  assert.deepEqual(by, { p1: 'high', p2: 'high', p3: 'medium' });
});

test('G-10: 有効な AI 項目が 0 で不合格項目がある／提案が 0 で不合格がある → 全体失敗（改善点なしと誤らない）', () => {
  const none = baseRaw(); none.items = none.items.map((i) => ({ ...i, verdict: 'unknown', evidence: [] }));
  assert.equal(run(none).ok, false);
  const noProp = baseRaw({ proposals: [] });
  assert.equal(run(noProp).ok, false);
  // 不合格が 1 つも無ければ提案 0 でも失敗にしない
  const allPass = baseRaw({ proposals: [], findings: [] });
  assert.equal(run(allPass, { ...CTX, ruleResults: CTX.ruleResults.map((x) => ({ ...x, ok: true })) }).ok, true);
});

test('ST-16/17: 出力の文字列は文字ノード前提のプレーン文字列。制御文字・向きの制御を除く／構造は JSON だけ', () => {
  const raw = baseRaw();
  raw.findings[0].detail = '説明\u0000文\u202eが無い<img src=x onerror=alert(1)>';
  raw.items[0].note = '理由\u202e';
  const r = run(raw);
  const s = JSON.stringify(r);
  assert.ok(!/[\u0000-\u0008\u000B-\u001F\u202a-\u202e\u2066-\u2069]/.test(r.findings[0].detail + r.items[0].note));
  assert.ok(typeof s === 'string' && r.findings.every((f) => typeof f.detail === 'string'));
});

test('ST-17: 診断の表示部は innerHTML 系を使わない（文字ノードとして描く）', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const gl = (d) => fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))).filter((f) => /diagnos/i.test(f) && /\.(tsx?|jsx?)$/.test(f)) : [];
  const files = [...gl(path.join(root, 'src')), ...gl(path.join(root, 'functions/src'))];
  assert.ok(files.length > 0, '診断の実装ファイルが見つからない');
  for (const f of files) assert.ok(!/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/.test(fs.readFileSync(f, 'utf8')), f);
});
