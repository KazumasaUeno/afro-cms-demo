/**
 * 0.61.0 評価 段階 2（Stitch で並べて比べる）— PLAN_0.61.0_ART_DIRECTION §11.3・§13 #2。
 * [DECISION 12-05 ユーザー: 2 案ずつ] 3 題材 × 2 腕（0.60.0 = art null＝STC@1.3.0 と同じ文／0.61.0 = art あり）× 2 案 = 12 画面。
 * 案の組: S1 {案1,案2}・S2 {案2,案3}・S3 {案1,案3}（役割が 2 回ずつ出る）。ディレクションは段階 1 の各題材の 1 回目（新しい Claude の呼び出しはしない）。
 *
 * 課金がある。ガード: PRESENT_ART_EVAL_PAID=1 と PRESENT_ART_EVAL_USER_OK=<OK の日付> が無ければ拒否（exit 2）。鍵: env STITCH_API_KEY を本番の
 * createStitchGenerator へ渡すだけ（読まない・出さない）。本番の費用の台帳（presentUsage）は通らない（§11.3 r1 M6）ので、上限はハーネスが持つ:
 * 12 画面・36 単位・¥1,800（1 単位 = PRESENT_STITCH_JPY_PER_SCREEN 円）。1 案あたり 6 単位まで。作り直しは本番の generator がする 1 回だけ（ハーネスは再試行しない）。
 * 段階 1 の前提: out/stage1.json があり、機械で判定できる基準が PASS（--ignore-stage1 で外せるが、報告に残す）。
 *
 * 使い方（リポジトリの直下・`cd functions && npm run build` の後）:
 *   node prototypes/present-art-eval/stage2.mjs --dry-run       … 擬似の Stitch（fetch の偽物・ネットワークなし・費用 0）。出力は out/dry-run/
 *   node prototypes/present-art-eval/stage2.mjs --shots-only    … 保存済みの HTML から撮影・盲検のページ・報告だけ作り直す（Stitch を呼ばない）
 *   （課金の実行は run-paid.ps1 から）
 * 撮影: env PLAYWRIGHT_DIR（既存の playwright の場所。依存は足さない）。無ければ撮影は UNVERIFIED（Stitch のスクリーンショットだけで盲検のページを作る）。
 * 出力: out/stage2/（生の HTML・画像・blind.html・blind-key.json。gitignore）と out/stage2-report.md
 * 終了コード: 0 = 12 画面すべて ok／1 = 欠けあり／2 = 拒否／5 = 段階 1 の前提が無い
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { BRIEFS } from './briefs.mjs';
import { STAGE2_CAP, STAGE2_PLAN, ARMS, lib, paidGuard, parseArgs, outDirOf, costParams, stcInput, outlineTextOf, createUnitCap, esc, htmlEsc } from './common.mjs';

const args = parseArgs();
const dryRun = args.has('--dry-run');
const shotsOnly = args.has('--shots-only');
const ignoreStage1 = args.has('--ignore-stage1');
const userOk = dryRun || shotsOnly ? null : paidGuard(2);
if (!dryRun && !shotsOnly && !process.env.STITCH_API_KEY) {
  console.error('REFUSED: STITCH_API_KEY is not set (use run-paid.ps1).');
  process.exit(2);
}

const P = lib('present/prompts.js');
const T = lib('present/task.js');
const { buildAfterHtml } = lib('present/afterHtml.js');
const { createStitchGenerator } = lib('present/stitch.js');
const { createImageResizer } = lib('present/resize.js');
const { notableNumbersIn } = lib('present/claude.js');
const { mockScreenshotPng } = lib('present/mock.js');

const params = costParams();
const jpyPerUnit = Math.ceil(params.stitchJpyPerScreen);
const outDir = outDirOf(args);
const s2Dir = path.join(outDir, 'stage2');
for (const d of ['html', 'after', 'shots', 'blind']) fs.mkdirSync(path.join(s2Dir, d), { recursive: true });
const notes = [];
const briefOf = (id) => BRIEFS.find((b) => b.id === id);
const nameOf = (j) => `${j.subject}-v${j.index + 1}-${j.arm}`;

// ---------------------------------------------------------------------------
// A. 生成（--shots-only では保存済みの stage2.json を読む）
// ---------------------------------------------------------------------------
let meta;
let jobs;
if (shotsOnly) {
  const f = path.join(s2Dir, 'stage2.json');
  if (!fs.existsSync(f)) {
    console.error(`REFUSED: ${f} not found (run stage 2 first).`);
    process.exit(5);
  }
  ({ jobs, ...meta } = JSON.parse(fs.readFileSync(f, 'utf8')));
  meta.shotsRerunAt = new Date().toISOString();
  notes.push(...(meta.notes ?? []).filter((x) => !x.startsWith('撮影は未実施')));
  meta.notes = notes;
} else {
  // 段階 1 の前提
  const s1File = path.resolve(args.val('--stage1') ?? path.join(outDir, 'stage1.json'));
  if (!fs.existsSync(s1File)) {
    console.error(`REFUSED: stage 1 result not found: ${s1File}`);
    process.exit(5);
  }
  const s1 = JSON.parse(fs.readFileSync(s1File, 'utf8'));
  if (s1.dryRun && !dryRun) {
    console.error('REFUSED: stage1.json is a dry-run result; a paid stage 2 needs a real stage 1.');
    process.exit(5);
  }
  if (!s1.mechanicalPass) {
    if (!ignoreStage1) {
      console.error('REFUSED: stage 1 mechanical criteria did not pass (see stage1-report.md). Use --ignore-stage1 only on an explicit decision.');
      process.exit(5);
    }
    notes.push('**--ignore-stage1**: 段階 1 の機械の基準が PASS でないまま実行した（明示の判断）');
    console.warn('WARNING: --ignore-stage1 given; stage 1 mechanical criteria did not pass. Logged in the report.');
  }
  const artOf = {};
  for (const { id } of STAGE2_PLAN) {
    const first = s1.runs.find((r) => r.subject === id && r.run === 1);
    const use = first?.ok ? first : s1.runs.find((r) => r.subject === id && r.ok);
    if (!use) {
      console.error(`REFUSED: stage 1 has no successful direction for ${id}.`);
      process.exit(5);
    }
    if (use !== first) notes.push(`${id}: 段階 1 の 1 回目が失敗のため ${use.run} 回目のディレクションを使った`);
    artOf[id] = { run: use.run, variants: use.variants };
  }

  // 本番の generator（dry run は fetch の偽物）。上限は reserveUnit で持つ
  const cap = createUnitCap(STAGE2_CAP, jpyPerUnit);
  const events = [];
  const logger = { info: (m, f) => events.push({ m, f }), warn: (m, f) => events.push({ m, f, warn: true }), error: (m, f) => events.push({ m, f, error: true }) };
  const gen = createStitchGenerator({
    apiKey: dryRun ? 'dry-run-not-a-key' : process.env.STITCH_API_KEY,
    costParams: params,
    logger,
    resizeImage: createImageResizer({ logger }),
    ...(dryRun ? { fetchImpl: fakeStitchFetch(), sleep: async () => {}, pollIntervalMs: 10 } : {}),
  });

  jobs = [];
  let k = 0;
  for (const { id, variants } of STAGE2_PLAN)
    for (const index of variants) {
      // 腕の順を交互にする（時間帯の偏りを片方の腕に寄せない）
      const arms = k++ % 2 === 0 ? ARMS : [...ARMS].reverse();
      for (const arm of arms) jobs.push({ subject: id, index, arm });
    }
  if (jobs.length !== STAGE2_CAP.screens) throw new Error(`plan has ${jobs.length} screens`);

  const started = Date.now();
  for (const j of jobs) {
    const b = briefOf(j.subject);
    const art = j.arm === '0.61.0' ? artOf[j.subject].variants[j.index] : null;
    const input = stcInput(b, j.index, art, outlineTextOf(b));
    const prompt = P.buildStitchPrompt(input);
    j.promptChars = prompt.length;
    j.hasArtHeader = prompt.includes(P.STC_ART_HEADER);
    j.identicalTo130 = art === null ? prompt === P.buildStitchPrompt(stcInput(b, j.index, undefined, outlineTextOf(b))) : null;
    j.artRun = art ? artOf[j.subject].run : null;
    if (cap.maxUnits - cap.state.units < 2) {
      // create_project と generate の 2 単位が残っていなければ呼ばない（片方だけ払って何も得ない呼び方をしない）
      Object.assign(j, { ok: false, code: 'harness-cap', units: 0, jpy: 0, durationMs: 0, skipped: true });
      console.log(`${nameOf(j)} skipped (cap)`);
      continue;
    }
    cap.startVariant();
    const r = await gen.generate(input, { reserveUnit: cap.reserveUnit });
    Object.assign(j, { ok: r.ok, code: r.ok ? null : r.code, units: r.units, jpy: r.units * jpyPerUnit, durationMs: r.durationMs, sent: r.ok ? true : r.sent });
    if (r.ok) {
      const base = nameOf(j);
      if (r.screen.html) fs.writeFileSync(path.join(s2Dir, 'html', `${base}.html`), r.screen.html, 'utf8');
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[r.screen.screenshot.mime] ?? 'bin';
      fs.writeFileSync(path.join(s2Dir, 'shots', `${base}-stitch.${ext}`), r.screen.screenshot.bytes);
      j.stitchShot = `shots/${base}-stitch.${ext}`;
      j.htmlBytes = r.screen.html ? r.screen.html.length : 0;
      // After の後処理（本番の buildAfterHtml・presentAfterBuildOptions。Before の画像は無い＝合成の題材）
      try {
        const a = await buildAfterHtml(r.screen.html, r.screen.tailwindConfig ?? null, null, T.presentAfterBuildOptions(j.index, b.brief));
        j.afterStatus = a.status;
        if (a.html) {
          fs.writeFileSync(path.join(s2Dir, 'after', `${base}.html`), a.html, 'utf8');
          j.after = `after/${base}.html`;
        }
      } catch (e) {
        j.afterStatus = `error:${e?.name ?? 'Error'}`;
      }
      // 致命的な失敗のヒント（作った数字: 入力に無い目立つ数字）
      const known = [outlineTextOf(b), JSON.stringify(b.brief)].join('\n');
      j.unknownNumbers = notableNumbersIn(r.screen.visibleText).filter((n) => !known.includes(n));
    }
    console.log(`${nameOf(j)} ${r.ok ? 'ok' : r.code} units=${r.units} ${r.durationMs}ms`);
  }
  meta = {
    stage: 2,
    dryRun,
    userOk,
    generatedAt: new Date().toISOString(),
    wallMs: Date.now() - started,
    promptVersions: P.PRESENT_PROMPT_VERSIONS,
    cap: { ...STAGE2_CAP, maxUnits: cap.maxUnits, jpyPerUnit },
    usage: { units: cap.state.units, jpy: cap.state.units * jpyPerUnit, refused: cap.state.refused },
    stage1: { file: path.basename(s1File), mechanicalPass: !!s1.mechanicalPass, ignored: !s1.mechanicalPass && ignoreStage1, artRuns: Object.fromEntries(Object.entries(artOf).map(([k2, v]) => [k2, v.run])) },
    notes,
    regenerations: events.filter((e) => e.m === 'present stitch regenerate').length,
  };
}

// ---------------------------------------------------------------------------
// B. 撮影（1280・375。PLAYWRIGHT_DIR が無ければ UNVERIFIED）
// ---------------------------------------------------------------------------
const pwDir = process.env.PLAYWRIGHT_DIR;
meta.shots = { tool: pwDir ? 'playwright' : null, widths: [1280, 375] };
if (pwDir) {
  const { chromium } = createRequire(import.meta.url)(path.resolve(pwDir));
  const browser = await chromium.launch();
  try {
    for (const j of jobs.filter((x) => x.ok)) {
      const src = j.after ?? (fs.existsSync(path.join(s2Dir, 'html', `${nameOf(j)}.html`)) ? `html/${nameOf(j)}.html` : null);
      if (!src) continue;
      const html = fs.readFileSync(path.join(s2Dir, src), 'utf8');
      j.shots = {};
      j.probe = {};
      for (const [w, h] of [[1280, 800], [375, 812]]) {
        // 動きは reduce（スクロールで出る中身も写す。両方の腕に同じ条件）
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        try {
          await page.setContent(html, { waitUntil: 'load', timeout: 60_000 });
          await page.waitForTimeout(1_500);
          const file = `shots/${nameOf(j)}-${w}.png`;
          await page.screenshot({ path: path.join(s2Dir, file), fullPage: true });
          j.shots[w] = file;
          j.probe[w] = await page.evaluate(probeFirstView);
        } catch (e) {
          j.shots[w] = null;
          j.probe[w] = { error: e?.name ?? 'Error' };
        } finally {
          await ctx.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
} else {
  notes.push('撮影は未実施（PLAYWRIGHT_DIR が無い）。盲検のページは Stitch のスクリーンショットで作った。`--shots-only` で撮り直せる');
}

/** ファーストビューの CTA の数と、読めない文字（地と文字のコントラスト < 1.5）の数（ページの中で動く） */
function probeFirstView() {
  const vh = innerHeight;
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const ctas = [...document.querySelectorAll('a,button')].filter((e) => vis(e) && e.getBoundingClientRect().top < vh && e.textContent.trim() !== '').length;
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255), v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  let low = 0;
  for (const el of document.body.querySelectorAll('*')) {
    if (!vis(el) || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '')) continue;
    let bg = null;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const ecs = getComputedStyle(e);
      if (ecs.backgroundImage !== 'none') break;
      const c = rgb(ecs.backgroundColor);
      if (c.length >= 3 && (c[3] === undefined || c[3] > 0.9)) {
        bg = c;
        break;
      }
    }
    if (!bg) continue;
    const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
    if ((a + 0.05) / (b + 0.05) < 1.5) low++;
  }
  return { ctasInFirstView: ctas, lowContrastTexts: low };
}

