/**
 * 0.62.0-quality の有料確認（12-08 に出す形 = アートディレクション OFF・art = null・STC-001@1.5.0）。
 * 12-07 の目視で問題が出た 3 画面だけを本番の指示文の組み立て（buildStitchPrompt・art null）と本番の generator で作り直し、
 * 本番が Stitch の後に通す処理（After の buildAfterHtml・validateCheck のルール層）と撮影（375・1280）で確かめる。
 *
 * 課金がある。ガード: PRESENT_ART_EVAL_PAID=1 と PRESENT_ART_EVAL_USER_OK=2026-12-07 が無ければ拒否（exit 2）。鍵は env STITCH_API_KEY を
 * 本番の createStitchGenerator へ渡すだけ（読まない・出さない・書かない）。上限: 3 画面・7 単位・¥350（見積が ¥350 を超えるなら呼ばない＝exit 3）。
 * 本番の費用の台帳（presentUsage）は通らない。作り直しは本番の generator がする 1 回だけ（ハーネスは再試行しない）。
 *
 * 使い方（リポジトリの直下・`cd functions && npm run build` の後）:
 *   node prototypes/present-art-eval/quality.mjs --dry-run       … 擬似の Stitch（ネットワークなし・費用 0）。S2-v2 に時刻の表・S2-v3 に [医院名] を混ぜて検査が落ちることを見る
 *   node prototypes/present-art-eval/quality.mjs --from-saved    … 保存済みの HTML から After・検査・撮影をやり直す（Stitch を呼ばない。今の functions/lib で After を作り直す）
 *   （課金の実行は run-quality.ps1 から）
 * 撮影: env PLAYWRIGHT_DIR（既存の playwright。依存は足さない）。無ければ見た目の項目は UNVERIFIED。
 * 出力: out/quality/（生の HTML・tailwind config・After・画像・quality.json。gitignore）と out/quality-report.md
 * 終了コード: 0 = 3 画面すべて PASS／1 = FAIL・UNVERIFIED・欠けあり／2 = 拒否／3 = 見積が上限超え／5 = --from-saved の元が無い
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { BRIEFS } from './briefs.mjs';
import { lib, paidGuard, parseArgs, outDirOf, costParams, stcInput, outlineTextOf, createUnitCap, esc, probeFirstView, fakeStitchFetch } from './common.mjs';
import { QUALITY_PLAN, QUALITY_CAP, QUALITY_USER_OK, qualityName, qualityEstimate, knownTextOf, textChecks, probeOverflow, probeHeadings, pngWidth, judge } from './quality-checks.mjs';

const args = parseArgs();
const dryRun = args.has('--dry-run');
const fromSaved = args.has('--from-saved');
const userOk = dryRun || fromSaved ? null : paidGuard('quality', QUALITY_USER_OK);
if (!dryRun && !fromSaved && !process.env.STITCH_API_KEY) {
  console.error('REFUSED: STITCH_API_KEY is not set (use run-quality.ps1).');
  process.exit(2);
}

const P = lib('present/prompts.js');
const T = lib('present/task.js');
const { buildAfterHtml } = lib('present/afterHtml.js');
const { createStitchGenerator } = lib('present/stitch.js');
const { createImageResizer } = lib('present/resize.js');
const { visibleTextOf } = lib('present/stitchHtml.js');
const { PRESENT_SIZE_LIMITS } = lib('ai/shared/presentContract.js');

const outDir = outDirOf(args);
const qDir = path.join(outDir, 'quality');
for (const d of ['html', 'config', 'after', 'shots']) fs.mkdirSync(path.join(qDir, d), { recursive: true });
const briefOf = (id) => BRIEFS.find((b) => b.id === id);
/** 12-08 に出す形の指示文（本番の task.ts runVariant と同じ入力の形・art は null。合成の題材） */
const prodInputOf = (j) => {
  const b = briefOf(j.subject);
  return stcInput(b, j.index, null, outlineTextOf(b));
};

