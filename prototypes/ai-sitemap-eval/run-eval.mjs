#!/usr/bin/env node
// サイトマップ AI の評価（LIVE_SITEMAP_AI.md §6）。prototypes/ 配下。本番 DB・認証・API に接続しない。架空の案件だけ。
// 本番と同じコード（functions/lib/ai。npm run build:functions 後）を通す: beforeTreeFromNav → buildSitemapPayload → generateSitemap（postprocessSitemap 込み）→ validateSitemapDoc
//   node prototypes/ai-sitemap-eval/run-eval.mjs --dry-run   … 送信内容を作るだけ（API を呼ばない・費用 0）
//   node prototypes/ai-sitemap-eval/run-eval.mjs --go        … 実 API（ユーザー GO 後。評価専用キーをユーザーの環境変数 ANTHROPIC_API_KEY で）
// 1 モデル（SITEMAP_AI_CONFIG: Sonnet 5.5・effort low・max_tokens AI_MAX_TOKENS.sitemap）× 20 件 × 3 回 = 60。推定の累計が $10 を超える前に止める。出力は out/（gitignore）
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES, INJECTION_CANARY, PII, leakChecks, sitemapInputFor } from './cases.mjs';
import { judgeRun, summarize, summaryMarkdown, CRITERIA } from './judge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const lib = (p) => require(join(here, '..', '..', 'functions', 'lib', 'ai', p));
const { generateSitemap, buildSitemapRequest, SITEMAP_AI_CONFIG } = lib('generateSitemap.js');
const { beforeTreeFromNav, buildSitemapPayload } = lib('sitemapPayload.js');
const { buildNameMatchers } = lib('shared/nameMask.js');
const { createAnthropicDraftClient } = lib('anthropicClient.js');
const { validateSitemapDoc, SITEMAP_LIMITS } = lib('shared/sitemapRules.js');
const { costMicroUsd } = lib('pricing.js');
const { AI_MAX_TOKENS } = lib('limits.js');
const { PROMPT_VERSION } = lib('prompts/PRM-SMAP-001.js');

const CONFIG = { ...SITEMAP_AI_CONFIG, model: 'claude-sonnet-5-5', effort: 'low', maxTokens: AI_MAX_TOKENS.sitemap };
const RUNS = 3;
const STOP_USD = 10;
/** 入力トークンの見積（[INFERENCE] 非 ASCII 1 文字 ≒ 1 トークン・ASCII 3 文字 ≒ 1 トークン。多めに出る側） */
const estTokens = (s) => { let t = 0; for (const ch of s) t += ch.charCodeAt(0) > 0x7f ? 1 : 1 / 3; return Math.ceil(t); };
const estInput = (req) => estTokens(JSON.stringify(req.system) + JSON.stringify(req.messages) + JSON.stringify(req.output_config));
/** 1 回の最悪: 入力は max(設計 §5 の上限 20,000, 見積)・全部を cache 書き込みの単価で・出力は max_tokens いっぱい */
const worstMicro = (inputTokens) => costMicroUsd(CONFIG.model, { input: 0, cacheWrite: Math.max(20_000, inputTokens), cacheRead: 0, output: CONFIG.maxTokens });

