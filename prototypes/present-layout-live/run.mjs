/**
 * 1210 案ごとの段組み（STC-001@1.8.0・STC_VARIANT_LAYOUTS）の有料の実確認。prototypes/ だけ。本番の DB・認証・API・デプロイに触れない。
 * 1 回の実行 = 題材 1 件（--run cafe|recruit|aigran）× 案 3 つ（v1・v2・v3）= generate_screen_from_text 3 回。
 *   cafe    … 架空のカフェ（リニューアル）
 *   recruit … 架空の採用サイト（新設・siteType recruit）
 *   aigran  … アイグランの公開 URL だけ（site.mjs の snapshotSite。brief は公開ページの見出しから手で書いた。Claude は呼ばない）
 * 上限（送る前に止める。out/<mode>/ledger.json に実行をまたいで数える）:
 *   generate は 1 案 1 回（作り直し＝再試行は送る前に拒否 → その案は失敗）・1 実行 3 回・合計 9 回
 *   Stitch 単位（tools/call 1 回 = 1 単位 × PRESENT_STITCH_JPY_PER_SCREEN 円）は 1 案 6・合計 ¥3,000 まで
 *   失敗した案があればその実行を止め、終了コード 1（run.ps1 は次の題材へ進まない）
 * 鍵: env STITCH_API_KEY を本番の createStitchGenerator へ渡すだけ（読まない・出さない・書かない）。
 *
 *   node prototypes/present-layout-live/run.mjs --run cafe --dry-run   … 擬似の Stitch（ネットワークなし・費用 0）
 *   node prototypes/present-layout-live/run.mjs --run cafe --prompts   … 指示文だけ書く（ネットワークなし）
 *   課金の実行は run.ps1 から（PRESENT_LAYOUT_LIVE_USER_OK=2026-12-10 が要る）
 * 撮影: env PLAYWRIGHT_DIR（既存の playwright。依存は足さない）。出力: out/（gitignore）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { lib, costParams, fakeStitchFetch } from '../present-art-eval/common.mjs';
import { probeLayout, MARK_CSS } from './probe.mjs';
import { SITE_URLS, snapshotTo } from './site.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const promptsOnly = argv.includes('--prompts');
const runId = argv[argv.indexOf('--run') + 1];
const USER_OK = '2026-12-10';
const MAX_GENERATES_PER_RUN = 3;
const MAX_GENERATES_TOTAL = 9;
const MAX_UNITS_PER_VARIANT = 6;
const MAX_JPY_TOTAL = 3000;

if (!['cafe', 'recruit', 'aigran'].includes(runId)) {
  console.error('usage: run.mjs --run cafe|recruit|aigran [--dry-run|--prompts]');
  process.exit(2);
}
if (!dryRun && !promptsOnly) {
  if (process.env.PRESENT_LAYOUT_LIVE_USER_OK !== USER_OK) {
    console.error(`REFUSED: paid run needs PRESENT_LAYOUT_LIVE_USER_OK=${USER_OK} (use run.ps1). Nothing was sent.`);
    process.exit(2);
  }
  if (!process.env.STITCH_API_KEY) {
    console.error('REFUSED: STITCH_API_KEY is not set (use run.ps1). Nothing was sent.');
    process.exit(2);
  }
}

const P = lib('present/prompts.js');
const T = lib('present/task.js');
const C = lib('ai/shared/presentContract.js');
const { buildAfterHtml } = lib('present/afterHtml.js');
const { createStitchGenerator } = lib('present/stitch.js');
const { createImageResizer } = lib('present/resize.js');
if (!P.STC_VARIANT_LAYOUTS || !String(P.PRESENT_PROMPT_VERSIONS.stitch).endsWith('@1.8.0')) {
  console.error(`REFUSED: functions/lib is not STC-001@1.8.0 with STC_VARIANT_LAYOUTS on (${P.PRESENT_PROMPT_VERSIONS.stitch}). Rebuild functions. Nothing was sent.`);
  process.exit(2);
}

// ---- 題材 ----
const fictionalCafe = () => {
  const headings = ['喫茶こもれび（架空）', 'こだわりの珈琲', '季節のメニュー', '店内のご案内', '営業時間・アクセス'];
  return {
    kind: 'renewal',
    outlineText: [...headings, '自家焙煎の珈琲と手づくりの焼き菓子の架空の喫茶店。席の予約は Web から。'].join('\n'),
    currentSections: headings,
    siteStyle: { bg: '#FFFFFF', text: '#333333', primary: '#6B4A2E', accent: '#C9A86A', fontKind: 'sans' },
    images: null, beforeImages: null, newSite: null,
    brief: {
      summary: '架空の喫茶店「喫茶こもれび（架空）」のトップページ。自家焙煎の珈琲と手づくりの焼き菓子。営業は 8:00〜19:00（火曜定休）。所在地は〇〇市△△町 4-5-6（架空）。',
      goal: '席の Web 予約を増やす', audience: '近所に住む 30〜50 代の方',
      mustKeep: ['営業時間 8:00〜19:00（火曜定休）', '所在地 〇〇市△△町 4-5-6（架空）', '自家焙煎の珈琲'],
      impressions: ['あたたかい', '親しみ', '落ち着き'], colorPolicy: 'keep', brandColor: null, imagery: 'photo', density: 'glance', device: 'both',
      sections: ['ヒーロー', 'こだわりの珈琲', '季節のメニュー', '店内のご案内', '営業時間・アクセス', '予約'],
      directions: ['今の焦げ茶を活かしたあたたかい案', '写真を大きく見せる案', '文字で伝える落ち着いた案'],
    },
    answers: {
      'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['dated', 'mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['within-3m'] },
      'd1-impression': { choices: ['warm', 'friendly'] }, 'd2-color': { choices: ['keep'] }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
    },
    design: { primaryColor: null, styleNote: '木のぬくもりを感じる落ち着いた雰囲気' },
  };
};
const fictionalRecruit = () => ({
  kind: 'new',
  outlineText: '', currentSections: [],
  // 新設: siteStyle は参考サイトの色・書体の種類（ここは合成の値）
  siteStyle: { bg: '#FFFFFF', text: '#222222', primary: '#1F4E8C', accent: '#F2A93B', fontKind: 'sans' },
  images: null, beforeImages: null, newSite: { siteType: 'recruit' },
  brief: {
    summary: '架空の物流会社「みどり運輸株式会社（架空）」の新しい採用サイトのトップページ。ドライバーと倉庫スタッフを募集。未経験歓迎・研修あり。',
    goal: '採用への応募を増やす', audience: '20〜40 代の転職を考えている求職者',
    mustKeep: ['ドライバー・倉庫スタッフを募集', '未経験歓迎・研修あり', '応募フォーム'],
    impressions: ['信頼', '先進的'], colorPolicy: 'change', brandColor: null, imagery: 'photo', density: 'glance', device: 'both',
    sections: ['ヒーロー', '仕事を知る', '働く環境', '社員の声', '募集要項', '応募'],
    directions: ['誠実さが伝わる青の案', '写真を大きく見せる案', '文字で伝えるすっきりした案'],
  },
  answers: {
    'r1-action': { choices: ['apply'] }, 'r2-pain': { choices: ['awareness', 'more-actions'] }, 'r3-audience': { choices: ['job-seeker'] }, 'r5-timing': { choices: ['within-3m'] },
    'd1-impression': { choices: ['trust', 'modern'] }, 'd2-color': { choices: ['change'] }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
  },
  design: { primaryColor: '#1E6FD9', styleNote: null },
});
const aigran = async () => {
  // 公開ページだけ（out/aigran/site.json が無ければ取る。GET だけ・AI なし）
  const f = path.join(here, 'out', 'aigran', 'site.json');
  const site = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : await snapshotTo('aigran');
  if (site.url !== SITE_URLS.aigran) throw new Error('aigran site.json is not from the public URL');
  const beforeImages = C.isPresentBeforeImages(site.beforeImages) ? site.beforeImages : null;
  return {
    kind: 'renewal',
    outlineText: T.outlineText(site.outline),
    currentSections: Array.isArray(site.outline?.headings) ? site.outline.headings : [],
    siteStyle: C.isPresentSiteStyle(site.siteStyle) ? site.siteStyle : null,
    images: C.presentImageSummary(beforeImages), beforeImages, newSite: null,
    // brief は公開ページの見出し・ナビだけから手で書いた（本番は Claude が書く。ここは Claude を呼ばない）
    brief: {
      summary: 'アイグランの採用サイト（公式）のトップページ。保育士・栄養士・看護師・児童指導員の求人（正社員・パート）。新卒採用・中途採用・パート採用、働き方、福利厚生、研修制度、よくあるご質問を載せる。',
      goal: '求人への応募を増やす', audience: '保育士・栄養士・看護師・児童指導員として働きたい求職者',
      mustKeep: ['求人一覧（新卒採用・中途採用・パート採用）', '保育士・栄養士・看護師・児童指導員の求人', 'よくあるご質問'],
      impressions: ['あたたかい', '明るい', '親しみ'], colorPolicy: 'change', brandColor: null, imagery: 'photo', density: 'glance', device: 'pc',
      sections: ['ヒーロー', '求人一覧', 'アイグランの働き方', '新卒向けの取り組み', 'アイグランについて', 'よくあるご質問', '応募'],
      directions: ['水色の青空で明るく親しみやすい案', '写真を大きく見せるあたたかい案', 'ひと目で伝わる文字中心の案'],
    },
    answers: {
      'r1-action': { choices: ['apply'] }, 'r2-pain': { choices: ['dated'] }, 'r3-audience': { choices: ['job-seeker'] }, 'r5-timing': { choices: ['within-3m'] },
      'd1-impression': { choices: ['warm', 'bright', 'friendly'] }, 'd2-color': { choices: ['change'], text: '#4FB3E8' }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['pc'] },
    },
    design: { primaryColor: '#4FB3E8', styleNote: '背景は雲のある青空風に' },
  };
};
const subject = runId === 'cafe' ? fictionalCafe() : runId === 'recruit' ? fictionalRecruit() : await aigran();

// チップ id は本番の presentQuestionsFor(kind) で検査（本番と同じ経路: run.answers → answersForDesign）
const qs = C.presentQuestionsFor(subject.kind);
for (const [qid, a] of Object.entries(subject.answers)) {
  const q = qs.find((x) => x.id === qid);
  const bad = !q ? [qid] : a.choices.filter((c) => !q.options.some((o) => o.id === c));
  if (bad.length) { console.error(`REFUSED: unknown chip for ${runId}/${qid}: ${bad.join(',')}. Nothing was sent.`); process.exit(2); }
}
const run = { kind: subject.kind, answers: subject.answers, ...(subject.newSite ? { newSite: { ...subject.newSite, info: '' } } : {}) };
const answers = T.answersForDesign(run);
if (!answers) { console.error(`REFUSED: answers for ${runId} did not validate. Nothing was sent.`); process.exit(2); }
const design = C.isPresentDesignPickDoc(subject.design) ? subject.design : null;
if (!design) { console.error('REFUSED: design pick invalid. Nothing was sent.'); process.exit(2); }

const inputOf = (index) => ({
  index, brief: subject.brief, outlineText: subject.outlineText, images: subject.images, siteStyle: subject.siteStyle,
  currentSections: subject.currentSections, design, answers, ...(subject.newSite ? { newSite: subject.newSite } : {}),
});

const mode = dryRun ? 'dry-run' : promptsOnly ? 'prompts' : 'live';
const rootOut = path.join(here, 'out', mode);
const outDir = path.join(rootOut, runId);
fs.mkdirSync(outDir, { recursive: true });
const meta = { run: runId, mode, kind: subject.kind, promptVersions: P.PRESENT_PROMPT_VERSIONS, startedAt: new Date().toISOString(), variants: [] };
for (const index of [0, 1, 2]) {
  const prompt = P.buildStitchPrompt(inputOf(index));
  fs.writeFileSync(path.join(outDir, `v${index + 1}.prompt.txt`), prompt, 'utf8');
  const layoutLine = (prompt.match(/^Layout of this variant:.*$/m) ?? [null])[0];
  meta.variants.push({ name: `v${index + 1}`, promptChars: prompt.length, layoutLine: layoutLine ? layoutLine.slice(0, 80) : null });
}
if (promptsOnly) {
  fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
  console.log(`prompts written: ${outDir}`);
  process.exit(0);
}

// ---- 上限（実行をまたぐ台帳。送る前に止める） ----
const params = costParams();
const jpyPerUnit = Math.ceil(params.stitchJpyPerScreen);
const ledgerFile = path.join(rootOut, 'ledger.json');
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : { generates: 0, units: 0, runs: {} };
const saveLedger = () => fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
if (ledger.runs[runId] && !dryRun) { console.error(`REFUSED: ${runId} already ran (ledger). No reruns. Nothing was sent.`); process.exit(2); }
if (ledger.generates + MAX_GENERATES_PER_RUN > MAX_GENERATES_TOTAL) { console.error(`REFUSED: total generate cap ${MAX_GENERATES_TOTAL} would be exceeded. Nothing was sent.`); process.exit(2); }
const cap = { variantUnits: 0, variantGenerates: 0, runGenerates: 0, runUnits: 0, refused: 0 };
ledger.runs[runId] = { startedAt: meta.startedAt, generates: 0, units: 0, estJpy: 0, done: false };
saveLedger();
const reserveUnit = async () => {
  if (cap.variantUnits + 1 > MAX_UNITS_PER_VARIANT || (ledger.units + 1) * jpyPerUnit > MAX_JPY_TOTAL) { cap.refused++; return { ok: false, code: 'cap-stitch-month' }; }
  cap.variantUnits++; cap.runUnits++; ledger.units++;
  Object.assign(ledger.runs[runId], { units: cap.runUnits, estJpy: cap.runUnits * jpyPerUnit });
  saveLedger();
  return { ok: true, reused: false };
};
const baseFetch = dryRun ? fakeStitchFetch() : globalThis.fetch;
const countingFetch = async (url, init) => {
  if (typeof init?.body === 'string') {
    let b = null;
    try { b = JSON.parse(init.body); } catch { /* not json */ }
    if (b?.method === 'tools/call' && b?.params?.name === 'generate_screen_from_text') {
      // 作り直し（同じ案の 2 回目）・実行 3 回超・合計 9 回超は送らない（no retries）
      if (cap.variantGenerates >= 1 || cap.runGenerates >= MAX_GENERATES_PER_RUN || ledger.generates >= MAX_GENERATES_TOTAL) { cap.refused++; throw new Error('harness-generate-cap'); }
      cap.variantGenerates++; cap.runGenerates++; ledger.generates++;
      ledger.runs[runId].generates = cap.runGenerates;
      saveLedger();
    }
  }
  return baseFetch(url, init);
};
const events = [];
const logger = { info: (m, f) => events.push({ m, f }), warn: (m, f) => events.push({ m, f, warn: true }), error: (m, f) => events.push({ m, f, error: true }) };
const gen = createStitchGenerator({
  apiKey: dryRun ? 'dry-run-not-a-key' : process.env.STITCH_API_KEY,
  costParams: params, logger, resizeImage: createImageResizer({ logger }), fetchImpl: countingFetch,
  ...(dryRun ? { sleep: async () => {}, pollIntervalMs: 10 } : {}),
});

