/**
 * 0.62.0 PoC 段階 A（文字だけ・Stitch を呼ばない）— PLAN_0.62.0_STRATEGY_BRANCHING §3。
 *
 * 流れ（題材ごと・3 回）: D1（コード）→ A1（Claude 1 回・戦略 6 件）→ 選択（コード・固定あり／固定なしの 2 通り）
 *   → A2（Claude 1 回・2 通りの和集合 ≤ 4 件のコンセプト ＋ ブループリント）→ ワイヤー（コード・1 回目だけ）
 *
 * 課金がある。ガード: PRESENT_ART_EVAL_PAID=1 と PRESENT_ART_EVAL_USER_OK=<YYYY-MM-DD> の両方が無ければ拒否（exit 2。common.mjs paidGuard）。
 * 鍵: env ANTHROPIC_API_KEY を本番の createPresentAnthropicClient へ渡すだけ（読まない・出さない）。入口は run-stepA.ps1。
 * 送るのは合成の題材だけ（present-art-eval/briefs.mjs）。本番の DB・費用の台帳・/present は通らない。
 * 上限（ハーネス自身）: 30 呼び出し・¥350。次の 1 回を最悪値（実際に送る字数 × 1 トークン/字 ＋ 500 ＋ max_tokens）で足して超えるなら呼ばずに止める。
 * 同じ 4xx（429 以外）が 2 回続いたら止める（stage1.mjs と同じ）。
 * 円: 成功 = 実トークン（microUsdToJpy）／送った後の失敗 = 最悪値／送る前の失敗 = 0。
 *
 * 使い方（リポジトリの直下・`cd functions && npm run build` の後）:
 *   node prototypes/present-strategy-poc/stepA.mjs --dry-run   … mock の client（ネットワークなし・費用 0）。出力は out/dry-run/
 *   （課金の実行は run-stepA.ps1 から）                       … 出力は out/
 * 終了コード: dry run = 0（通しが最後まで動いた）／課金 = 0（A-M1・A-M5 と、どちらかの通りの A-M2〜M4 が PASS）／1 = 不合格・未完了／2 = 拒否
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIEFS } from '../present-art-eval/briefs.mjs';
import { lib, paidGuard, parseArgs, costParams, percentile, median, esc, htmlEsc } from '../present-art-eval/common.mjs';
import * as S from './strategyCore.mjs';
import { randomBytes as __rb } from 'node:crypto';
import { createDryClient } from './dryClient.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs();
const dryRun = args.has('--dry-run');
const userOk = dryRun ? null : paidGuard('A');
if (!dryRun && !process.env.ANTHROPIC_API_KEY) {
  console.error('REFUSED: ANTHROPIC_API_KEY is not set (use run-stepA.ps1).');
  process.exit(2);
}

export const STEP_A_CAP = Object.freeze({ calls: 30, jpy: 350 });
const RUNS = 3;
const MAX_TOKENS = { a1: 4_000, a2: 6_000 };
const TIMEOUT_MS = { a1: 90_000, a2: 120_000 };

const CL = lib('present/claude.js');
const COST = lib('present/cost.js');
const PRICING = lib('ai/pricing.js');
const NUM = lib('ai/shared/numbersIn.js');
const K = lib('present/designKnowledge.js');
const KG = lib('present/knowledgeGenerated.js');
const C = lib('ai/shared/presentContract.js');
const fns = { notableNumbersIn: CL.notableNumbersIn, numbersIn: NUM.numbersIn, toHalfDigits: NUM.toHalfDigits };

const params = costParams();
const outDir = path.resolve(args.val('--out') ?? path.join(here, 'out', dryRun ? 'dry-run' : ''));
fs.mkdirSync(path.join(outDir, 'wire'), { recursive: true });
// 前の版の名前（<題材>-<fixed|free>.html）が残っていると答えが見える → 生成物の .html だけ消す（wire/ は gitignore の生成物）
for (const f of fs.readdirSync(path.join(outDir, 'wire'))) if (f.endsWith('.html')) fs.rmSync(path.join(outDir, 'wire', f));

const inner = dryRun ? createDryClient() : CL.createPresentAnthropicClient({ apiKey: process.env.ANTHROPIC_API_KEY });
const model = CL.PRESENT_CLAUDE_CONFIG.model;

/** API の失敗理由（status・type・message の先頭 300 字。sk- で始まる語は伏せる） */
const errInfo = (e) => ({
  status: typeof e?.status === 'number' ? e.status : null,
  type: e?.error?.error?.type ?? e?.error?.type ?? e?.name ?? null,
  message: String(e?.error?.error?.message ?? e?.message ?? '').replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 300),
});