// ---------------------------------------------------------------------------
// A. 生成（--from-saved では保存済みの quality.json を読む）
// ---------------------------------------------------------------------------
let meta;
let jobs;
if (fromSaved) {
  const f = path.join(qDir, 'quality.json');
  if (!fs.existsSync(f)) {
    console.error(`REFUSED: ${f} not found (run the paid check first).`);
    process.exit(5);
  }
  ({ jobs, ...meta } = JSON.parse(fs.readFileSync(f, 'utf8')));
  meta.recheckedAt = new Date().toISOString();
} else {
  const params = costParams();
  const jpyPerUnit = Math.ceil(params.stitchJpyPerScreen);
  const est = qualityEstimate(jpyPerUnit);
  if (!est.ok) {
    console.error(`REFUSED: cost estimate ¥${est.expectedJpy} exceeds the cap ¥${QUALITY_CAP.jpy}. Nothing was called.`);
    process.exit(3);
  }
  const cap = createUnitCap(QUALITY_CAP, jpyPerUnit);
  const events = [];
  const logger = { info: (m, f) => events.push({ m, f }), warn: (m, f) => events.push({ m, f, warn: true }), error: (m, f) => events.push({ m, f, error: true }) };
  // 送った指示文を記録する（generate_screen_from_text の本文の prompt だけ。ヘッダ＝鍵は見ない）
  const sent = [];
  const base = dryRun ? fakeStitchFetch({ extraBody: dryRunInjection }) : (url, init) => fetch(url, init);
  const recordingFetch = async (url, init) => {
    try {
      if (typeof url === 'string' && url.endsWith('/mcp') && typeof init?.body === 'string') {
        const b = JSON.parse(init.body);
        if (b?.method === 'tools/call' && b.params?.name === 'generate_screen_from_text') sent.push(String(b.params.arguments?.prompt ?? ''));
      }
    } catch {
      /* 記録できなくても呼び出しは変えない */
    }
    return base(url, init);
  };
  const gen = createStitchGenerator({
    apiKey: dryRun ? 'dry-run-not-a-key' : process.env.STITCH_API_KEY,
    costParams: params,
    logger,
    resizeImage: createImageResizer({ logger }),
    fetchImpl: recordingFetch,
    ...(dryRun ? { sleep: async () => {}, pollIntervalMs: 10 } : {}),
  });

  jobs = QUALITY_PLAN.map((x) => ({ ...x }));
  if (jobs.length > QUALITY_CAP.screens) throw new Error(`plan has ${jobs.length} screens`);
  let generateCalls = 0;
  const started = Date.now();
  for (const j of jobs) {
    const input = prodInputOf(j);
    const prompt = P.buildStitchPrompt(input);
    const b = briefOf(j.subject);
    j.promptChars = prompt.length;
    j.promptChecks = {
      noArtHeader: !prompt.includes(P.STC_ART_HEADER),
      sameAsNoArtKey: prompt === P.buildStitchPrompt(stcInput(b, j.index, undefined, outlineTextOf(b))),
      hasFactLines: P.STC_FACT_LINES.every((l) => prompt.includes(l)),
    };
    if (cap.maxUnits - cap.state.units < 2 || generateCalls >= QUALITY_CAP.screens) {
      Object.assign(j, { ok: false, code: 'harness-cap', units: 0, jpy: 0, durationMs: 0, skipped: true });
      console.log(`${qualityName(j)} skipped (cap)`);
      continue;
    }
    cap.startVariant();
    const sentBefore = sent.length;
    generateCalls++;
    const r = await gen.generate(input, { reserveUnit: cap.reserveUnit });
    const mine = sent.slice(sentBefore);
    j.sentPrompts = mine.length;
    j.sentEqualsBuilder = mine.length > 0 && mine.every((s) => s === prompt);
    Object.assign(j, { ok: r.ok, code: r.ok ? null : r.code, units: r.units, jpy: r.units * jpyPerUnit, durationMs: r.durationMs });
    if (r.ok) {
      const name = qualityName(j);
      j.htmlBytes = r.screen.html ? Buffer.byteLength(r.screen.html, 'utf8') : 0;
      j.htmlWithinLimit = j.htmlBytes > 0 && j.htmlBytes <= PRESENT_SIZE_LIMITS.variantHtmlBytes;
      if (r.screen.html) fs.writeFileSync(path.join(qDir, 'html', `${name}.html`), r.screen.html, 'utf8');
      fs.writeFileSync(path.join(qDir, 'config', `${name}.json`), JSON.stringify(r.screen.tailwindConfig ?? null), 'utf8');
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[r.screen.screenshot?.mime] ?? 'bin';
      if (r.screen.screenshot) {
        fs.writeFileSync(path.join(qDir, 'shots', `${name}-stitch.${ext}`), r.screen.screenshot.bytes);
        j.stitchShot = `shots/${name}-stitch.${ext}`;
      }
      j.generatorVisibleText = r.screen.visibleText;
    }
    console.log(`${qualityName(j)} ${r.ok ? 'ok' : r.code} units=${r.units} ${r.durationMs}ms`);
  }
  meta = {
    kind: 'quality',
    dryRun,
    userOk,
    generatedAt: new Date().toISOString(),
    wallMs: Date.now() - started,
    promptVersions: P.PRESENT_PROMPT_VERSIONS,
    art: null,
    cap: { ...QUALITY_CAP, maxUnits: cap.maxUnits, jpyPerUnit, estimateJpy: est.expectedJpy },
    usage: { units: cap.state.units, jpy: cap.state.units * jpyPerUnit, refused: cap.state.refused, generateCalls },
    regenerations: events.filter((e) => e.m === 'present stitch regenerate').length,
  };
}