let failed = false;
for (const [k, row] of meta.variants.entries()) {
  cap.variantUnits = 0; cap.variantGenerates = 0;
  const input = inputOf(k);
  const r = await gen.generate(input, { reserveUnit });
  Object.assign(row, { ok: r.ok, code: r.ok ? null : r.code, units: r.units, durationMs: r.durationMs });
  console.log(`${runId}/${row.name} ${r.ok ? 'ok' : r.code} units=${r.units} ${r.durationMs}ms`);
  if (!r.ok) { failed = true; break; }
  const base = row.name;
  if (r.screen.html) fs.writeFileSync(path.join(outDir, `${base}.html`), r.screen.html, 'utf8');
  if (r.screen.screenshot) fs.writeFileSync(path.join(outDir, `${base}-stitch.${r.screen.screenshot.mime.split('/')[1]}`), r.screen.screenshot.bytes);
  if (r.screen.tailwindConfig) fs.writeFileSync(path.join(outDir, `${base}.tailwind.json`), JSON.stringify(r.screen.tailwindConfig, null, 2));
  try {
    const a = await buildAfterHtml(r.screen.html, r.screen.tailwindConfig ?? null, subject.beforeImages, T.presentAfterBuildOptions(k, input.brief, T.AFTER_WOW_PACKS, undefined, answers));
    row.afterStatus = a.status;
    row.pack = a.pack ? { key: a.pack.key, mascotSlots: a.pack.mascotSlots } : null;
    if (a.html) fs.writeFileSync(path.join(outDir, `${base}.after.html`), a.html, 'utf8');
  } catch (e) { row.afterStatus = `error:${e?.name ?? 'Error'}`; }
}
meta.regenerations = events.filter((e) => e.m === 'present stitch regenerate').length;
meta.usage = { generates: cap.runGenerates, units: cap.runUnits, estJpy: cap.runUnits * jpyPerUnit, jpyPerUnit, refused: cap.refused };
Object.assign(ledger.runs[runId], { done: !failed, failed });
saveLedger();
meta.ledger = { generates: ledger.generates, units: ledger.units, estJpy: ledger.units * jpyPerUnit };

