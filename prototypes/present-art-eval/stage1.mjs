/**
 * 0.61.0 評価 段階 1（Claude だけ。5 題材 × 3 回 = 15 回の ART-001。最悪 ¥165）— PLAN_0.61.0_ART_DIRECTION §11.3・§13 #2。
 *
 * 課金がある。ガード: PRESENT_ART_EVAL_PAID=1 と PRESENT_ART_EVAL_USER_OK=<OK の日付 YYYY-MM-DD> の両方が無ければ拒否（exit 2）。
 * 鍵: env ANTHROPIC_API_KEY を本番の createPresentAnthropicClient へ渡すだけ（読まない・出さない）。入口は run-paid.ps1。
 * 本番と同じ経路: choosePresentPersona → selectDesignKnowledge → createClaudeAdapter().artDirection（maxInputChars = artWorstCase().inputTokens。task.ts runArtStage と同じ）
 * 上限（ハーネス自身）: 15 回・¥165。次の 1 回を最悪値（claudeWorstJpy(artWorstCase())）で足して超えるなら呼ばずに止める。
 * 円: 成功 = 実トークンの円（microUsdToJpy）／送った後の失敗 = 最悪値（本番の chargeWorst と同じく過小に数えない）／送る前の失敗 = 0。
 *
 * 使い方（リポジトリの直下・`cd functions && npm run build` の後）:
 *   node prototypes/present-art-eval/stage1.mjs --dry-run      … mock の client（ネットワークなし・費用 0）で通しを確かめる。出力は out/dry-run/
 *   （課金の実行は run-paid.ps1 から）                          … 出力は out/stage1.json（生の出力・gitignore）と out/stage1-report.md
 * 終了コード: 0 = 機械で判定できる合格基準をすべて満たした／1 = 不合格・未完了／2 = 拒否
 */
import fs from 'node:fs';
import path from 'node:path';
import { BRIEFS } from './briefs.mjs';
import { STAGE1_CAP, lib, paidGuard, parseArgs, outDirOf, costParams, percentile, median, esc, stage1Allows } from './common.mjs';

const args = parseArgs();
const dryRun = args.has('--dry-run');
const userOk = dryRun ? null : paidGuard(1);
if (!dryRun && !process.env.ANTHROPIC_API_KEY) {
  console.error('REFUSED: ANTHROPIC_API_KEY is not set (use run-paid.ps1).');
  process.exit(2);
}

const P = lib('present/prompts.js');
const K = lib('present/designKnowledge.js');
const C = lib('ai/shared/presentContract.js');
const COST = lib('present/cost.js');
const { createClaudeAdapter, createPresentAnthropicClient } = lib('present/claude.js');
const { MOCK_ART_VARIANTS } = lib('present/fixtures/mockData.js');

const params = costParams();
const outDir = outDirOf(args);