// ---------------------------------------------------------------------------
// B. 本番が Stitch の後に通す処理（After・見える文字・validateCheck のルール層）。--from-saved でも今の lib で作り直す
// ---------------------------------------------------------------------------
for (const j of jobs.filter((x) => x.ok)) {
  const name = qualityName(j);
  const b = briefOf(j.subject);
  const htmlFile = path.join(qDir, 'html', `${name}.html`);
  const html = fs.existsSync(htmlFile) ? fs.readFileSync(htmlFile, 'utf8') : null;
  const cfgFile = path.join(qDir, 'config', `${name}.json`);
  const cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : null;
  j.after = null;
  j.afterStatus = null;
  if (html) {
    try {
      // task.ts afterHtmlFor と同じ（Before の画像は無い＝合成の題材・compileCss は本番も既定）
      const a = await buildAfterHtml(html, cfg, null, T.presentAfterBuildOptions(j.index, b.brief));
      j.afterStatus = a.status;
      if (a.html) {
        fs.writeFileSync(path.join(qDir, 'after', `${name}.html`), a.html, 'utf8');
        j.after = `after/${name}.html`;
      }
    } catch (e) {
      j.afterStatus = `error:${e?.name ?? 'Error'}`;
    }
  }
  // 本番の見える文字（stitch.ts: sanitize 済みの HTML の visibleTextOf）。生成時の値と一致するかも残す
  const visible = html ? visibleTextOf(html) : j.generatorVisibleText ?? '';
  if (j.generatorVisibleText !== undefined) j.visibleMatchesGenerator = visible === j.generatorVisibleText;
  j.text = visible ? textChecks(visible, knownTextOf(outlineTextOf(b), b.brief)) : null;
}