// ---- 撮影（1280×800 の 1 画面目・全体、375 の全体）。After が無ければ Stitch の HTML ----
const pwDir = process.env.PLAYWRIGHT_DIR;
if (pwDir) {
  const { chromium } = createRequire(import.meta.url)(path.resolve(pwDir));
  const browser = await chromium.launch();
  try {
    for (const row of meta.variants) {
      const src = ['after.html', 'html'].map((k) => [k, path.join(outDir, `${row.name}.${k}`)]).find(([, f]) => fs.existsSync(f));
      if (!src) continue;
      row.shotFrom = src[0];
      for (const [w, h] of [[1280, 800], [375, 812]]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
        const page = await ctx.newPage();
        try {
          await page.setContent(fs.readFileSync(src[1], 'utf8'), { waitUntil: 'load', timeout: 60_000 });
          await page.waitForTimeout(1_500);
          if (w === 1280) row.probe = await page.evaluate(probeLayout);
          await page.addStyleTag({ content: MARK_CSS }).catch(() => {});
          if (w === 1280) await page.screenshot({ path: path.join(outDir, `${row.name}-fv.png`) });
          await page.screenshot({ path: path.join(outDir, `${row.name}-full-${w}.png`), fullPage: true });
        } catch (e) { (row.shotErrors ??= []).push(`${w}:${e?.name}`); } finally { await ctx.close(); }
      }
    }
  } finally { await browser.close(); }
} else meta.shots = 'skipped (PLAYWRIGHT_DIR not set)';
meta.finishedAt = new Date().toISOString();
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
console.log(`${runId}: generates=${cap.runGenerates} units=${cap.runUnits} est=¥${cap.runUnits * jpyPerUnit} | total generates=${ledger.generates} est=¥${ledger.units * jpyPerUnit}  out=${outDir}`);
process.exit(failed ? 1 : 0);
