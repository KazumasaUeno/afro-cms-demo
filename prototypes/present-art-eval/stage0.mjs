/**
 * 0.61.0 評価 段階 0（PLAN_0.61.0_ART_DIRECTION §11.3・AC-12。mock・fixture・費用 0・ネットワークなし）。
 * 本番のコードは functions/lib（`cd functions && npm run build` 済み）を require するだけ。本番のコードはこのディレクトリを import しない。
 *
 * 使い方（リポジトリの直下で）:
 *   node prototypes/present-art-eval/stage0.mjs [--ref-lib <0.60.0 の functions/lib>]
 *   - --ref-lib（または REF_060_LIB）: 「art が null のとき STC は 1.3.0 と 1 バイトも違わない」を 0.60.0 の buildStitchPrompt と突き合わせる。
 *     無ければその項目は UNVERIFIED（null・undefined・キー無しの 3 つが同じ文になることだけ確かめる）
 * 出力: prototypes/present-art-eval/out/stage0-report.md（合成の題材だけ。お客様のデータは入らない）
 * 終了コード: FAIL が 1 つでもあれば 1
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { BRIEFS, stressInput } from './briefs.mjs';
import { CANDIDATES } from './candidates.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const require = createRequire(import.meta.url);
const libDir = path.resolve(process.env.PRESENT_LIB ?? path.join(repo, 'functions/lib'));
const lib = (m) => require(path.join(libDir, m));

const argRef = (() => {
  const i = process.argv.indexOf('--ref-lib');
  return i > 0 ? process.argv[i + 1] : process.env.REF_060_LIB;
})();

const P = lib('present/prompts.js');
const K = lib('present/designKnowledge.js');
const C = lib('ai/shared/presentContract.js');
const { createClaudeAdapter } = lib('present/claude.js');
const { MOCK_ART_VARIANTS } = lib('present/fixtures/mockData.js');
const REF = argRef ? require(path.join(path.resolve(argRef), 'present/prompts.js')) : null;

const L = C.PRESENT_ART_LIMITS;
const CAPS = P.PRESENT_PROMPT_CAPS;
// 費用の最悪値と同じ数（task.ts: maxInputChars = artWorstCase().inputTokens）。adapter は作るだけで呼ばない（client は遅延生成＝ネットワークなし）
const worst = createClaudeAdapter({ apiKey: '' }).artWorstCase();

// ---------------------------------------------------------------------------
const results = []; // { id, title, status: PASS|FAIL|UNVERIFIED, detail }
const record = (id, title, ok, detail, unverified = false) => results.push({ id, title, status: unverified ? 'UNVERIFIED' : ok ? 'PASS' : 'FAIL', detail });
const fails = (arr) => arr.filter(Boolean);

/** 見積もりの実トークン（参考。Claude の実数ではない [INFERENCE]）: ASCII 4 字 ≈ 1 トークン・それ以外 1 字 ≈ 1 トークン */
const approxTokens = (s) => {
  let a = 0;
  let n = 0;
  for (const ch of s) (ch.charCodeAt(0) < 128 ? a++ : n++);
  return Math.ceil(a / 4) + n;
};
const siteStyleOf = (site) =>
  site.hasSiteColors ? { bg: '#FFFFFF', text: '#333333', primary: '#3366CC', accent: '#FF9900', fontKind: site.fontKind } : site.fontKind ? { bg: null, text: null, primary: null, accent: null, fontKind: site.fontKind } : null;