// ---------------------------------------------------------------------------
// C. 盲検のページ（6 組・左右ランダム・腕を伏せる。答えは別のファイル）と 2 案の比較のページ（腕つき・盲検の後に見る）
// ---------------------------------------------------------------------------
for (const f of fs.readdirSync(path.join(s2Dir, 'blind'))) fs.rmSync(path.join(s2Dir, 'blind', f));
const imgOf = (j, w) => j.shots?.[w] ?? (w === 1280 ? j.stitchShot : null);
const pairs = [];
for (const { id, variants } of STAGE2_PLAN)
  for (const index of variants) {
    const a = jobs.find((x) => x.subject === id && x.index === index && x.arm === '0.60.0');
    const b = jobs.find((x) => x.subject === id && x.index === index && x.arm === '0.61.0');
    pairs.push({ subject: id, index, ok: !!(a?.ok && b?.ok), a, b });
  }
const key = { note: 'Answer key for blind.html. Do not open before voting.', generatedAt: new Date().toISOString(), pairs: [] };
const cards = [];
pairs.forEach((p, n) => {
  const no = n + 1;
  if (!p.ok) {
    key.pairs.push({ pair: no, subject: p.subject, variant: p.index + 1, incomplete: true });
    cards.push(`<section><h2>組 ${no}（題材 ${p.subject}・案${p.index + 1}）</h2><p>この組は画面が揃わなかった（比較しない）。</p></section>`);
    return;
  }
  const leftIsNew = randomInt(2) === 1;
  const side = { A: leftIsNew ? p.b : p.a, B: leftIsNew ? p.a : p.b };
  key.pairs.push({ pair: no, subject: p.subject, variant: p.index + 1, A: side.A.arm, B: side.B.arm });
  const col = (label) => {
    const imgs = [1280, 375]
      .map((w) => {
        const src = imgOf(side[label], w);
        if (!src) return '';
        const dst = `blind/p${no}-${label}-${w}${path.extname(src)}`;
        fs.copyFileSync(path.join(s2Dir, src), path.join(s2Dir, dst));
        return `<figure class="w${w}"><img src="${dst}" alt="組${no} ${label} ${w}px" loading="lazy"><figcaption>${w}px</figcaption></figure>`;
      })
      .join('');
    return `<div class="col"><h3>${label}</h3>${imgs}</div>`;
  };
  cards.push(
    `<section data-pair="${no}"><h2>組 ${no}（題材 ${p.subject}・案${p.index + 1}）</h2><div class="row">${col('A')}${col('B')}</div>` +
      `<fieldset><legend>どちらが良いか</legend><label><input type="radio" name="p${no}" value="A"> A</label> <label><input type="radio" name="p${no}" value="B"> B</label>` +
      ` <label>理由の観点の番号（1・2・3）<input type="text" name="r${no}" size="12"></label></fieldset></section>`,
  );
});
fs.writeFileSync(path.join(s2Dir, 'blind-key.json'), JSON.stringify(key, null, 2), 'utf8');
const blindHtml = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>盲検の比較（6 組）</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;max-width:1400px}section{border-top:1px solid #ccc;padding:16px 0}.row{display:flex;gap:16px}.col{flex:1;min-width:0}
figure{margin:0 0 8px}img{border:1px solid #ddd;display:block}.w1280 img{width:100%}.w375 img{width:220px}fieldset{margin-top:8px}pre{background:#f4f4f4;padding:8px;white-space:pre-wrap}</style></head><body>
<h1>盲検の比較（6 組）</h1>
<p>各組の A と B は同じ題材・同じ案の番号です。どちらが新しいかは伏せてあり、左右はランダムです。答えは別のファイル（blind-key.json）にあります。投票が終わるまで開かないでください。</p>
<ol><li>ファーストビューに焦点が 1 つ・主な CTA が 1 つ（375 px と 1280 px の両方）</li><li>（この組では見ない。2 案の違いは別のページ）</li><li>日本語の組版が崩れていない（助詞だけが行末/行頭に残らない・本文は左揃え・作った数字が無い）</li></ol>
${cards.join('\n')}
<p><button type="button" onclick="out.textContent=JSON.stringify([...document.querySelectorAll('section[data-pair]')].map(s=>{const n=s.dataset.pair;const c=s.querySelector('input[name=p'+n+']:checked');return{pair:+n,choice:c?c.value:null,reasons:s.querySelector('input[name=r'+n+']').value}}),null,1)">結果を表示（コピーして返す）</button></p><pre id="out"></pre>
</body></html>`;
fs.writeFileSync(path.join(s2Dir, 'blind.html'), blindHtml, 'utf8');

// 2 案の違い（腕つき。盲検の後に見る）: 題材 × 腕ごとに 2 案を並べる
const vrows = [];
for (const { id, variants } of STAGE2_PLAN)
  for (const arm of ARMS) {
    const js = variants.map((index) => jobs.find((x) => x.subject === id && x.index === index && x.arm === arm));
    vrows.push(
      `<section><h2>${id}・${arm}・案${variants.map((i) => i + 1).join(' と 案')}</h2><div class="row">${js
        .map((j) => `<div class="col"><h3>案${j.index + 1}</h3>${j.ok && imgOf(j, 1280) ? `<img src="${imgOf(j, 1280)}" alt="">` : '<p>画面なし</p>'}</div>`)
        .join('')}</div></section>`,
    );
  }
fs.writeFileSync(
  path.join(s2Dir, 'variants.html'),
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>2 案の違い（盲検の後に見る）</title><style>body{font-family:system-ui,sans-serif;margin:24px}.row{display:flex;gap:16px}.col{flex:1}img{width:100%;border:1px solid #ddd}</style></head><body><h1>2 案の違い（腕つき。盲検の投票の後に見る）</h1><p>題材ごとに、サムネイルの大きさで 5 つの軸（hero の型・文字の大きさの比・色の使い方・写真の扱い・セクションのリズム）のうちいくつで違って見えるかを数える。</p>${vrows.join('\n')}</body></html>`,
  'utf8',
);

// ---------------------------------------------------------------------------
// D. 報告
// ---------------------------------------------------------------------------
fs.writeFileSync(path.join(s2Dir, 'stage2.json'), JSON.stringify({ ...meta, jobs }, null, 2), 'utf8');
const okN = jobs.filter((j) => j.ok).length;
const newOnes = jobs.filter((j) => j.arm === '0.61.0');
const mech = [];
const m = (id, title, ok, detail) => mech.push({ id, title, status: ok ? 'PASS' : 'FAIL', detail });
m('M1', '0.60.0 の腕の指示文 = art なしの STC（1.3.0 と同じ文）・Art direction 節なし', jobs.filter((j) => j.arm === '0.60.0').every((j) => j.identicalTo130 && !j.hasArtHeader), '6 本');
m('M2', '0.61.0 の腕の指示文に Art direction 節がある', newOnes.every((j) => j.hasArtHeader), '6 本');
m('M3', `上限内（${meta.cap.maxUnits} 単位・¥${STAGE2_CAP.jpy}）`, meta.usage.units <= meta.cap.maxUnits, `使った ${meta.usage.units} 単位・¥${meta.usage.jpy}・拒否 ${meta.usage.refused}`);
m('M4', '12 画面すべて ok', okN === STAGE2_CAP.screens, `${okN}/${STAGE2_CAP.screens}`);
const md = [];
md.push(`# 0.61.0 アートディレクション 評価 段階 2（Stitch 2 案ずつ）${meta.dryRun ? '— DRY RUN（擬似の Stitch・費用 0・結果は評価に使わない）' : ''}`, '');
md.push(`- 生成: ${meta.generatedAt}${meta.shotsRerunAt ? `（撮影・ページの作り直し ${meta.shotsRerunAt}）` : ''}${meta.userOk ? `・ユーザーの OK: ${meta.userOk}` : ''}・壁時計 ${Math.round((meta.wallMs ?? 0) / 1000)} s`);
md.push(`- [DECISION 12-05 ユーザー: 2 案ずつ] 3 題材 × 2 腕 × 2 案 = 12 画面。S1 {案1,案2}・S2 {案2,案3}・S3 {案1,案3}。ディレクションは段階 1 の回 ${JSON.stringify(meta.stage1.artRuns)}`);
md.push(`- 段階 1 の前提: ${meta.stage1.mechanicalPass ? 'PASS' : meta.stage1.ignored ? '**FAIL のまま --ignore-stage1 で実行**' : 'FAIL'}`);
md.push(`- 費用: ${meta.usage.units} 単位 × ¥${meta.cap.jpyPerUnit} = **¥${meta.usage.jpy}**（上限 ${meta.cap.maxUnits} 単位・¥${STAGE2_CAP.jpy}・1 案 ${STAGE2_CAP.unitsPerVariant} 単位まで）。作り直し（本番の generator の not-design）${meta.regenerations} 回。本番の台帳（presentUsage）は通っていない（計上するかはユーザー判断。§13 #10）`);
md.push(`- 撮影: ${meta.shots.tool ? 'Playwright（After の HTML。1280×800・375×812・fullPage・reducedMotion=reduce・1.5 s 待ち）' : '**UNVERIFIED**（PLAYWRIGHT_DIR なし）'}`);
for (const n of meta.notes ?? []) md.push(`- ${n}`);
md.push('', '## 機械の確認', '', '| # | 確認 | 結果 | 詳細 |', '|---|---|---|---|');
for (const c of mech) md.push(`| ${c.id} | ${c.title} | ${c.status} | ${esc(c.detail)} |`);
md.push('', '## 画面ごと（[n=1] / 腕 × 題材 × 案）', '', '| 画面 | 結果 | 単位 | 円 | 生成 ms | 指示文の字数 | Art 節 | After | 撮影 |', '|---|---|---|---|---|---|---|---|---|');
for (const j of jobs)
  md.push(`| ${nameOf(j)} | ${j.ok ? 'ok' : j.code} | ${j.units} | ${j.jpy} | ${j.durationMs} | ${j.promptChars} | ${j.hasArtHeader ? 'あり' : 'なし'} | ${j.afterStatus ?? '-'} | ${j.shots ? Object.values(j.shots).filter(Boolean).length + '/2' : '-'} |`);
const tAvg = (arm) => {
  const xs = jobs.filter((j) => j.ok && j.arm === arm).map((j) => j.durationMs);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
};
md.push('', `生成時間の平均: 0.60.0 ${tAvg('0.60.0')} ms・0.61.0 ${tAvg('0.61.0')} ms（§13 #7。各 n=6 以下。傾向まで）`);
md.push('', '## 合否（§11.3。事前に固定。人が埋める）', '', '| 観点 | 合格 | 結果 |', '|---|---|---|');
md.push('| 盲検の好み（`stage2/blind.html`・答えは `stage2/blind-key.json`） | 0.61.0 が 6 組中 **4 組以上**（評価者 2 名なら 12 票中 **8 票以上**）。傾向まで | 未（評価者の投票待ち） |');
md.push('| 致命的な失敗（0.61.0 の 6 画面） | **0 件**。1 件でもあれば盲検によらずフラグ false で出す | 未（下の表で目視） |');
md.push('| 2 案の違い（`stage2/variants.html`） | 題材ごとに 0.61.0 の 2 案が 5 軸のうち 3 つ以上で違って見える（2 案ずつなので一部だけの確認。3 案の違いは段階 1 の K3 で代える） | 未（目視） |');
md.push('', '### 致命的な失敗のチェック表（0.61.0 の 6 画面。機械の値はヒント）', '', '| 画面 | 入力に無い目立つ数字（ヒント） | 1280 の FV の CTA 数 | 375 の FV の CTA 数 | 低コントラストの文字（1280） | 捏造 | CTA 消失 | 読めない | 案1 が今のサイトに似ない（案1 のみ・ユーザー） |', '|---|---|---|---|---|---|---|---|---|');
for (const j of newOnes)
  md.push(
    `| ${nameOf(j)} | ${j.ok ? esc((j.unknownNumbers ?? []).join(', ') || 'なし') : '-'} | ${j.probe?.[1280]?.ctasInFirstView ?? '-'} | ${j.probe?.[375]?.ctasInFirstView ?? '-'} | ${j.probe?.[1280]?.lowContrastTexts ?? '-'} | [ ] | [ ] | [ ] | ${j.index === 0 ? '[ ]' : '対象外'} |`,
  );
md.push('', '### 2 案の違いのチェック表（0.61.0。5 軸のうち違って見える数）', '', '| 題材 | 案 | hero | 文字の比 | 色 | 写真 | リズム | 違う数 ≥ 3 |', '|---|---|---|---|---|---|---|---|');
for (const { id, variants } of STAGE2_PLAN) md.push(`| ${id} | 案${variants[0] + 1} と 案${variants[1] + 1} | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |`);
md.push('', '## メモ', '', '- 生の出力（HTML・画像・盲検のページ・答え）は `out/stage2/`（gitignore）。合成の題材だけ', '- 盲検の結果は各腕 n=1（題材 × 案ごと）。Stitch は非決定なので「傾向」まで（§11.3）', '');
const reportName = 'stage2-report.md';
fs.writeFileSync(path.join(outDir, reportName), md.join('\n'), 'utf8');
for (const c of mech) console.log(`${c.status.padEnd(6)} ${c.id} ${c.detail}`);
console.log(`stage2 ${meta.dryRun ? '(dry run) ' : ''}screens ${okN}/${STAGE2_CAP.screens}・units ${meta.usage.units}・¥${meta.usage.jpy}・pairs ${pairs.filter((p) => p.ok).length}/6・shots ${meta.shots.tool ?? 'UNVERIFIED'}`);
console.log(`report: ${path.join(outDir, reportName)}`);
process.exit(okN === STAGE2_CAP.screens ? 0 : 1);

// ---------------------------------------------------------------------------
// dry run の擬似 Stitch（MCP の JSON-RPC と取得の URL。ネットワークなし）
// ---------------------------------------------------------------------------
function fakeStitchFetch() {
  const host = 'https://stitch.googleapis.com';
  const files = new Map();
  let n = 0;
  const json = (o, h = {}) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', ...h } });
  return async (url, init) => {
    if (url === `${host}/mcp`) {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: {} }, { 'mcp-session-id': 'dry-session' });
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      const name = body.params?.name;
      const res = (sc) => json({ jsonrpc: '2.0', id: body.id, result: { structuredContent: sc } });
      if (name === 'create_project') return res({ name: `projects/dry${n}` });
      if (name === 'generate_screen_from_text') {
        const id = `s${++n}`;
        const prompt = String(body.params.arguments.prompt);
        const withArt = prompt.includes(P.STC_ART_HEADER);
        const content = prompt.slice(prompt.lastIndexOf('<content>') + 9).split('\n').filter(Boolean);
        const h1 = content[0] ?? 'Title';
        const color = withArt ? 'bg-emerald-700' : 'bg-sky-700';
        const hero = withArt
          ? `<section class="grid grid-cols-1 md:grid-cols-2 gap-8 p-12"><div><h1 class="text-5xl font-bold">${htmlEsc(h1)}</h1><a href="#" class="inline-block mt-6 px-6 py-3 rounded ${color} text-white">見学を申し込む</a></div><div class="h-64 bg-stone-300 rounded"></div></section>`
          : `<section class="p-12 ${color} text-white"><h1 class="text-4xl font-bold">${htmlEsc(h1)}</h1><a href="#" class="inline-block mt-6 px-6 py-3 rounded bg-white text-sky-800">見学を申し込む</a></section>`;
        const secs = content.slice(1, 6).map((t) => `<section class="p-10 border-b"><h2 class="text-2xl font-semibold">${htmlEsc(t.slice(0, 40))}</h2><p class="mt-2 text-stone-700">合成の本文です。</p></section>`).join('');
        files.set(id, `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-white text-stone-900">${hero}${secs}</body></html>`);
        return res({ outputComponents: [{ design: { screens: [{ id, screenType: 'DESIGN', htmlCode: { downloadUrl: `${host}/dl/html/${id}` }, screenshot: { downloadUrl: `${host}/dl/shot/${id}` } }] } }] });
      }
      return res({});
    }
    const mm = /\/dl\/(html|shot)\/(s\d+)$/.exec(url);
    if (mm && mm[1] === 'html') return new Response(JSON.stringify({ dataString: files.get(mm[2]) ?? '' }), { status: 200 });
    if (mm && mm[1] === 'shot') return new Response(mockScreenshotPng(Number(mm[2].slice(1)) % 3), { status: 200 });
    return new Response('', { status: 404 });
  };
}