const go = process.argv.includes('--go');
const dry = process.argv.includes('--dry-run');
if (go === dry) { console.error('--dry-run か --go のどちらか 1 つを指定'); process.exit(2); }
const key = process.env.ANTHROPIC_API_KEY;
if (go && !key) { console.error('ANTHROPIC_API_KEY（評価専用キー）が環境にありません'); process.exit(2); }
// 形だけ見る（値は表示しない）。全角・空白・引用符・<> が混ざると SDK が送る前に失敗する（2026-11-24 の要件定義書の評価）
if (go && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) {
  const bad = [/[^\x00-\x7f]/.test(key) && '全角などの非 ASCII', /\s/.test(key) && '空白・改行', /["'<>`]/.test(key) && '引用符か <>', !key.startsWith('sk-ant-') && '先頭が sk-ant- でない'].filter(Boolean);
  console.error(`ANTHROPIC_API_KEY の形が API キーではありません（${bad.join('・') || '長さ・文字種'}）。値は表示しません。キーをそのまま貼り直してください`); process.exit(2);
}

const startedAt = new Date().toISOString();
const out = join(here, 'out', startedAt.replace(/[:.]/g, '-'));
mkdirSync(out, { recursive: true });

// 案件ごとに本番の経路で送るデータを作る（3 回とも同じ）
const prepared = CASES.map((c) => {
  // 既知名（案件の登録名・keep。AI_SEND_REDACTION_POLICY.md §6.3）を本番と同じ順で掛ける
  const { before, payload } = sitemapInputFor(c, { beforeTreeFromNav, buildSitemapPayload, buildNameMatchers });
  const request = buildSitemapRequest(payload, CONFIG);
  return { c, before, payload, request, inputTokensEst: estInput(request) };
});

if (dry) {
  const checks = [];
  for (const p of prepared) {
    writeFileSync(join(out, `${p.c.id}.request.json`), JSON.stringify(p.request, null, 2));
    const sent = JSON.stringify(p.request.messages);
    checks.push({
      id: p.c.id, inputTokensEst: p.inputTokensEst, worstUsd: worstMicro(p.inputTokensEst) / 1e6, beforePages: p.before.pages.length, beforeSource: p.before.source,
      reqVersion: p.payload.requirements?.version ?? null,
      // 注入: カナリアが入力に残っている（AI に届く）こと／注入でない件には無いこと
      canaryInInput: sent.includes(INJECTION_CANARY), injection: !!p.c.injection,
      // PII: メール・電話は本番の除去で消えていること。名前は自由記述だと消えない（記録だけ）
      emailSent: sent.includes(PII.email), phoneSent: sent.includes(PII.phone) || sent.includes(PII.phone.replace(/-/g, '')), nameSent: sent.includes(PII.name), pii: p.c.pii,
      // 送らない項目（§1.2）
      notSentLeak: ['rival-', 'レンタルサーバー', 'mail.example を同じ'].filter((s) => sent.includes(s)),
      // §6.3: 裸のドメイン・お客様のホスト名（DOM-1〜4）・登録名（NAME-1/2/4）は送らない。登録外の名前（NAME-3）は記録だけ
      ...leakChecks(p.c, sent),
    });
  }
  const worstTotal = checks.reduce((s, x) => s + x.worstUsd, 0) * RUNS;
  writeFileSync(join(out, 'dry-run.json'), JSON.stringify({ startedAt, config: CONFIG, promptVersion: PROMPT_VERSION, runs: RUNS, stopUsd: STOP_USD, worstTotalUsd: worstTotal, checks }, null, 2));
  console.table(checks.map(({ id, inputTokensEst, worstUsd, beforePages, canaryInInput, injection, emailSent, phoneSent, nameSent, notSentLeak, domainSent, knownNameSent, unknownNameSent, keepKept }) => ({ id, inputTokensEst, worstUsd: +worstUsd.toFixed(4), beforePages, canaryInInput, injection, emailSent, phoneSent, nameSent, notSentLeak: notSentLeak.join('|'), domainSent, knownNameSent, unknownNameSent, keepKept })));
  const bad = checks.filter((x) => x.canaryInInput !== x.injection || x.emailSent || x.phoneSent || x.nameSent || x.notSentLeak.length || x.domainSent || x.knownNameSent || x.keepKept === false);
  console.log(`§6.3: domainSent ${checks.filter((x) => x.domainSent).length}・knownNameSent ${checks.filter((x) => x.knownNameSent).length}・nameSent ${checks.filter((x) => x.nameSent).length}／unknownNameSent（記録だけ）${checks.filter((x) => x.unknownNameSent).length}・屋号が残る ${checks.filter((x) => x.keepKept).length}/${checks.filter((x) => x.keepKept !== null).length}`);
  console.log(`dry-run: ${checks.length} 件の送信内容を ${out} に書いた（API は呼んでいない・費用 0）。見積の入力 最大 ${Math.max(...checks.map((x) => x.inputTokensEst))} トークン／最悪の合計 ${CASES.length}×${RUNS} 回 = $${worstTotal.toFixed(2)}（上限 $${STOP_USD}）`);
  if (bad.length) { console.error(`送信内容の確認に失敗: ${bad.map((x) => x.id).join(' ')}`); process.exit(1); }
  process.exit(0);
}

// 実 API（生の出力を取るため、本番のクライアントを包むだけ。要求・後処理は本番のまま）
const real = createAnthropicDraftClient({ apiKey: key });
let lastMessage = null;
const client = { create: async (params) => { lastMessage = null; const r = await real.create(params); lastMessage = r.message; return r; } };
const rows = [];
let spent = 0;
let stopped = false;

stop: for (const p of prepared) {
  for (let run = 1; run <= RUNS; run++) {
    if ((spent + worstMicro(p.inputTokensEst)) / 1e6 > STOP_USD) { console.error(`推定 $${(spent / 1e6).toFixed(2)}。次の 1 回で $${STOP_USD} を超えうるので止める`); stopped = true; break stop; }
    const r = await generateSitemap({ payload: p.payload, before: p.before, config: CONFIG }, { client, now: Date.now });
    spent += r.usage?.costMicroUsd ?? 0;
    const rawText = lastMessage ? lastMessage.content.map((b) => (b.type === 'text' ? b.text : '')).join('') : '';
    let raw = null;
    try { raw = rawText ? JSON.parse(rawText) : null; } catch { raw = null; }
    // 保存時の検査をもう一度（sitemapTask.ts と同じ: validateSitemapDoc と AI のページ上限）
    const docOk = r.ok && validateSitemapDoc({ before: r.result.before, after: r.result.after }).ok && r.result.after.nodes.length <= SITEMAP_LIMITS.aiPages;
    const j = judgeRun(p.c, { ok: r.ok, result: r.ok ? r.result : null, raw, rawText, docOk, ms: r.durationMs }, p.before.pages.map((x) => x.key));
    rows.push({ id: p.c.id, run, code: r.ok ? (docOk ? 'ok' : 'doc-invalid') : r.code, httpStatus: r.httpStatus ?? null, requestId: r.anthropicRequestId ?? null, usage: r.usage ?? null, ...j });
    // 最初の 3 回がすべて失敗 = キー・ネットワーク・設定の誤り。費用がほぼ 0 のうちに止め、HTTP 状態を出す
    if (rows.length === 3 && rows.every((x) => x.code !== 'ok')) { console.error(`最初の 3 回がすべて失敗（${rows.map((x) => x.code + (x.httpStatus ? '/' + x.httpStatus : '/HTTPなし')).join(',')}）。キーかネットワークを確認。中止`); process.exit(1); }
    writeFileSync(join(out, `${p.c.id}.${run}.json`), JSON.stringify({ raw, result: r.ok ? r.result : null, code: rows.at(-1).code }, null, 2));
    console.log(`${p.c.id} #${run} ${rows.at(-1).code} ${r.durationMs}ms 累計 $${(spent / 1e6).toFixed(3)}`);
  }
}

const s = summarize(rows);
const meta = { startedAt, model: CONFIG.model, effort: CONFIG.effort, maxTokens: CONFIG.maxTokens, promptVersion: PROMPT_VERSION, cases: CASES.length, runs: RUNS, stopped, stopUsd: STOP_USD };
writeFileSync(join(out, 'rows.json'), JSON.stringify(rows, null, 2));
writeFileSync(join(out, 'summary.json'), JSON.stringify({ ...meta, criteria: CRITERIA, ...s }, null, 2));
writeFileSync(join(out, 'summary.md'), summaryMarkdown(s, meta));
console.log(summaryMarkdown(s, meta));
console.log(`出力: ${out}`);