// ---------------------------------------------------------------------------
// client（本番の client を包んで、生の応答の本文とトークンを手元に残す。adapter は本番のまま）
// ---------------------------------------------------------------------------
let dryCall = 0;
/** dry run の client: 本番の adapter が受け取る Message の形を返す。わざと揺らす（hero の重なり・数字）＝検査と集計の経路を通す */
const dryClient = {
  async create(req) {
    const k = dryCall++;
    const variants = JSON.parse(JSON.stringify(MOCK_ART_VARIANTS));
    variants[1].hero = 'full-bleed-photo'; // 題材 S5（案1 = split）でも重ならない hero
    if (k % 5 === 4) variants[1].hero = 'keep-current'; // 案2 が案1 の hero を出す（上書きされる）→ 15 回中 3 回
    if (k % 7 === 3) variants[2].colorUse = 'Use #ff6600 for every accent'; // hex（空にされる）→ 15 回中 2 回
    const chars = req.system.map((s) => s.text).join('').length + String(req.messages[0].content).length;
    await new Promise((r) => setTimeout(r, 5));
    return {
      message: {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify({ variants }) }],
        usage: { input_tokens: Math.round(chars * 0.7), output_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    };
  },
};
const inner = dryRun ? dryClient : createPresentAnthropicClient({ apiKey: process.env.ANTHROPIC_API_KEY });
let last = null;
let lastErr = null;
/** API の失敗理由（status・type・message の先頭 300 字。鍵は SDK のエラー文に入らないが、念のため sk- で始まる語を伏せる） */
const errInfo = (e) => ({
  status: typeof e?.status === 'number' ? e.status : null,
  type: e?.error?.error?.type ?? e?.error?.type ?? e?.name ?? null,
  message: String(e?.error?.error?.message ?? e?.message ?? '').replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 300),
});
const client = {
  async create(req, opts) {
    last = null;
    lastErr = null;
    let r;
    try {
      r = await inner.create(req, opts);
    } catch (e) {
      lastErr = errInfo(e);
      throw e;
    }
    const m = r?.message;
    last = { text: (m?.content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join(''), usage: m?.usage ?? null, stop: m?.stop_reason ?? null };
    return r;
  },
};
const events = [];
const logger = { info: (msg, f) => events.push({ level: 'info', msg, f }), warn: (msg, f) => events.push({ level: 'warn', msg, f }), error: (msg, f) => events.push({ level: 'error', msg, f }) };
const adapter = createClaudeAdapter({ client, logger });
const worst = adapter.artWorstCase();
const worstJpy = COST.claudeWorstJpy(worst, params);

// ---------------------------------------------------------------------------
// 15 回
// ---------------------------------------------------------------------------
const RUNS = 3;
const state = { calls: 0, jpy: 0 };
const rows = [];
let capped = null;
/** 同じ 4xx（429 以外）が 2 回続いたら止める（2026-12-06: 15/15 が 400 で ¥165 の枠を使い切った。送り方の誤りは何回送っても同じ） */
const EARLY_STOP_SAME_4XX = 2;
let sameFail = { key: null, n: 0 };
outer: for (const b of BRIEFS) {
  for (let run = 1; run <= RUNS; run++) {
    if (!stage1Allows(state, worstJpy)) {
      capped = `stopped before ${b.id}#${run}: calls ${state.calls}/${STAGE1_CAP.calls}, ¥${state.jpy} + worst ¥${worstJpy} > ¥${STAGE1_CAP.jpy}`;
      break outer;
    }
    const persona = C.choosePresentPersona(b.brief).persona;
    const sel = K.selectDesignKnowledge(b.brief, persona);
    const site = b.site; // PresentArtSite（presentArtSiteOf が組む形。briefs.mjs）
    const system = P.buildArtSystem(sel.text);
    const msg = P.buildArtMessage(P.briefForArt(b.brief), P.siteSummaryForArt(site), persona);
    const charsSent = system.length + msg.length;
    const maxInputChars = worst.inputTokens;
    state.calls++;
    const r = await adapter.artDirection({ brief: b.brief, persona, site, knowledge: sel.text, maxInputChars });
    const jpy = r.ok ? COST.microUsdToJpy(r.costMicroUsd, params) : r.sent ? worstJpy : 0;
    state.jpy += jpy;

    // 生の応答をルール層に通し直して、空にした項目・理由・上書き前の hero・refs を数える（本番と同じ関数。決定的）
    let raw = null;
    try {
      raw = last?.text ? JSON.parse(last.text) : null;
    } catch {
      raw = null;
    }
    const v = raw ? P.validateArtDirection(raw, { site, knowledge: sel.text }) : null;
    const rawV = Array.isArray(raw?.variants) ? raw.variants : [];
    const rawHeroes = rawV.map((x) => x?.hero ?? null);
    const h1 = P.artSiteIsEmpty(site) ? 'split' : 'keep-current';
    // 「案2/案3 の元の hero が違う」= 上書き前の案2・案3 の hero が互いに違い、どちらも案1 の hero（keep-current／split）・keep-current でない（＝上書きが要らない）
    const heroDistinct23 = rawHeroes.length === 3 && rawHeroes[1] !== rawHeroes[2] && ![h1, 'keep-current'].includes(rawHeroes[1]) && ![h1, 'keep-current'].includes(rawHeroes[2]);
    const conceptFail = !r.ok && r.sent && rawV.length === 3 && rawV.some((x) => typeof x?.concept === 'string' && (x.concept.trim() === '' || P.artTextReason(x.concept.trim()) !== null));
    const allowed = P.artKnowledgeRefs(sel.text);
    const rawRefs = rawV.flatMap((x) => (Array.isArray(x?.refs) ? x.refs : [])).map((x) => String(x).trim().replace(/^\[|\]$/g, ''));
    const reasons = v ? v.reasons : [];
    const count = (k) => reasons.filter((x) => x === k).length;
    rows.push({
      subject: b.id,
      run,
      persona,
      ok: r.ok,
      code: r.ok ? null : r.code,
      sent: r.ok ? true : r.sent,
      httpStatus: r.ok ? null : r.httpStatus,
      apiError: r.ok ? null : lastErr,
      durationMs: r.durationMs,
      inputTokens: r.ok ? r.usage.inputTokens : (last?.usage?.input_tokens ?? null),
      outputTokens: r.ok ? r.usage.outputTokens : (last?.usage?.output_tokens ?? null),
      charsSent,
      tokenPerChar: r.ok ? r.usage.inputTokens / charsSent : null,
      jpy,
      jpyBasis: r.ok ? 'actual' : r.sent ? 'worst' : 'none',
      blanked: v ? v.blanked : null,
      blankReasons: [...new Set(reasons.filter((x) => x !== 'hero-override' && x !== 'type-scale-clamp'))].sort(),
      heroOverrides: count('hero-override'),
      typeScaleClamps: count('type-scale-clamp'),
      conceptFail,
      rawHeroes,
      finalHeroes: r.ok ? r.value.map((x) => x.hero) : null,
      heroDistinct23,
      refsTotal: rawRefs.length,
      refsSelected: rawRefs.filter((x) => allowed.has(x)).length,
      pack: { ids: sel.ids, hash: sel.hash, industries: sel.industries, droppedSections: sel.droppedSections },
      // 役割違反のチェック表の材料（上書き前の生の文。合成の題材だけ）
      rawRole: rawV.length === 3 ? { v1: pick(rawV[0]), v2: pick(rawV[1]) } : null,
      // 段階 2 が使う最終のディレクション（ルール層を通した値）
      variants: r.ok ? r.value : null,
    });
    console.log(`${b.id}#${run} ${r.ok ? 'ok' : r.code} ${r.durationMs}ms ¥${jpy} blanked=${v ? v.blanked : '-'} heroDistinct23=${heroDistinct23}${lastErr && !r.ok ? ` api=${lastErr.status} ${lastErr.type}: ${lastErr.message}` : ''}`);
    const st = r.ok ? null : r.httpStatus;
    const key = st && st >= 400 && st < 500 && st !== 429 ? `${st}:${lastErr?.type ?? ''}` : null;
    sameFail = key && key === sameFail.key ? { key, n: sameFail.n + 1 } : { key, n: key ? 1 : 0 };
    if (sameFail.n >= EARLY_STOP_SAME_4XX) {
      capped = `early stop after ${b.id}#${run}: same client error ${key} ${EARLY_STOP_SAME_4XX} times in a row (${lastErr?.message ?? ''})`;
      break outer;
    }
  }
}
function pick(x) {
  const s = (k) => (typeof x?.[k] === 'string' ? x[k].slice(0, 200) : '');
  return { hero: x?.hero ?? null, typeScale: x?.typeScale ?? null, typography: s('typography'), colorUse: s('colorUse'), imagery: s('imagery') };
}

// ---------------------------------------------------------------------------
// 合否（§11.3 段階 1。事前に固定した基準。機械で判定できるものだけ判定し、残りは NEEDS_REVIEW）
// ---------------------------------------------------------------------------
const okRows = rows.filter((r) => r.ok);
const sentRows = rows.filter((r) => r.sent);
const blankedTotal = okRows.reduce((a, r) => a + (r.blanked ?? 0), 0);
const lat = sentRows.map((r) => r.durationMs);
const p50 = percentile(lat, 50);
const p95 = percentile(lat, 95);
const yenMedian = median(rows.map((r) => r.jpy));
const heroN = rows.filter((r) => r.heroDistinct23).length;
const ratioMax = okRows.length ? Math.max(...okRows.map((r) => r.tokenPerChar)) : null;
const refsT = rows.reduce((a, r) => a + r.refsTotal, 0);
const refsS = rows.reduce((a, r) => a + r.refsSelected, 0);
const n = rows.length;
const complete = n === STAGE1_CAP.calls;
const crit = [];
const add = (id, title, status, detail) => crit.push({ id, title, status, detail });
add('K0', `15 回すべて実行（[n=${n}]）`, complete ? 'PASS' : 'FAIL', complete ? `ok ${okRows.length}・失敗 ${n - okRows.length}` : `未完了: ${capped ?? 'unknown'}`);
add('K1', '空にされた項目 ≤ 16 / 315（5%）', complete && blankedTotal <= 16 ? 'PASS' : 'FAIL', `${blankedTotal}（成功 ${okRows.length} 回の合計。理由: ${[...new Set(okRows.flatMap((r) => r.blankReasons))].join(',') || 'なし'}）`);
add('K2', 'concept が空で失敗した回 = 0', rows.some((r) => r.conceptFail) ? 'FAIL' : 'PASS', `${rows.filter((r) => r.conceptFail).length}`);
add('K3', '案2/案3 の元の hero が違う ≥ 12/15（上書き前）', heroN >= 12 ? 'PASS' : 'FAIL', `${heroN}/${n}`);
add('K4', 'p95 ≤ 45 s [TARGET]', p95 !== null && p95 <= 45_000 ? 'PASS' : 'FAIL', `p50 ${p50} ms・p95 ${p95} ms（送った ${sentRows.length} 回）`);
add('K5', '実費の中央値 ≤ ¥11', yenMedian !== null && yenMedian <= 11 ? 'PASS' : 'FAIL', `中央値 ¥${yenMedian}・合計 ¥${state.jpy}`);
add('K6', '実トークン ÷ 字数 ≤ 1（全回）', complete && okRows.length === n && ratioMax !== null && ratioMax <= 1 ? 'PASS' : 'FAIL', `最大 ${ratioMax === null ? '-' : ratioMax.toFixed(3)}（成功 ${okRows.length}/${n} 回）`);
add('K7', '役割違反 0/15（ai-engineer が全 15 回・ui-ux-designer が 5 回抜き取り）', 'NEEDS_REVIEW', '下のチェック表で人が判定（機械のヒントは参考）');
add('I1', '（参考・合否外）refs が選ばれた節を指す率', 'INFO', refsT ? `${refsS}/${refsT}（${Math.round((refsS / refsT) * 100)}%）` : 'refs なし');
const mechanicalPass = crit.filter((c) => c.status !== 'NEEDS_REVIEW' && c.status !== 'INFO').every((c) => c.status === 'PASS');

// ---------------------------------------------------------------------------
// 出力
// ---------------------------------------------------------------------------
const meta = {
  stage: 1,
  dryRun,
  userOk,
  generatedAt: new Date().toISOString(),
  promptVersions: P.PRESENT_PROMPT_VERSIONS,
  model: worst.model,
  worstCase: worst,
  worstJpyPerCall: worstJpy,
  cap: STAGE1_CAP,
  capped,
  totals: { calls: state.calls, jpy: state.jpy, ok: okRows.length, blankedTotal, p50, p95, yenMedian, heroDistinct23: heroN, ratioMax, refsSelected: refsS, refsTotal: refsT },
  criteria: crit,
  mechanicalPass,
};
fs.writeFileSync(path.join(outDir, 'stage1.json'), JSON.stringify({ ...meta, runs: rows }, null, 2), 'utf8');

const hint = (r) => {
  const h = [];
  if (!r.rawRole) return 'no raw';
  const h1 = r.subject === 'S5' ? 'split' : 'keep-current';
  if (r.rawRole.v1.hero && r.rawRole.v1.hero !== h1) h.push(`案1 hero=${r.rawRole.v1.hero}`);
  if (r.blankReasons.includes('color-name')) h.push('color-name で空');
  if (r.blankReasons.includes('font-name')) h.push('font-name で空');
  return h.join('・') || '-';
};
const md = [];
md.push(`# 0.61.0 アートディレクション 評価 段階 1（Claude だけ）${dryRun ? '— DRY RUN（mock の client・費用 0・結果は評価に使わない）' : ''}`, '');
md.push(`- 生成: ${meta.generatedAt}・\`node prototypes/present-art-eval/stage1.mjs${dryRun ? ' --dry-run' : ''}\`${userOk ? `・ユーザーの OK: ${userOk}` : ''}`);
md.push(`- 対象: ${P.PRESENT_PROMPT_VERSIONS.art}・model ${worst.model}・本番の createClaudeAdapter（functions/lib）・題材 ${BRIEFS.length} 本 × ${RUNS} 回（すべて合成）`);
md.push(`- 上限: ${STAGE1_CAP.calls} 回・¥${STAGE1_CAP.jpy}（1 回の最悪値 ¥${worstJpy}＝入力 ${worst.inputTokens}・出力 ${worst.outputTokens} トークン）。実行 ${state.calls} 回・¥${state.jpy}${capped ? `・**停止**: ${capped}` : ''}`);
{
  const errs = [...new Set(rows.filter((r) => r.apiError).map((r) => `${r.apiError.status} ${r.apiError.type}: ${r.apiError.message}`))];
  if (errs.length) md.push(`- API の失敗理由（重複を除く）: ${errs.map((x) => `\`${x.replace(/`/g, "'")}\``).join(' ／ ')}`);
  md.push('- 円の注記: 失敗した回は最悪値で数える（保守側）。HTTP 400 など要求の誤りで断られた回は、実際には課金されない見込み [INFERENCE。コンソールの利用額で確かめる]');
}
md.push(`- 機械で判定できる基準: **${mechanicalPass ? 'PASS' : 'FAIL'}**（段階 2 はこれが PASS のときだけ動く）。役割違反は NEEDS_REVIEW`, '');
md.push('## 合否（§11.3。事前に固定。結果に合わせて緩めない）', '', '| # | 基準 | 結果 | 詳細 |', '|---|---|---|---|');
for (const c of crit) md.push(`| ${c.id} | ${c.title} | ${c.status} | ${esc(c.detail)} |`);
md.push('', `## 回ごと（[n=${n}]）`, '', '| 題材#回 | 結果 | ms | 入力トークン | 送った字数 | トークン÷字数 | 円 | 空の数 | 理由 | 上書き前の hero | 案2/3 違う | refs 選ばれた/全 |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows)
  md.push(
    `| ${r.subject}#${r.run} | ${r.ok ? 'ok' : `${r.code}${r.sent ? '' : '（送っていない）'}`} | ${r.durationMs} | ${r.inputTokens ?? '-'} | ${r.charsSent} | ${r.tokenPerChar === null ? '-' : r.tokenPerChar.toFixed(3)} | ${r.jpy}（${r.jpyBasis}） | ${r.blanked ?? '-'} | ${r.blankReasons.join(',') || '-'} | ${r.rawHeroes.join(' / ') || '-'} | ${r.heroDistinct23 ? 'yes' : 'no'} | ${r.refsSelected}/${r.refsTotal} |`,
  );