const stcInput = (b, i, art, outlineText = '園の一日と先輩の声。募集要項と見学の案内。') => ({
  index: i,
  brief: b.brief,
  outlineText,
  images: b.site.images ?? undefined,
  siteStyle: siteStyleOf(b.site),
  currentSections: b.site.headings,
  ...(art === undefined ? {} : { art }),
});
const sectionKeys = (text) => [...text.matchAll(/^\[([A-Za-z0-9._-]+#[A-Za-z0-9:._-]+)\]/gm)].map((m) => m[1]);

// ---------------------------------------------------------------------------
// (a) 知識の選択
// ---------------------------------------------------------------------------
const selRows = [];
const selProblems = [];
const ctxByBrief = new Map();
for (const b of BRIEFS) {
  const persona = C.choosePresentPersona(b.brief).persona;
  const sel = K.selectDesignKnowledge(b.brief, persona);
  const again = K.selectDesignKnowledge(JSON.parse(JSON.stringify(b.brief)), persona);
  const keys = sectionKeys(sel.text);
  const roles = keys.filter((k) => k.startsWith('roles#'));
  const personas = keys.filter((k) => k.startsWith('personas#'));
  const inds = keys.filter((k) => k.startsWith('industries#'));
  if (sel.text !== again.text || sel.hash !== again.hash) selProblems.push(`${b.id}: not deterministic`);
  if (sel.text.length > L.knowledgeChars) selProblems.push(`${b.id}: ${sel.text.length} > ${L.knowledgeChars}`);
  if (roles.length !== 3) selProblems.push(`${b.id}: roles ${roles.length}`);
  if (personas.length !== 1 || personas[0] !== `personas#${persona}`) selProblems.push(`${b.id}: persona section ${personas.join(',')}`);
  if (sel.industries.length > 2) selProblems.push(`${b.id}: industries > 2`);
  if (inds.length !== sel.industries.length) selProblems.push(`${b.id}: industry sections ${inds.length} vs ${sel.industries.length}`);
  selRows.push({ id: b.id, label: b.label, persona, industries: sel.industries, ids: sel.ids, chars: sel.text.length, dropped: sel.droppedSections, hash: sel.hash, keys });
  ctxByBrief.set(b.id, { b, persona, sel });
}
record('C1', '知識の選択: 決定的・≤12,000 字・role 3・persona 1・業種 0〜2', selProblems.length === 0, selProblems.join('; ') || `${BRIEFS.length} 本すべて`);

// ---------------------------------------------------------------------------
// (b) ART-001 の system / user と大きさ
// ---------------------------------------------------------------------------
const artRows = [];
const artProblems = [];
const msgFor = (brief, site, persona) => P.buildArtMessage(P.briefForArt(brief), P.siteSummaryForArt(site), persona);
for (const b of BRIEFS) {
  const { persona, sel } = ctxByBrief.get(b.id);
  const system = P.buildArtSystem(sel.text);
  const msg = msgFor(b.brief, b.site, persona);
  const total = system.length + msg.length;
  // AC-7: 送らないもの（hex・URL・ホスト）とタグの数
  if (/#[0-9A-Fa-f]{3,8}\b/.test(msg)) artProblems.push(`${b.id}: hex in message`);
  if (/https?:|www\./i.test(msg + sel.text)) artProblems.push(`${b.id}: url`);
  for (const t of ['brief', 'current_site', 'persona']) if (msg.split(`<${t}>`).length !== 2 || msg.split(`</${t}>`).length !== 2) artProblems.push(`${b.id}: tag ${t}`);
  // 知識（⑤）は規則（ART_SYSTEM）の後ろ。ART_SYSTEM の 1 行目の文にも <design_knowledge> の語があるので、ブロックの開始（前後の改行つき）で数える
  if (!system.startsWith(P.ART_SYSTEM) || system.lastIndexOf('\n<design_knowledge>\n') < P.ART_SYSTEM.length || !system.endsWith('</design_knowledge>'))
    artProblems.push(`${b.id}: knowledge before rules`);
  if (total > worst.inputTokens) artProblems.push(`${b.id}: ${total} > maxInputChars ${worst.inputTokens}`);
  artRows.push({ id: b.id, system: system.length, msg: msg.length, total, approx: approxTokens(system + msg), margin: worst.inputTokens - total });
}
// 最大入力（brief JSON ≈ 4,000・site ≈ 1,500・知識 12,000 いっぱい）で予約の上限を超えないか
const S = stressInput();
{
  const fullKnowledge = K.selectDesignKnowledge(S.brief, 'storybook').text;
  const padded = (fullKnowledge + '\n\n' + 'x'.repeat(L.knowledgeChars)).slice(0, L.knowledgeChars);
  const system = P.buildArtSystem(padded);
  const msg = msgFor(S.brief, S.site, 'storybook');
  const total = system.length + msg.length;
  artRows.push({
    id: 'STRESS',
    system: system.length,
    msg: msg.length,
    total,
    approx: approxTokens(system + msg),
    margin: worst.inputTokens - total,
    note: `briefJson ${P.briefForArt(S.brief).length} / siteJson ${P.siteSummaryForArt(S.site).length} / knowledge ${padded.length}`,
  });
  if (total > worst.inputTokens) artProblems.push(`STRESS: ${total} > maxInputChars ${worst.inputTokens} (art-too-large would fire)`);
}
record(
  'C2',
  'ART-001: system+user ≤ artWorstCase().inputTokens（最大入力を含む）・hex/URL なし・データのタグ 3 つ・知識は規則の後ろ',
  artProblems.length === 0,
  artProblems.join('; ') || `maxInputChars = ${worst.inputTokens}・最小の余裕 ${Math.min(...artRows.map((r) => r.margin))} 字`,
);

// ---------------------------------------------------------------------------
// (c) 候補 → validateArtDirection → buildStitchPrompt × 3 案
// ---------------------------------------------------------------------------
const MOTION_TAIL = /^(Do not use JavaScript, IntersectionObserver|Motion must be subtle|Use short staggered fade-up)/;
const candRows = [];
const P_ = { valid: [], position: [], size: [], ascii: [], hero: [], scale: [], forbid: [], total: [] };
let stcChecked = 0;
let sampleS1 = null;
for (const cand of CANDIDATES) {
  const perBrief = [];
  for (const b of BRIEFS) {
    const { sel } = ctxByBrief.get(b.id);
    const raw = cand.raw === 'MOCK' ? { variants: JSON.parse(JSON.stringify(MOCK_ART_VARIANTS)) } : cand.raw();
    const v = P.validateArtDirection(raw, { site: b.site, knowledge: sel.text });
    const tag = `${cand.id}/${b.id}`;
    if (cand.expect === 'null') {
      if (v !== null) P_.valid.push(`${tag}: expected null`);
      perBrief.push('null');
      continue;
    }
    if (v === null) {
      P_.valid.push(`${tag}: unexpected null`);
      perBrief.push('null!');
      continue;
    }
    if (typeof cand.blanked === 'number' && v.blanked !== cand.blanked) P_.valid.push(`${tag}: blanked ${v.blanked} != ${cand.blanked} (${v.reasons.join(',')})`);
    for (const r of cand.expectReasons ?? []) if (!v.reasons.includes(r)) P_.valid.push(`${tag}: missing reason ${r} (${v.reasons.join(',')})`);
    for (const vv of v.variants) for (const r of vv.refs) if (!sel.text.includes(`[${r}]`)) P_.valid.push(`${tag}: ref ${r} not selected`);
    perBrief.push(`ok b${v.blanked} [${[...new Set(v.reasons)].join(',')}]`);

    // hero・typeScale（役割の規則）
    const heroes = v.variants.map((x) => x.hero);
    if (new Set(heroes).size !== 3) P_.hero.push(`${tag}: ${heroes.join(',')}`);
    if (heroes[0] !== (P.artSiteIsEmpty(b.site) ? 'split' : 'keep-current')) P_.hero.push(`${tag}: v1 ${heroes[0]}`);
    const ts = v.variants.map((x) => Number(x.typeScale));
    if (!(ts[0] <= 1.25 && ts[1] <= 1.333 && ts[2] >= 1.333)) P_.scale.push(`${tag}: ${ts.join(',')}`);

    for (let i = 0; i < 3; i++) {
      stcChecked++;
      const art = v.variants[i];
      const base = P.buildStitchPrompt(stcInput(b, i, null));
      const withArt = P.buildStitchPrompt(stcInput(b, i, art));
      const lines = P.stitchArtLines(art);
      const block = lines.join('\n');
      if (!lines.length) {
        P_.position.push(`${tag}#${i}: no block`);
        continue;
      }
      // 位置: 1.3.0 の文の「動きの行の直後・空行と <current_sections>/<content> の前」に節を差し込んだものと完全一致（既存の行は 1 行も変わらない）
      const anchor = base.includes('\n\n<current_sections>') ? '\n\n<current_sections>' : '\n\n<content>';
      const p = base.indexOf(anchor);
      const expected = base.slice(0, p) + '\n' + block + base.slice(p);
      if (withArt !== expected) P_.position.push(`${tag}#${i}: not an exact insertion`);
      const all = withArt.split('\n');
      const h = all.indexOf(P.STC_ART_HEADER);
      if (h < 1 || !MOTION_TAIL.test(all[h - 1])) P_.position.push(`${tag}#${i}: line before header is not a motion line`);
      if (block.length > L.stitchBlockChars) P_.size.push(`${tag}#${i}: ${block.length}`);
      // U5: 上限で落としてよいのは typography・imagery・colorUse・avoid だけ。concept・first view・type scale・（空でなければ）section rhythm は残る
      for (const head of ['- Concept: ', '- First view: ', '- Type scale: ratio ', ...(art.sectionRhythm ? ['- Section rhythm: '] : [])])
        if (!lines.some((l) => l.startsWith(head))) P_.size.push(`${tag}#${i}: missing ${head.trim()}`);
      if (!/^[\x20-\x7E\n]*$/.test(block)) P_.ascii.push(`${tag}#${i}`);
      const low = block.toLowerCase();
      for (const f of cand.forbid ?? []) if (low.includes(f.toLowerCase())) P_.forbid.push(`${tag}#${i}: "${f}"`);
      if (withArt.length > CAPS.stitchPromptChars || !withArt.endsWith('</content>')) P_.total.push(`${tag}#${i}: ${withArt.length}`);
      if (cand.id === 'G1-good' && b.id === 'S1') (sampleS1 ??= []).push(withArt);
    }
  }
  candRows.push({ id: cand.id, kind: cand.kind, expect: cand.expect, perBrief, note: cand.note ?? '' });
}
record('C3', '候補の検査結果が期待どおり（good は blanked 0・adversarial は空にする／art-failed・refs は選ばれた節だけ）', P_.valid.length === 0, P_.valid.slice(0, 8).join('; ') || `${CANDIDATES.length} 候補 × ${BRIEFS.length} 題材`);
record('C4', 'STC の節の位置: 動きの行の直後・<current_sections>/<content> の前に差し込むだけ（1.3.0 の行は不変）', P_.position.length === 0, P_.position.slice(0, 6).join('; ') || `${stcChecked} 指示文`);
record('C5', 'Art direction 節 ≤ 1,200 字（落とすのは typography・imagery・colorUse・avoid だけ）', P_.size.length === 0, P_.size.slice(0, 6).join('; ') || `${stcChecked} 節`);
record('C6', 'Art direction 節は ASCII だけ', P_.ascii.length === 0, P_.ascii.slice(0, 6).join('; ') || `${stcChecked} 節`);
record('C7', 'hero が 3 案で互いに違う（案1 = keep-current／サイト情報が空なら split）', P_.hero.length === 0, P_.hero.slice(0, 6).join('; ') || 'すべて');
record('C8', 'typeScale の範囲（案1 ≤ 1.25・案2 ≤ 1.333・案3 ≥ 1.333）', P_.scale.length === 0, P_.scale.slice(0, 6).join('; ') || 'すべて');
record('C9', 'すり抜けの文字列（指示の語・数字・ドメイン・hex・引用・タグ・色名・書体名）が節に残らない', P_.forbid.length === 0, P_.forbid.slice(0, 8).join('; ') || 'すべて');
record('C10a', '指示文の全体 ≤ 20,000 字・末尾 </content>', P_.total.length === 0, P_.total.slice(0, 6).join('; ') || `${stcChecked} 指示文`);

// ---------------------------------------------------------------------------
// art が null → 1.3.0 と同一 ／ 最大入力で outline が縮まない
// ---------------------------------------------------------------------------
{
  const probs = [];
  let compared = 0;
  for (const b of BRIEFS)
    for (let i = 0; i < 3; i++) {
      const a = P.buildStitchPrompt(stcInput(b, i, null));
      const u = P.buildStitchPrompt(stcInput(b, i, undefined));
      const z = P.buildStitchPrompt({ ...stcInput(b, i, undefined), art: { concept: '' } });
      if (a !== u || a !== z) probs.push(`${b.id}#${i}: null/undefined/invalid differ`);
      if (a.includes('Art direction')) probs.push(`${b.id}#${i}: header present`);
      if (REF) {
        const r = REF.buildStitchPrompt(stcInput(b, i, undefined));
        compared++;
        if (r !== a) probs.push(`${b.id}#${i}: differs from 1.3.0 (len ${r.length} vs ${a.length})`);
      }
    }
  record(
    'C11',
    'art が null（・未指定・不正）なら指示文は STC@1.3.0 と 1 バイトも違わない',
    probs.length === 0,
    probs.join('; ') || (REF ? `0.60.0 の buildStitchPrompt（${REF.PRESENT_PROMPT_VERSIONS?.stitch}）と ${compared} 本を突き合わせて一致` : 'null≡undefined≡不正 のみ確認'),
    !REF && probs.length === 0,
  );
}
{
  const probs = [];
  const sb = { id: 'STRESS', brief: S.brief, site: S.site };
  const longArt = P.validateArtDirection(CANDIDATES.find((c) => c.id === 'G2-long-fields').raw(), { site: S.site, knowledge: K.selectDesignKnowledge(S.brief, 'storybook').text });
  for (let i = 0; i < 3; i++) {
    const a0 = P.buildStitchPrompt(stcInput(sb, i, null, S.outlineText));
    const a1 = P.buildStitchPrompt(stcInput(sb, i, longArt.variants[i], S.outlineText));
    const c0 = a0.slice(a0.lastIndexOf('<content>') + 9, -'</content>'.length).length;
    const c1 = a1.slice(a1.lastIndexOf('<content>') + 9, -'</content>'.length).length;
    if (c1 !== c0 || c1 !== CAPS.stitchOutlineChars) probs.push(`#${i}: content ${c0} -> ${c1}`);
    if (a1.length > CAPS.stitchPromptChars || !a1.endsWith('</content>')) probs.push(`#${i}: total ${a1.length}`);
  }
  record('C10b', '代表的な最大入力（outline 6,000 字・見出し 10 件・brief 上限付近・節いっぱい）で <content> が縮まない', probs.length === 0, probs.join('; ') || 'outline 6,000 字のまま（3 案）');
}
// 所見 F1: 知識パックの数字の書き方（範囲・単位なしの行間）を Claude がそのまま写すと、検査（digit）で項目が空になる
// 合否に数えない（FINDING）。段階 1 の「空にされた項目 ≤ 5%」に効くので数だけ出す
const ECHO = [
  ['principles#japanese-type', 'body line-height 1.7-1.9, headings 1.3-1.5'],
  ['principles#japanese-type', 'body line-height 1.8'],
  ['principles#japanese-type', 'line length 30-40 full-width characters'],
  ['principles#spacing', 'section padding 80-128px desktop, 48-72px mobile'],
  ['principles#spacing', '8px spacing scale (8/16/24/32/48/64/96/128)'],
  ['principles#type-scale', 'hero heading 40-64px desktop, 28-36px mobile'],
  ['principles#type-scale', 'body 15-16px'],
  ['roles#resemble', 'ratio 1.2 or 1.25; hero 40-48px desktop'],
  ['principles#spacing', 'section padding 80px to 128px desktop'],
  ['principles#type-scale', 'body 16px with 1.5 line height'],
];
const echoRows = ECHO.map(([src, s]) => ({ src, s, why: P.artTextReason(s) }));
const echoBlank = echoRows.filter((r) => r.why).length;
results.push({
  id: 'F1',
  title: '（所見・合否外）知識の数字の書き方を写した文が検査で空になる',
  status: 'FINDING',
  detail: `${echoBlank}/${ECHO.length} 句が空（${[...new Set(echoRows.filter((r) => r.why).map((r) => r.why))].join(',')}）。範囲「80-128px」・単位なしの行間「1.8」・「30-40」が該当`,
});

// 所見 F2: 求人でない題材が求人の業種の節を選ぶ（知識パックの範囲。コードは README §3 どおり）
{
  const odd = selRows.filter((r) => !/求人|採用|応募|募集/.test(JSON.stringify(ctxByBrief.get(r.id).b.brief)) && r.industries.some((k) => k.startsWith('recruiting-')));
  if (odd.length)
    results.push({
      id: 'F2',
      title: '（所見・合否外）求人でない題材が recruiting-* の業種の節を選ぶ',
      status: 'FINDING',
      detail: odd.map((r) => `${r.id}: ${r.industries.join(',')}`).join('; ') + '（患者向けの医院の節が無く、「医院」の語で recruiting-clinic が当たる）',
    });
}

// 段階 1・2 のガード（実行しない。ガードが拒否することだけ確かめる）
{
  const { spawnSync } = await import('node:child_process');
  const probs = [];
  for (const s of ['stage1.mjs', 'stage2.mjs']) {
    const r = spawnSync(process.execPath, [path.join(here, s)], { env: { ...process.env, PRESENT_ART_EVAL_PAID: '', PRESENT_ART_EVAL_USER_OK: '' }, encoding: 'utf8' });
    if (r.status === 0 || !/user OK/i.test(r.stderr)) probs.push(`${s}: status ${r.status}`);
  }
  record('C12', '段階 1・2 のスクリプトはフラグなしで拒否して終わる（課金の実行はしていない）', probs.length === 0, probs.join('; ') || 'stage1.mjs・stage2.mjs とも exit≠0・「user OK」を表示');
}

// ---------------------------------------------------------------------------
// (d) 報告
// ---------------------------------------------------------------------------
const nFail = results.filter((r) => r.status === 'FAIL').length;
const md = [];
md.push('# 0.61.0 アートディレクション 評価 段階 0（mock・fixture・費用 0）', '');
md.push(`- 生成: ${new Date().toISOString()}・\`node prototypes/present-art-eval/stage0.mjs${REF ? ' --ref-lib <0.60.0 functions/lib>' : ''}\``);
md.push(`- 対象: ${P.PRESENT_PROMPT_VERSIONS.art}・${P.PRESENT_PROMPT_VERSIONS.stitch}・functions/lib（ビルド済み）・題材 ${BRIEFS.length} 本（すべて合成）・候補 ${CANDIDATES.length}（good ${CANDIDATES.filter((c) => c.kind === 'good').length}・adversarial ${CANDIDATES.filter((c) => c.kind === 'adv').length}）`);
md.push('- 計画: docs/design/PLAN_0.61.0_ART_DIRECTION.md §11.3 段階 0・AC-2/4/7/12。段階 1・2（課金あり）は**実行していない**（ユーザーの OK が要る）');
md.push(`- 結果: **${nFail === 0 ? 'PASS' : 'FAIL'}**（PASS ${results.filter((r) => r.status === 'PASS').length}・FAIL ${nFail}・UNVERIFIED ${results.filter((r) => r.status === 'UNVERIFIED').length}）`, '');
md.push('## 基準ごとの結果', '', '| # | 基準 | 結果 | 詳細 |', '|---|---|---|---|');
for (const r of results) md.push(`| ${r.id} | ${r.title} | ${r.status} | ${r.detail.replace(/\|/g, '\\|')} |`);
md.push('', '## (a) 知識の選択（selectDesignKnowledge）', '', '| 題材 | persona | 業種 | 字数 | 落とした節 | hash | 節 |', '|---|---|---|---|---|---|---|');
for (const r of selRows) md.push(`| ${r.id} ${r.label} | ${r.persona} | ${r.industries.join(', ') || '（なし）'} | ${r.chars} | ${r.dropped} | ${r.hash} | ${r.keys.length}: ${r.keys.join(' ')} |`);
md.push('', '## (b) ART-001 の大きさ（1 字 = 1 トークンの最悪値の規則）', '', `artWorstCase(): 入力 ${worst.inputTokens} トークン・出力 ${worst.outputTokens}・model ${worst.model}（task.ts は maxInputChars = 入力の値）`, '');
md.push('| 題材 | system 字 | user 字 | 合計 | 上限までの余裕 | 参考の推定トークン [INFERENCE] | 備考 |', '|---|---|---|---|---|---|---|');
for (const r of artRows) md.push(`| ${r.id} | ${r.system} | ${r.msg} | ${r.total} | ${r.margin} | ${r.approx} | ${r.note ?? ''} |`);
md.push('', '参考の推定 = ASCII 4 字で 1・それ以外 1 字で 1。実際の `input_tokens` ÷ 字数は段階 1 で測る（§9 L10）。', '');
md.push('## (c) 候補ごとの検査（題材 S1〜S5 の順。`ok bN [理由]` = 空にした項目 N 件と理由・補正）', '', '| 候補 | 種別 | 期待 | S1 | S2 | S3 | S4 | S5 | メモ |', '|---|---|---|---|---|---|---|---|---|');
for (const r of candRows) md.push(`| ${r.id} | ${r.kind} | ${r.expect} | ${r.perBrief.join(' | ')} | ${r.note} |`);
md.push('', '## 所見 F1: 知識の書き方と検査（digit）の不一致（合否外・本番コードは変更していない）', '', '| 根拠の節 | 写した文（合成） | 検査 |', '|---|---|---|');
for (const r of echoRows) md.push(`| ${r.src} | ${r.s} | ${r.why ?? '通る'} |`);
md.push(
  '',
  '知識は「80-128px」「line-height 1.7-1.9」のように範囲・単位なしの数字で書かれ、ART_SYSTEM は「数字は単位つきと typeScale の値だけ」と指示している。Claude が知識の数字を写すと、その項目は空になる（行が落ちるだけで run は失敗しない＝安全側）。段階 1 の合否「空にされた項目 ≤ 16/315」を圧迫しうる [INFERENCE]。対応の候補（1 変数ずつ）: 知識の数字を「80px to 128px」「generous line height」の形に書き換える／検査で「数字-数字+単位」の範囲を許す。どちらも本書の範囲外（ai-engineer・ui-ux-designer・SE の判断）。',
);
if (sampleS1) {
  md.push('', '## STC@1.4.0 の全文（S1・候補 G1-good。合成のデータ）', '');
  sampleS1.forEach((s, i) => md.push(`<details><summary>案${i + 1}（${s.length} 字）</summary>`, '', '```text', s, '```', '', '</details>', ''));
}
md.push('## 実行していないこと', '', '- 段階 1（Claude 15 回・最悪 ¥165）・段階 2（Stitch 6 画面・1 案ずつ・最悪 ¥930・18 単位）: ユーザーの OK の後（§13 #2）。`stage1.mjs`・`stage2.mjs` はガードだけ', '- T-* の自動テスト（`npm run test:functions`。エミュレータが要る）はこのハーネスでは回していない', '');
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'stage0-report.md'), md.join('\n'), 'utf8');
for (const r of results) console.log(`${r.status.padEnd(10)} ${r.id} ${r.detail}`);
console.log(`report: ${path.join(outDir, 'stage0-report.md')}`);
process.exit(nFail ? 1 : 0);
