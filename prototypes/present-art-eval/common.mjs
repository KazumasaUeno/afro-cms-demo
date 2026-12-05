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
export function paidGuard(stage) {
  const paid = process.env.PRESENT_ART_EVAL_PAID === '1';
  const ok = process.env.PRESENT_ART_EVAL_USER_OK ?? '';
  if (!paid || !/^\d{4}-\d{2}-\d{2}$/.test(ok)) {
    console.error(
      `REFUSED: stage ${stage} is a paid run and needs explicit user OK. Set PRESENT_ART_EVAL_PAID=1 and PRESENT_ART_EVAL_USER_OK=<YYYY-MM-DD of the user OK> only after the user approved it (or use --dry-run).`,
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