md.push('', '## 役割違反のチェック表（K7。人が判定する）', '');
md.push('定義（§11.3）: 案1 のどの項目でも「新しい色・新しい hero の型・別の書体の種類」を提案している／案2 で「新しい色」を提案している＝違反 1。判定は ai-engineer が全 15 回、ui-ux-designer が 5 回を抜き取り（食い違えば違反とみなす）。下の文は**上書き・空にする前の生の文**（合成の題材）。', '');
md.push('| 題材#回 | 機械のヒント（参考） | 案1 hero / typeScale | 案1 typography | 案1 colorUse | 案2 colorUse | ai-engineer（違反 0/1） | ui-ux 抜き取り |', '|---|---|---|---|---|---|---|---|');
for (const r of rows)
  md.push(
    `| ${r.subject}#${r.run} | ${esc(hint(r))} | ${r.rawRole ? `${r.rawRole.v1.hero} / ${r.rawRole.v1.typeScale}` : '-'} | ${esc(r.rawRole?.v1.typography)} | ${esc(r.rawRole?.v1.colorUse)} | ${esc(r.rawRole?.v2.colorUse)} | [ ] | [ ] |`,
  );
md.push('', '## メモ', '', '- 円: 成功 = 実トークンから（microUsdToJpy・切り上げ）／送った後の失敗 = 最悪値／送る前の失敗 = 0。本番の台帳（presentUsage）は通らない（§13 #10）', '- 空の数 = validateArtDirection の blanked（avoid は 1 件ずつ）。生の応答を本番の関数に通し直して数えた', '- 生の出力（ディレクションの本文・トークン）は `stage1.json`（gitignore）。段階 2 は各題材の 1 回目のディレクションを使う', '');
fs.writeFileSync(path.join(outDir, 'stage1-report.md'), md.join('\n'), 'utf8');
for (const c of crit) console.log(`${c.status.padEnd(12)} ${c.id} ${c.detail}`);
console.log(`stage1 ${dryRun ? '(dry run) ' : ''}mechanical: ${mechanicalPass ? 'PASS' : 'FAIL'}・calls ${state.calls}・¥${state.jpy}`);
console.log(`report: ${path.join(outDir, 'stage1-report.md')}`);
process.exit(mechanicalPass ? 0 : 1);
