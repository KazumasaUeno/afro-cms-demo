/**
 * 0.61.0 評価ハーネスの共通部品（stage0〜2 が使う。PLAN_0.61.0_ART_DIRECTION §11.3）。
 * - 本番のコードは functions/lib（ビルド済み）を require するだけ。本番のコードはこのディレクトリを import しない
 * - 鍵は読まない・出さない（段階 1・2 は env から adapter へ渡すだけ。ログにも報告にも書かない）
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../..');
const require = createRequire(import.meta.url);
export const libDir = path.resolve(process.env.PRESENT_LIB ?? path.join(repo, 'functions/lib'));
export const lib = (m) => require(path.join(libDir, m));

// ---------------------------------------------------------------------------
// 上限（[DECISION 12-05 ユーザー]。ハーネス自身が持つ。超える呼び出しをしない）
// ---------------------------------------------------------------------------
export const STAGE1_CAP = Object.freeze({ calls: 15, jpy: 165 });
export const STAGE2_CAP = Object.freeze({ screens: 12, jpy: 1_800, units: 36, unitsPerVariant: 6 });
/** 段階 2 の題材と案（2 案ずつ。役割が 2 回ずつ出る回し方。index は 0 始まり） */
export const STAGE2_PLAN = Object.freeze([
  { id: 'S1', variants: [0, 1] },
  { id: 'S2', variants: [1, 2] },
  { id: 'S3', variants: [0, 2] },
]);
export const ARMS = Object.freeze(['0.60.0', '0.61.0']);

// ---------------------------------------------------------------------------
// ガード（課金あり。フラグ 2 つが無ければ拒否。stage0 C12 が「user OK」の文を確かめる）
// ---------------------------------------------------------------------------
/** expectedOk: この実行に対するユーザーの OK の日付（渡したときは完全一致だけ通す） */
export function paidGuard(stage, expectedOk) {
  const paid = process.env.PRESENT_ART_EVAL_PAID === '1';
  const ok = process.env.PRESENT_ART_EVAL_USER_OK ?? '';
  if (!paid || !/^\d{4}-\d{2}-\d{2}$/.test(ok) || (expectedOk && ok !== expectedOk)) {
    console.error(
      `REFUSED: stage ${stage} is a paid run and needs explicit user OK. Set PRESENT_ART_EVAL_PAID=1 and PRESENT_ART_EVAL_USER_OK=<YYYY-MM-DD of the user OK> only after the user approved it (or use --dry-run).${expectedOk ? ` This run needs PRESENT_ART_EVAL_USER_OK=${expectedOk}.` : ''}`,
    );
    process.exit(2);
  }
  return ok;
}

export function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv.filter((a) => a.startsWith('--') && !['--out', '--stage1', '--ref-lib', '--seed'].includes(a)));
  const val = (k) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return { has: (f) => flags.has(f), val };
}

/** 出力先（既定: 本番の評価 = out/・dry run = out/dry-run/。どちらも生の出力は .gitignore） */
export function outDirOf(args) {
  const d = args.val('--out') ?? path.join(here, 'out', args.has('--dry-run') ? 'dry-run' : '');
  fs.mkdirSync(d, { recursive: true });
  return path.resolve(d);
}

/** 費用の params（functions/.env.afro-cms-4a6ff の秘密でない 2 値。無い・不正なら throw＝呼ばない） */
export function costParams() {
  const C = lib('present/cost.js');
  const envFile = path.join(repo, 'functions/.env.afro-cms-4a6ff');
  const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
  const get = (k) => (text.match(new RegExp(`^${k}=(.*)$`, 'm')) ?? [])[1]?.trim();
  const r = C.parsePresentCostParams({ jpyPerUsd: get('PRESENT_JPY_PER_USD'), stitchJpyPerScreen: get('PRESENT_STITCH_JPY_PER_SCREEN') });
  if (!r.ok) throw new Error(`cost params invalid: ${r.invalid.join(',')}`);
  return r.params;
}

// ---------------------------------------------------------------------------
// 合成の題材 → 本番の入力の形
// ---------------------------------------------------------------------------
/** run.siteStyle 相当（合成の色。お客様の色ではない） */
export const siteStyleOf = (site) =>
  site.hasSiteColors
    ? { bg: '#FFFFFF', text: '#333333', primary: '#3366CC', accent: '#FF9900', fontKind: site.fontKind }
    : site.fontKind
      ? { bg: null, text: null, primary: null, accent: null, fontKind: site.fontKind }
      : null;

/** task.ts の outlineText 相当（合成: 今のサイトの見出し ＋ brief の要約） */
export const outlineTextOf = (b) => [...(b.site.headings ?? []), b.brief.summary].join('\n');

/** StitchInput（art === undefined ならキーを持たない） */
export const stcInput = (b, i, art, outlineText = '園の一日と先輩の声。募集要項と見学の案内。') => ({
  index: i,
  brief: b.brief,
  outlineText,
  images: b.site.images ?? undefined,
  siteStyle: siteStyleOf(b.site),
  currentSections: b.site.headings,
  ...(art === undefined ? {} : { art }),
});

// ---------------------------------------------------------------------------
// 集計
// ---------------------------------------------------------------------------
export function percentile(xs, p) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const k = Math.ceil((p / 100) * s.length) - 1; // nearest-rank
  return s[Math.min(s.length - 1, Math.max(0, k))];
}
export const median = (xs) => percentile(xs, 50);
export const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
export const htmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 段階 1 の円の上限: 次の 1 回を最悪値で足しても上限以内か */
export function stage1Allows(state, worstJpy, cap = STAGE1_CAP) {
  return state.calls + 1 <= cap.calls && state.jpy + worstJpy <= cap.jpy;
}

/** 段階 2 の Stitch 単位の上限（全体と 1 案）。reserveUnit の実装 */
export function createUnitCap(cap = STAGE2_CAP, jpyPerUnit = 50) {
  const maxUnits = Math.min(cap.units, Math.floor(cap.jpy / jpyPerUnit));
  const state = { units: 0, refused: 0, variantUnits: 0 };
  return {
    state,
    maxUnits,
    startVariant() {
      state.variantUnits = 0;
    },
    async reserveUnit() {
      if (state.units + 1 > maxUnits || state.variantUnits + 1 > cap.unitsPerVariant) {
        state.refused++;
        return { ok: false, code: 'cap-stitch-month' };
      }
      state.units++;
      state.variantUnits++;
      return { ok: true, reused: false };
    },
  };
}

// ---------------------------------------------------------------------------
// 撮影の測り（stage2・quality が使う。page.evaluate の中で動く）
// ---------------------------------------------------------------------------
/** ファーストビューの CTA の数と、読めない文字（地と文字のコントラスト < 1.5）の数（ページの中で動く） */
export function probeFirstView() {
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
// dry run の擬似 Stitch（MCP の JSON-RPC と取得の URL。ネットワークなし）
// ---------------------------------------------------------------------------
/** opts.extraBody(prompt, n): 擬似の画面の本文の末尾に足す HTML（検査の dry run 用。既定なし） */
export function fakeStitchFetch(opts = {}) {
  const P = lib('present/prompts.js');
  const { mockScreenshotPng } = lib('present/mock.js');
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
        files.set(id, `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-white text-stone-900">${hero}${secs}${opts.extraBody ? opts.extraBody(prompt, n) : ''}</body></html>`);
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