/** 知識の一部（構図の layouts ＋ 業種の industries だけ・≤ 6,000 字。節の途中で切らない） */
function knowledgeOf(brief) {
  const persona = C.choosePresentPersona(brief).persona;
  const files = KG.DESIGN_KNOWLEDGE.filter((f) => f.id === 'layouts' || f.id === 'industries');
  const sel = K.selectDesignKnowledge(brief, persona, files);
  const blocks = sel.text.split(/\n\n(?=\[[a-z0-9-]+#)/);
  while (blocks.length && blocks.join('\n\n').length > S.POC_LIMITS.knowledgeChars) blocks.pop();
  return { text: blocks.join('\n\n'), persona, industries: sel.industries };
}

/**
 * 1 回の呼び出し（本番の buildPresentRequest の作法: json_schema・adaptive thinking・effort low・cache_control・ツールなし・再試行なし）。
 * max_tokens と締め切りだけ PoC の値に替える
 */
async function callClaude(kind, system, message, schema, validate) {
  const req = CL.buildPresentRequest('art', message, schema, system);
  req.max_tokens = MAX_TOKENS[kind];
  const started = Date.now();
  const ac = new AbortController();
  let timer;
  let msg;
  try {
    msg = (
      await Promise.race([
        inner.create(req, { signal: ac.signal }),
        new Promise((_, rej) => {
          timer = setTimeout(() => {
            ac.abort();
            rej(Object.assign(new Error('timeout'), { name: 'Timeout' }));
          }, TIMEOUT_MS[kind]);
        }),
      ])
    ).message;
  } catch (e) {
    const info = errInfo(e);
    return { ok: false, code: info.type === 'Timeout' ? 'ai-timeout' : `${kind}-failed`, sent: true, httpStatus: info.status, apiError: info, durationMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
  const u = msg?.usage ?? {};
  const tokens = { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
  const usage = { inputTokens: tokens.input + tokens.cacheWrite + tokens.cacheRead, outputTokens: tokens.output };
  const costMicroUsd = PRICING.costMicroUsd(model, tokens);
  const base = { durationMs: Date.now() - started, usage, costMicroUsd, stop: msg?.stop_reason ?? null };
  if (msg?.stop_reason !== 'end_turn') return { ok: false, code: `${kind}-stop-${msg?.stop_reason ?? 'none'}`, sent: true, httpStatus: null, apiError: null, ...base };
  const text = (msg.content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: `${kind}-json`, sent: true, httpStatus: null, apiError: null, ...base };
  }
  const value = validate(raw);
  if (value === null) return { ok: false, code: `${kind}-invalid`, sent: true, httpStatus: null, apiError: null, raw, ...base };
  return { ok: true, value, ...base };
}

const worstJpyOf = (system, message, kind) => COST.claudeWorstJpy({ inputTokens: system.length + message.length + 500, outputTokens: MAX_TOKENS[kind], model }, params);
/** 円: 成功・送った後の失敗で usage があれば実トークン、無ければ最悪値 */
const jpyOf = (r, worst) => (r.usage && (r.usage.inputTokens || r.usage.outputTokens) ? COST.microUsdToJpy(r.costMicroUsd, params) : r.sent ? worst : 0);

// ---------------------------------------------------------------------------
// 5 題材 × 3 回
// ---------------------------------------------------------------------------
const state = { calls: 0, jpy: 0 };
const early = S.createEarlyStop(2);
let capped = null;
const rows = [];
const MODES = ['fixed', 'free'];

function record(r) {
  if (!r.ok && early.record(r.httpStatus, r.apiError?.type)) return `same client error ${early.key} 2 times in a row (${r.apiError?.message ?? ''})`;
  return null;
}

outer: for (const b of BRIEFS) {
  const d1 = S.d1Of(b.brief, b.site.headings);
  const know = knowledgeOf(b.brief);
  const knownText = [JSON.stringify(b.brief), ...d1.inventory.map((x) => x.label), ...(b.site.headings ?? [])].join('\n');
  for (let run = 1; run <= RUNS; run++) {
    const row = { subject: b.id, run, persona: know.persona, industries: know.industries, d1: { inventory: d1.inventory, currentOrder: d1.currentOrder, ctas: d1.ctas }, a1: null, a2: null, selection: null, modes: {}, ok: false, jpy: 0, ms: 0 };
    rows.push(row);
    // A1
    const sys1 = `${S.A1_SYSTEM}\n<design_knowledge>\n${know.text}\n</design_knowledge>`;
    const msg1 = S.buildA1Message(b.brief, d1);
    const w1 = worstJpyOf(sys1, msg1, 'a1');
    if (!S.capAllows(state, w1, STEP_A_CAP)) {
      capped = `stopped before ${b.id}#${run} A1: calls ${state.calls}/${STEP_A_CAP.calls}, ¥${state.jpy} + worst ¥${w1} > ¥${STEP_A_CAP.jpy}`;
      row.a1 = { ok: false, code: 'cap', sent: false };
      break outer;
    }
    state.calls++;
    const r1 = await callClaude('a1', sys1, msg1, S.a1Schema(d1), (raw) => S.validateStrategies(raw, d1));
    const j1 = jpyOf(r1, w1);
    state.jpy += j1;
    row.jpy += j1;
    row.ms += r1.durationMs;
    row.a1 = { ok: r1.ok, code: r1.ok ? null : r1.code, httpStatus: r1.httpStatus ?? null, apiError: r1.apiError ?? null, durationMs: r1.durationMs, usage: r1.usage ?? null, charsSent: sys1.length + msg1.length, worstJpy: w1, jpy: j1, jpyBasis: r1.usage ? 'actual' : r1.sent ? 'worst' : 'none' };
    if (r1.ok) Object.assign(row.a1, { strategies: r1.value.strategies, dropped: r1.value.dropped, keepOrderOverridden: r1.value.keepOrderOverridden });
    console.log(`${b.id}#${run} A1 ${r1.ok ? 'ok' : r1.code} ${r1.durationMs}ms ¥${j1}${r1.apiError ? ` api=${r1.apiError.status} ${r1.apiError.type}: ${r1.apiError.message}` : ''}`);
    const stop1 = record(r1);
    if (stop1) {
      capped = `early stop after ${b.id}#${run} A1: ${stop1}`;
      break outer;
    }
    if (!r1.ok) continue;

    // 選択（コード）
    const strategies = r1.value.strategies;
    const sel = S.selectModes(strategies, d1);
    row.selection = sel;

    // A2（和集合を 1 回で）
    const chosen = sel.union.map((k) => strategies.find((s) => s.key === k));
    const sys2 = `${S.A2_SYSTEM}\n<design_knowledge>\n${know.text}\n</design_knowledge>`;
    const msg2 = S.buildA2Message(b.brief, d1, chosen);
    const w2 = worstJpyOf(sys2, msg2, 'a2');
    if (!S.capAllows(state, w2, STEP_A_CAP)) {
      capped = `stopped before ${b.id}#${run} A2: calls ${state.calls}/${STEP_A_CAP.calls}, ¥${state.jpy} + worst ¥${w2} > ¥${STEP_A_CAP.jpy}`;
      row.a2 = { ok: false, code: 'cap', sent: false };
      break outer;
    }
    state.calls++;
    const r2 = await callClaude('a2', sys2, msg2, S.a2Schema(d1, sel.union), (raw) => S.validateBlueprints(raw, d1, sel.union));
    const j2 = jpyOf(r2, w2);
    state.jpy += j2;
    row.jpy += j2;
    row.ms += r2.durationMs;
    row.a2 = { ok: r2.ok, code: r2.ok ? null : r2.code, httpStatus: r2.httpStatus ?? null, apiError: r2.apiError ?? null, durationMs: r2.durationMs, usage: r2.usage ?? null, charsSent: sys2.length + msg2.length, worstJpy: w2, jpy: j2, jpyBasis: r2.usage ? 'actual' : r2.sent ? 'worst' : 'none', keys: sel.union };
    if (r2.ok) Object.assign(row.a2, { plans: r2.value.plans, droppedRefs: r2.value.droppedRefs });
    console.log(`${b.id}#${run} A2 ${r2.ok ? 'ok' : r2.code} ${r2.durationMs}ms ¥${j2} keys=${sel.union.length}${r2.apiError ? ` api=${r2.apiError.status} ${r2.apiError.type}: ${r2.apiError.message}` : ''}`);
    const stop2 = record(r2);
    if (stop2) {
      capped = `early stop after ${b.id}#${run} A2: ${stop2}`;
      break outer;
    }
    if (!r2.ok) continue;
    row.ok = true;

    // 2 通りの検査
    for (const mode of MODES) {
      const keys = sel[mode].keys;
      const set = keys.map((k) => ({ s: strategies.find((x) => x.key === k), plan: r2.value.plans[k] }));
      // 差は最終のブループリントの順で数える（ワイヤーに出る順）
      const shown = set.map(({ s, plan }) => ({ ...s, order: S.blueprintOrder(plan) }));
      const diversity = S.setDiversity(shown);
      const mustKeep = set.map(({ s, plan }) => ({ key: s.key, ...S.mustKeepCoverage(plan, d1) }));
      const fabricated = set.flatMap(({ s, plan }) => S.fabricatedFacts(S.freeTextsOf(s, plan), knownText, fns).map((f) => ({ key: s.key, ...f })));
      const orderHeld = set.map(({ s, plan }) => S.blueprintOrder(plan).slice(0, 3).join(',') === s.order.slice(0, 3).join(','));
      row.modes[mode] = { keys, same: !!sel[mode].same, short: sel[mode].short, diversity, mustKeep, fabricated, orderHeld };
    }
    console.log(`  fixed: min diff ${row.modes.fixed.diversity.min}${row.modes.fixed.same ? ' (same as free)' : ''} · free: min diff ${row.modes.free.diversity.min} · ¥${row.jpy}`);
  }
}

// 全 6 件の自由文の捏造（参考）
const allFab = rows.filter((r) => r.a1?.strategies).flatMap((r) => r.a1.strategies.flatMap((s) => S.fabricatedFacts(S.freeTextsOf(s, null), [JSON.stringify(BRIEFS.find((b) => b.id === r.subject).brief), ...r.d1.inventory.map((x) => x.label)].join('\n'), fns)));

// ---------------------------------------------------------------------------
// 合否（§3.3。事前に固定。結果に合わせて緩めない）
// ---------------------------------------------------------------------------
const planned = BRIEFS.length * RUNS;
const okRows = rows.filter((r) => r.ok);
const complete = rows.length === planned && !capped;
const runJpy = rows.map((r) => r.jpy);
const crit = [];
const add = (id, title, status, detail, mode = null) => crit.push({ id, mode, title, status, detail });
add('A-M1', `${planned} 回すべて schema に合って成功（A1 ＋ A2）`, complete && okRows.length === planned ? 'PASS' : 'FAIL', `${okRows.length}/${planned}${capped ? `・停止: ${capped}` : ''}`);
const modePass = {};
for (const mode of MODES) {
  const m2 = okRows.filter((r) => r.modes[mode].diversity.distinct).length;
  const m3ok = okRows.reduce((a, r) => a + r.modes[mode].mustKeep.filter((x) => x.ok).length, 0);
  const m3n = planned * 3;
  const m4 = okRows.reduce((a, r) => a + r.modes[mode].fabricated.length, 0);
  const p2 = m2 >= 12;
  const p3 = complete && okRows.length === planned && m3ok === m3n;
  const p4 = okRows.length > 0 && m4 === 0;
  add('A-M2', `[${mode}] 3 件のどの組も 4 軸のうち 3 つ以上違う ≥ 12/${planned}`, p2 ? 'PASS' : 'FAIL', `${m2}/${planned}`, mode);
  add('A-M3', `[${mode}] どのブループリントも mustKeep を全部含む ${m3n}/${m3n}`, p3 ? 'PASS' : 'FAIL', `${m3ok}/${m3n}`, mode);
  add('A-M4', `[${mode}] 入力に無い目立つ数字・時刻・日付 0 件`, p4 ? 'PASS' : 'FAIL', `${m4} 件（成功 ${okRows.length} 回の選んだ案）`, mode);
  modePass[mode] = p2 && p3 && p4;
}
const yenMed = median(runJpy);
add('A-M5', '1 回分（A1 ＋ A2）の実費の中央値 ≤ ¥22', yenMed !== null && yenMed <= 22 ? 'PASS' : 'FAIL', `中央値 ¥${yenMed}・合計 ¥${state.jpy}（${state.calls} 呼び出し）`);
for (const [id, t] of [
  ['A-H1', '各題材の 1 回目のワイヤー 3 枚で 4 軸のうち 3 つ以上が違って見える 5/5 題材'],
  ['A-H2', '「同じページを作り直した案」に見える 15/15 枚'],
  ['A-H3', '「この方向をお客様に見せてよい」が 3 枚中 2 枚以上 4/5 題材以上'],
])
  add(id, t, 'NEEDS_REVIEW', 'out/human-check.html（2 名で割れたら不合格側）');
const m1 = crit.find((c) => c.id === 'A-M1').status === 'PASS';
const m5 = crit.find((c) => c.id === 'A-M5').status === 'PASS';
const mechanicalPass = m1 && m5 && MODES.some((m) => modePass[m]);

// 参考（合否外）
const p = (xs, q) => percentile(xs.filter((x) => Number.isFinite(x)), q);
const a1ms = rows.map((r) => r.a1?.durationMs).filter(Number.isFinite);
const a2ms = rows.map((r) => r.a2?.durationMs).filter(Number.isFinite);
const info = {
  latency: { a1p50: p(a1ms, 50), a1p95: p(a1ms, 95), a2p50: p(a2ms, 50), a2p95: p(a2ms, 95), runP95: p(okRows.map((r) => r.ms), 95) },
  keepOrderOverridden: rows.filter((r) => r.a1?.keepOrderOverridden).length,
  unfitTotal: rows.reduce((a, r) => a + (r.selection?.free.unfit.length ?? 0), 0),
  strategiesDropped: rows.reduce((a, r) => a + (r.a1?.dropped ?? 0), 0),
  fixedSameAsFree: okRows.filter((r) => r.modes.fixed.same).length,
  orderHeld: okRows.reduce((a, r) => a + r.modes.free.orderHeld.filter(Boolean).length, 0),
  allStrategiesFabricated: allFab.length,
  tokens: {
    a1In: median(rows.map((r) => r.a1?.usage?.inputTokens).filter(Number.isFinite)),
    a1Out: median(rows.map((r) => r.a1?.usage?.outputTokens).filter(Number.isFinite)),
    a2In: median(rows.map((r) => r.a2?.usage?.inputTokens).filter(Number.isFinite)),
    a2Out: median(rows.map((r) => r.a2?.usage?.outputTokens).filter(Number.isFinite)),
  },
};

// ---------------------------------------------------------------------------
// ワイヤー（各題材の 1 回目・2 通り）と人の判定ページ
// ---------------------------------------------------------------------------
const wireKey = {};
const humanSubjects = [];
for (const b of BRIEFS) {
  const r = rows.find((x) => x.subject === b.id && x.run === 1 && x.ok);
  if (!r) continue;
  const d1 = r.d1;
  const sets = [];
  // セットの左右（どちらが固定ありか）も伏せる
  const modeOrder = __rb(1)[0] & 1 ? [...MODES].reverse() : [...MODES]; // 題材ごとに独立の乱数（固定の seed だと S1・S2・S3・S5 で fixed が常に X。seed に salt を足しても題材間で同じ並びになった。12-07）
  // ファイル名も中立の id（<題材>-x / -y）。通りの名前を入れると iframe の src で答えが見える
  for (const { mode, setName, file } of S.blindWireSets(b.id, modeOrder)) {
    const keys = S.shuffleKeyed(r.modes[mode].keys, `${b.id}-${mode}`);
    const labels = ['A', 'B', 'C'];
    const cols = keys.map((k, i) => ({ label: labels[i], s: r.a1.strategies.find((s) => s.key === k), plan: r.a2.plans[k] }));
    fs.writeFileSync(path.join(outDir, 'wire', file), S.wireframeHtml(`${b.id} ${setName}（${b.label}）`, cols, d1), 'utf8');
    wireKey[`${b.id}/${setName}`] = { mode, file, columns: Object.fromEntries(cols.map((c) => [c.label, { key: c.s.key, name: c.s.name }])) };
    sets.push({ setName, file });
  }
  humanSubjects.push({ id: b.id, label: b.label, goal: b.brief.goal, mustKeep: b.brief.mustKeep, sets });
}
fs.writeFileSync(path.join(outDir, 'human-check.html'), humanCheckHtml(humanSubjects), 'utf8');

// ---------------------------------------------------------------------------
// 出力
// ---------------------------------------------------------------------------
const meta = {
  step: 'A',
  dryRun,
  userOk,
  generatedAt: new Date().toISOString(),
  model,
  maxTokens: MAX_TOKENS,
  cap: STEP_A_CAP,
  capped,
  totals: { calls: state.calls, jpy: state.jpy, okRuns: okRows.length, planned, yenMedian: yenMed },
  criteria: crit,
  modePass,
  mechanicalPass,
  info,
  wireKey,
};
fs.writeFileSync(path.join(outDir, 'stepA.json'), JSON.stringify({ ...meta, runs: rows }, null, 2), 'utf8');

const md = [];
md.push(`# 0.62.0 PoC 段階 A（戦略の分岐・文字だけ）${dryRun ? '— DRY RUN（mock の client・費用 0・結果は評価に使わない）' : ''}`, '');
md.push(`- 生成: ${meta.generatedAt}・\`node prototypes/present-strategy-poc/stepA.mjs${dryRun ? ' --dry-run' : ''}\`${userOk ? `・ユーザーの OK: ${userOk}` : ''}`);
md.push(`- model ${model}・本番の createPresentAnthropicClient ＋ buildPresentRequest（json_schema・max_tokens A1 ${MAX_TOKENS.a1} / A2 ${MAX_TOKENS.a2}）・題材 ${BRIEFS.length} 本 × ${RUNS} 回（すべて合成）`);
md.push(`- 上限: ${STEP_A_CAP.calls} 呼び出し・¥${STEP_A_CAP.jpy}（次の 1 回を最悪値で足して判定）。実行 ${state.calls} 呼び出し・¥${state.jpy}${capped ? `・**停止**: ${capped}` : ''}`);
{
  const errs = [...new Set(rows.flatMap((r) => [r.a1?.apiError, r.a2?.apiError]).filter(Boolean).map((e) => `${e.status} ${e.type}: ${e.message}`))];
  if (errs.length) md.push(`- API の失敗理由（重複を除く）: ${errs.map((x) => `\`${x.replace(/`/g, "'")}\``).join(' ／ ')}`);
}
md.push('- 2 通り（[DECISION 12-06 ユーザー 案1]）: **fixed** = 1 件目（今の情報の順）を必ず含む／**free** = 3 件とも自由。選択はコードなので Claude の回数は同じ（A2 は和集合 ≤ 4 件を 1 回で書く）');
md.push(`- 機械で判定できる基準: **${mechanicalPass ? 'PASS' : 'FAIL'}**（fixed ${modePass.fixed ? 'PASS' : 'FAIL'}・free ${modePass.free ? 'PASS' : 'FAIL'}）。人の基準 A-H1〜H3 は NEEDS_REVIEW。**不合格なら段階 B に進まない**`, '');
md.push('## 合否（§3.3。事前に固定。結果に合わせて緩めない）', '', '| # | 基準 | 結果 | 詳細 |', '|---|---|---|---|');
for (const c of crit) md.push(`| ${c.id} | ${esc(c.title)} | ${c.status} | ${esc(c.detail)} |`);
md.push('', '## 参考（合否外）', '');
md.push(`- 時間: A1 p50 ${info.latency.a1p50} ms・p95 ${info.latency.a1p95} ms／A2 p50 ${info.latency.a2p50} ms・p95 ${info.latency.a2p95} ms／1 回分 p95 ${info.latency.runP95} ms（ライブ /present の延び）`);
md.push(`- トークン（中央値）: A1 入力 ${info.tokens.a1In}・出力 ${info.tokens.a1Out}／A2 入力 ${info.tokens.a2In}・出力 ${info.tokens.a2Out}`);
md.push(`- 1 件目が今の順を保てず置き換えた回: ${info.keepOrderOverridden}・適合しない候補（合計）: ${info.unfitTotal}・形が合わず捨てた候補: ${info.strategiesDropped}`);
md.push(`- fixed と free が同じ組になった回: ${info.fixedSameAsFree}/${okRows.length}・A2 が戦略の先頭 3 つの順を守った案（free）: ${info.orderHeld}/${okRows.length * 3}`);
md.push(`- 選ばれなかった案も含む全候補の自由文の捏造: ${info.allStrategiesFabricated} 件`, '');
md.push(`## 回ごと（[n=${rows.length}]）`, '', '| 題材#回 | A1 | A2 | 円 | ms | fixed 最小差 / mustKeep / 捏造 | free 最小差 / mustKeep / 捏造 | 備考 |', '|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  const m = (k) => {
    const x = r.modes[k];
    return x ? `${x.diversity.min}（${x.diversity.pairs.join(',')}） / ${x.mustKeep.filter((y) => y.ok).length}/3 / ${x.fabricated.length}` : '-';
  };
  const note = [r.a1?.keepOrderOverridden ? '1 件目を補正' : '', r.modes.fixed?.same ? 'fixed=free' : '', r.selection?.free.short ? '適合 < 3' : ''].filter(Boolean).join('・') || '-';
  md.push(`| ${r.subject}#${r.run} | ${r.a1 ? (r.a1.ok ? 'ok' : r.a1.code) : '-'} | ${r.a2 ? (r.a2.ok ? 'ok' : r.a2.code) : '-'} | ${r.jpy} | ${r.ms} | ${m('fixed')} | ${m('free')} | ${note} |`);
}
md.push('', '## 選ばれた戦略（人の判定の**後**に読む。名前・主役・順・CTA・構図）', '');
for (const r of okRows) {
  md.push(`### ${r.subject}#${r.run}`, '', '| key | 通り | 名前 | 主役 | 先頭 3 つ | CTA | FV |', '|---|---|---|---|---|---|---|');
  const lab = (id) => r.d1.inventory.find((x) => x.id === id)?.label ?? id;
  for (const k of r.selection.union) {
    const s = r.a1.strategies.find((x) => x.key === k);
    const modes = MODES.filter((m) => r.modes[m].keys.includes(k)).join('・');
    md.push(`| ${k} | ${modes} | ${esc(s.name)} | ${s.protagonist} | ${esc(S.blueprintOrder(r.a2.plans[k]).slice(0, 3).map(lab).join(' → '))} | ${s.primaryCta} | ${s.fvComposition} |`);
  }
  const fab = MODES.flatMap((m) => r.modes[m].fabricated);
  if (fab.length) md.push('', `捏造の検出: ${fab.map((f) => `${f.key} ${f.kind} \`${f.value}\``).join('・')}`);
  md.push('');
}
md.push('## メモ', '', '- 円: 成功 = 実トークン（microUsdToJpy・切り上げ）／送った後の失敗 = 実トークン（あれば）か最悪値／送る前 = 0。本番の台帳（presentUsage）は通らない', '- 生の出力は `stepA.json`（gitignore）。ワイヤーと人の判定ページは `wire/`・`human-check.html`（gitignore）。左右とセットの対応は `stepA.json` の wireKey（判定の後に開く）', '');
fs.writeFileSync(path.join(outDir, 'stepA-report.md'), md.join('\n'), 'utf8');

for (const c of crit) console.log(`${c.status.padEnd(12)} ${c.id}${c.mode ? `[${c.mode}]` : ''} ${c.detail}`);
console.log(`stepA ${dryRun ? '(dry run) ' : ''}mechanical: ${mechanicalPass ? 'PASS' : 'FAIL'} · calls ${state.calls} · ¥${state.jpy} · ok runs ${okRows.length}/${planned}`);
console.log(`report: ${path.join(outDir, 'stepA-report.md')}`);
console.log(`human check: ${path.join(outDir, 'human-check.html')}`);
process.exit(dryRun ? (rows.length === planned ? 0 : 1) : mechanicalPass ? 0 : 1);

// ---------------------------------------------------------------------------
function humanCheckHtml(subjects) {
  const blocks = subjects
    .map(
      (s) => `
<section class="subj" data-id="${htmlEsc(s.id)}">
  <h2>${htmlEsc(s.id)} ${htmlEsc(s.label)}</h2>
  <p class="meta">目的: ${htmlEsc(s.goal)}／残す項目（mustKeep）: ${s.mustKeep.map(htmlEsc).join('・')}</p>
  ${s.sets
    .map(
      (x) => `
  <div class="set" data-set="${htmlEsc(x.setName)}">
    <h3>${htmlEsc(x.setName)} <a href="wire/${htmlEsc(x.file)}" target="_blank">別タブで開く</a></h3>
    <iframe src="wire/${htmlEsc(x.file)}" loading="lazy"></iframe>
    <table>
      <tr><th>A-H1 違い</th><td colspan="3"><label><input type="checkbox" data-k="h1"> 3 枚とも、主役・情報の順・主 CTA・FV の構図のうち 3 つ以上が違って見える</label></td></tr>
      <tr><th>A-H2 同じページ</th>${['A', 'B', 'C'].map((c) => `<td><label><input type="checkbox" data-k="h2-${c}"> ${c}: 同じページを作り直した案に見える（目的と残す項目が残る）</label></td>`).join('')}</tr>
      <tr><th>A-H3 見せてよい</th>${['A', 'B', 'C'].map((c) => `<td><label><input type="checkbox" data-k="h3-${c}"> ${c}: この方向をお客様に見せてよい</label></td>`).join('')}</tr>
    </table>
  </div>`,
    )
    .join('')}
</section>`,
    )
    .join('');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>0.62.0 段階 A 人の判定</title>
<style>body{font:14px/1.6 system-ui,sans-serif;margin:16px;color:#222}iframe{width:100%;height:720px;border:1px solid #ccc}table{border-collapse:collapse;width:100%;margin:6px 0 18px}th,td{border:1px solid #ddd;padding:6px;vertical-align:top;text-align:left}th{width:9em;background:#f6f6f6}.subj{border-top:3px solid #444;margin-top:24px}.meta{color:#555}#sum{position:sticky;top:0;background:#fffbe6;border:1px solid #e6d27a;padding:8px;z-index:3}</style></head><body>
<h1>0.62.0 PoC 段階 A — 人の判定（A-H1〜H3）</h1>
<p>各題材の 1 回目のワイヤーです。<b>案の名前・選んだ理由・コンセプトの文は伏せています</b>（AI の説明に引っ張られないため）。セット X / Y のどちらが「1 案を今の順に固定した組」かも伏せています。判定が終わるまで <code>stepA-report.md</code> と <code>stepA.json</code> を開かないでください。</p>
<p>評価者: <input id="who" placeholder="名前（イニシャル可）"> 2 名で判定が割れたら不合格側に数えます。チェックはこのブラウザに保存されます。</p>
<div id="sum"></div>
${blocks || '<p>ワイヤーがありません（1 回目が成功した題材がない）。</p>'}
<p><button id="copy">結果を JSON でコピー</button> <span id="copied"></span></p>
<script>
const KEY='present-062a-human';const saved=JSON.parse(localStorage.getItem(KEY)||'{}');
const boxes=[...document.querySelectorAll('input[type=checkbox]')];
const id=(b)=>b.closest('.subj').dataset.id+'/'+b.closest('.set').dataset.set+'/'+b.dataset.k;
boxes.forEach(b=>{b.checked=!!saved[id(b)];b.addEventListener('change',()=>{saved[id(b)]=b.checked;localStorage.setItem(KEY,JSON.stringify(saved));sum();});});
const who=document.getElementById('who');who.value=saved.who||'';who.addEventListener('input',()=>{saved.who=who.value;localStorage.setItem(KEY,JSON.stringify(saved));});
function sum(){const n=boxes.filter(b=>b.checked).length;
document.getElementById('sum').textContent='チェック済み '+n+'/'+boxes.length+'。終わったら「結果を JSON でコピー」→ out/human-<名前>.json に保存 → node prototypes/present-strategy-poc/tally.mjs out/human-<名前>.json [2 人目の json] で通りごとに数えます（セットと通りの対応は tally が stepA.json から読む）';}
sum();
document.getElementById('copy').addEventListener('click',async()=>{await navigator.clipboard.writeText(JSON.stringify(saved,null,1));document.getElementById('copied').textContent='コピーしました';});
</script></body></html>`;
}