// ---------------------------------------------------------------------------
// C. 撮影（375・1280。PLAYWRIGHT_DIR が無ければ UNVERIFIED）
// ---------------------------------------------------------------------------
const pwDir = process.env.PLAYWRIGHT_DIR;
meta.shots = { tool: pwDir ? 'playwright' : null, widths: [375, 1280] };
if (pwDir) {
  const { chromium } = createRequire(import.meta.url)(path.resolve(pwDir));
  const browser = await chromium.launch();
  try {
    for (const j of jobs.filter((x) => x.ok && x.after)) {
      const html = fs.readFileSync(path.join(qDir, j.after), 'utf8');
      j.shots = {};
      for (const [w, h] of [[375, 812], [1280, 800]]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        try {
          await page.setContent(html, { waitUntil: 'load', timeout: 60_000 });
          await page.waitForTimeout(1_500);
          const file = `shots/${qualityName(j)}-${w}.png`;
          const buf = await page.screenshot({ path: path.join(qDir, file), fullPage: true });
          const overflow = await page.evaluate(probeOverflow);
          // 人の操作に近い横のホイール（overflow-x:clip / hidden なら動かない）
          await page.mouse.move(Math.floor(w / 2), 400);
          await page.mouse.wheel(600, 0);
          await page.waitForTimeout(300);
          const wheelScrollX = await page.evaluate(() => scrollX);
          await page.evaluate(() => scrollTo(0, 0));
          const { lowContrastTexts } = await page.evaluate(probeFirstView);
          const headings = await page.evaluate(probeHeadings);
          j.shots[w] = { file, pngWidth: pngWidth(buf), overflow, wheelScrollX, lowContrastTexts, headings };
        } catch (e) {
          j.shots[w] = { error: e?.name ?? 'Error' };
        } finally {
          await ctx.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// D. 合否と報告
// ---------------------------------------------------------------------------
for (const j of jobs) j.verdict = j.ok ? judge(j.text, j.shots ?? null) : { status: 'FAIL', items: [] };
fs.writeFileSync(path.join(qDir, 'quality.json'), JSON.stringify({ ...meta, jobs }, null, 2), 'utf8');

const md = [];
md.push(`# 0.62.0-quality 有料確認（12-08 の形: art = null・${meta.promptVersions?.stitch}）${meta.dryRun ? '— DRY RUN（擬似の Stitch・費用 0・評価に使わない）' : ''}`, '');
md.push(`- 生成: ${meta.generatedAt}${meta.recheckedAt ? `（--from-saved で検査し直し ${meta.recheckedAt}）` : ''}${meta.userOk ? `・ユーザーの OK: ${meta.userOk}` : ''}・壁時計 ${Math.round((meta.wallMs ?? 0) / 1000)} s`);
md.push(`- 費用: ${meta.usage.units} 単位 × ¥${meta.cap.jpyPerUnit} = **¥${meta.usage.jpy}**（見積 ¥${meta.cap.estimateJpy}・上限 ${meta.cap.maxUnits} 単位・¥${QUALITY_CAP.jpy}・1 画面 ${QUALITY_CAP.unitsPerVariant} 単位まで・generate ${meta.usage.generateCalls} 回）。作り直し ${meta.regenerations} 回。本番の台帳（presentUsage）は通っていない`);
md.push(`- 撮影: ${meta.shots.tool ? 'Playwright（After の HTML。375×812・1280×800・fullPage・reducedMotion=reduce・1.5 s 待ち）' : '**UNVERIFIED**（PLAYWRIGHT_DIR なし。見た目の項目は UNVERIFIED）'}`);
md.push('- 文字の検査: 本番の `validateCheck` のルール層（Claude の指摘は空で渡す＝Claude の部分は確かめていない）。knownText は task.ts と同じ式（合成の題材・回答なし）');
md.push('- 低コントラスト: stage2 と同じ測り（`probeFirstView`。ページ全体の文字で地との比 < 1.5）', '');
md.push('## 指示文（12-08 の形か）', '', '| 画面 | 字数 | Art 節なし | art キー無しと同一 | 1.5.0 の事実の 2 行 | 送った文 = 本番の組み立て |', '|---|---|---|---|---|---|');
const yn = (x) => (x === undefined ? '-' : x ? 'はい' : '**いいえ**');
for (const j of jobs) md.push(`| ${qualityName(j)} | ${j.promptChars ?? '-'} | ${yn(j.promptChecks?.noArtHeader)} | ${yn(j.promptChecks?.sameAsNoArtKey)} | ${yn(j.promptChecks?.hasFactLines)} | ${j.sentPrompts === undefined ? '-' : `${yn(j.sentEqualsBuilder)}（${j.sentPrompts} 回）`} |`);
md.push('', '## 合否（事前に固定。[n=1] / 画面。Stitch は非決定なので「この 3 本で出なかった」まで）', '');
md.push('| 画面 | 何を見る | 生成 | After | 総合 |', '|---|---|---|---|---|');
for (const j of jobs) md.push(`| ${qualityName(j)} | ${esc(j.why)} | ${j.ok ? `ok（${j.units} 単位・${j.durationMs} ms）` : j.code} | ${j.afterStatus ?? '-'} | **${j.verdict.status}** |`);
for (const j of jobs.filter((x) => x.ok)) {
  md.push('', `### ${qualityName(j)}`, '', '| # | 確認 | 結果 | 詳細 |', '|---|---|---|---|');
  for (const it of j.verdict.items) md.push(`| ${it.id} | ${esc(it.title)} | ${it.status} | ${esc(it.detail)} |`);
  if (j.text) md.push('', `- 参考（合否に数えない）: 数字 ${esc(j.text.numbers.join(', ') || 'なし')}／連絡先の印 ${esc(j.text.contactMarks.join(' ') || 'なし')}／その他の [ ] ${esc(j.text.otherBrackets.join(' ') || 'なし')}／見える文字 ${j.text.visibleChars} 字${j.visibleMatchesGenerator === false ? '／**生成時の見える文字と不一致**' : ''}${j.htmlWithinLimit === false ? '／**HTML が保存の上限を超える（本番では null）**' : ''}`);
  for (const w of [375, 1280]) {
    const s = j.shots?.[w];
    if (!s || s.error) continue;
    const multi = s.headings.filter((h) => h.lines.length > 1).map((h) => `${h.tag}: ${h.lines.join(' / ')}`);
    if (multi.length) md.push(`- ${w}px 2 行以上の見出し（目視用）: ${esc(multi.slice(0, 8).join('｜'))}`);
    md.push(`- ${w}px 撮影: \`out/quality/${s.file}\``);
  }
}
md.push('', '## メモ', '', '- 生の出力（HTML・config・After・画像・quality.json）は `out/quality/`（gitignore）。合成の題材だけ', '- `--from-saved` は保存済みの HTML から今の functions/lib で After を作り直してから検査・撮影する（Stitch を呼ばない）', '');
const reportName = 'quality-report.md';
fs.writeFileSync(path.join(outDir, reportName), md.join('\n'), 'utf8');
for (const j of jobs) console.log(`${j.verdict.status.padEnd(10)} ${qualityName(j)} ${j.verdict.items.filter((x) => x.status !== 'PASS').map((x) => `${x.id}:${x.status}`).join(' ')}`);
console.log(`quality ${meta.dryRun ? '(dry run) ' : ''}units ${meta.usage.units}・¥${meta.usage.jpy}・shots ${meta.shots.tool ?? 'UNVERIFIED'}`);
console.log(`report: ${path.join(outDir, reportName)}`);
process.exit(jobs.every((j) => j.verdict.status === 'PASS') ? 0 : 1);

/** dry run だけ: 検査が落ちることを見るため、S2 の 2 画面に作った事実を混ぜる（n は擬似の画面の番号 1〜3） */
function dryRunInjection(_prompt, n) {
  if (n === 1) return '<section class="p-10"><p>本文は[医院名]がお届けします。</p></section>';
  if (n === 2) return '<section class="p-10"><table><tr><th>診療時間</th><th>月</th><th>火</th><th>水</th><th>木</th><th>金</th></tr><tr><td>9:00-12:30</td><td>○</td><td>○</td><td>○</td><td>○</td><td>○</td></tr></table></section>';
  return '';
}
