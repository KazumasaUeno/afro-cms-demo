#!/usr/bin/env node
// 本番デプロイの入口（npm run deploy:firebase -- --project <ID> --only <対象>）。
// 守ること（BACKEND_FIREBASE.md §16.1 / BACKEND_PLAN.md「Plan Review の反映」）:
// - --project は必須。scripts/firebase-projects.mjs の許可リストと完全一致する ID だけ通す（'TBD' は常に拒否）
// - --only は必須。hosting（= hosting:app + hosting:frame）/ hosting:app / hosting:frame / firestore:rules / firestore:indexes / functions / storage の組み合わせだけ通す（storage は test-storage.mjs を先に通す）（functions と hosting の同時は拒否）
// - gcloud・ADC・.firebaserc の既定には頼らない（firebase CLI へ --project を必ず渡す）
// - --dry-run は実行するコマンドを表示するだけ（何も送らない。下の事前確認は --dry-run でも行う）
// - hosting: dist-live が同じ --project 向けにビルドされていること（ビルドに焼き込まれた projectId を見る。security M3）
// - hosting: .env.live.local に VITE_FEATURE_AI_REQUIREMENTS（off / internal / on）が明示されていること（書き忘れで黙って off にしない）
// - hosting: VITE_FEATURE_AI_SITEMAP も同じ（明示・dist-live の build-meta.json と一致。LIVE_SITEMAP_IMPL_PLAN U-F2）
// - firestore:rules: 送る前に rules:check（質問の定義と Rules の一致）と test:rules（エミュレータ。1 件以上・失敗 0）を通す
// - functions: AI_REQUIREMENTS_MODE=on（functions/.env・.env.<project>）なら docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md が無いと止める（AI 計画 §4 U5・§5 L-c・T-11）
// - functions: AI_SITEMAP_MODE=on なら同じ記録に行「AI-SCOPE: sitemap」が無いと止める（LIVE_SITEMAP_AI.md §7・sec M-3）
// - functions: AI_DESIGN_MODE=internal|on なら削除の配線（src と lib の両方で AI_DRAFT_PURGE_TARGETS に 'design'・purgeAiDraftOutputs の export）が無いと止め、
//   on はさらに行「AI-SCOPE: design」を要求する（LIVE_DESIGN_IMPL_PLAN Q-10・DS-17・DT-27。lib/index.js は import しない）
// - functions: PRESENT_AI_MODE は off / mock / on だけ（未設定は off）。mock・on は PRESENT_RUN_TTL_HOURS（1〜72 の整数）、on はさらに費用の params・
//   Secret STITCH_API_KEY（有効な版）・TTL policy 5 件 ACTIVE（gcloud firestore fields ttls list --project）・行「AI-SCOPE: present」を要求する。
//   gcloud が無い・失敗したら止める（PRESENT_LIVE_PLAN §4・§8 U5・NC-1・NC-3）
// - hosting: VITE_FEATURE_AI_DESIGN も同じ（明示・build-meta.json の aiDesignFlag と一致。LIVE_DESIGN_IMPL_PLAN U-F2）
// - functions: 送る前に functions をビルドし、test:functions（エミュレータ。1 件以上・失敗 0）を通す。Blaze でなければ firebase CLI が失敗する（課金の変更はユーザーが Console で行う）
// - functions: 送る前に knowledge:check（docs の知識と functions に焼き込む知識の一致）を通す。通らなければ止める（0.61.0 Acceptance C3）
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import Module, { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTION_PROJECT_IDS, DEPLOY_TARGETS, HOSTING_SITE_FRAME, hostingSiteApp } from './firebase-projects.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function parseDeployArgs(argv) {
  const out = { project: null, only: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.project = argv[++i] ?? '';
    else if (a.startsWith('--project=')) out.project = a.slice('--project='.length);
    else if (a === '--only') out.only = argv[++i] ?? '';
    else if (a.startsWith('--only=')) out.only = a.slice('--only='.length);
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--freeze') out.freeze = true;
    else throw new Error(`不明な引数: ${a}`);
  }
  return out;
}

/** hosting・hosting:app・hosting:frame（前方一致。P-5） */
export const isHostingTarget = (t) => t === 'hosting' || t.startsWith('hosting:');

/** どのサイトを出すか（hosting = 両方） */
export function hostingKinds(targets) {
  const all = targets.includes('hosting');
  return { app: all || targets.includes('hosting:app'), frame: all || targets.includes('hosting:frame') };
}

/** firebase CLI へ渡す --only（hosting:app / hosting:frame は firebase.json の site ID に写す。CLI は site か target の名前で選ぶ） */
export function cliOnlyArg(targets, project) {
  const map = { 'hosting:app': `hosting:${hostingSiteApp(project)}`, 'hosting:frame': `hosting:${HOSTING_SITE_FRAME}` };
  const hasAll = targets.includes('hosting');
  return [...new Set(targets.filter((t) => !(hasAll && t.startsWith('hosting:'))).map((t) => map[t] ?? t))].join(',');
}

/** 通してよいときは { project, targets } を返し、それ以外は理由つきで throw する */
export function checkDeploy({ project, only, freeze = false }, allowlist = PRODUCTION_PROJECT_IDS) {
  if (!project) throw new Error('--project <本番ID> が必要です（既定のプロジェクトは使いません）');
  if (project === 'TBD' || !allowlist.includes(project)) {
    throw new Error(`--project ${project} は許可リスト（scripts/firebase-projects.mjs）にありません`);
  }
  if (project.startsWith('demo-')) throw new Error('demo- の ID はエミュレータ専用です');
  if (!only) throw new Error(`--only が必要です（${DEPLOY_TARGETS.join(',')} から選ぶ）`);
  const targets = only.split(',').map((s) => s.trim()).filter(Boolean);
  if (targets.length === 0) throw new Error('--only が空です');
  for (const t of targets) {
    if (!DEPLOY_TARGETS.includes(t)) throw new Error(`--only ${t} はデプロイ対象外です（${DEPLOY_TARGETS.join(',')}）`);
  }
  // 画面が関数より先に替わると招待が失敗するので、functions と hosting は別々に出す（functions が先。docs/TODO.md。code review 2026-11-20 Minor）
  if (targets.includes('functions') && targets.some(isHostingTarget)) {
    throw new Error('functions と hosting は 1 回で出せません（--only functions を先に出し、終わってから --only hosting）');
  }
  // 移行の書き込み停止版（F-3）: Rules だけ（firestore:rules・storage の**両方**）。functions・hosting・indexes は出さない（解除は --freeze 無しの通常のデプロイ）
  if (freeze) {
    const missing = ['firestore:rules', 'storage'].filter((t) => !targets.includes(t));
    if (missing.length) throw new Error(`--freeze は --only firestore:rules,storage の両方が必要です（足りない: ${missing.join(',')}。片方だけだと Firestore と Storage の停止状態が食い違います）`);
    const extra = targets.filter((t) => t !== 'firestore:rules' && t !== 'storage');
    if (extra.length) throw new Error(`--freeze は --only firestore:rules,storage だけ出せます（${extra.join(',')} は不可）`);
  }
  return { project, targets };
}

/** dist-live の JS に、このプロジェクトの ID が文字列として入っているか（別のプロジェクト向けのビルドを送らない） */
export function checkHostingBuild(project, dir = join(root, 'dist-live'), allowlist = PRODUCTION_PROJECT_IDS) {
  if (!existsSync(join(dir, 'index.html'))) throw new Error('dist-live/index.html がありません（npm run build:live を先に実行する）');
  const assets = join(dir, 'assets');
  const js = existsSync(assets) ? readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(assets, f), 'utf8')) : [];
  const quoted = (id) => [`"${id}"`, `'${id}'`, `\`${id}\``];
  const has = (id) => js.some((src) => quoted(id).some((q) => src.includes(q)));
  if (js.some((src) => ['127.0.0.1:8080', '127.0.0.1:9099', '127.0.0.1:5001'].some((h) => src.includes(h)))) {
    throw new Error('dist-live にエミュレータの接続先が入っています（--mode live でビルドし直す）');
  }
  if (!has(project)) throw new Error(`dist-live は --project ${project} 向けのビルドではありません（.env.live.local の VITE_FIREBASE_PROJECT_ID を確かめてビルドし直す）`);
  const others = allowlist.filter((id) => id !== project && id !== 'TBD' && has(id));
  if (others.length) throw new Error(`dist-live に別のプロジェクトの ID（${others.join(', ')}）が入っています`);
}

// ---- 枠サイト（hosting:frame。IMPL_PLAN_SITE_AVATAR §3 U4・P-1・P-4・P-5）----
export const AVATAR_CONSTANTS_FILE = join(root, 'src', 'shared', 'ai', 'siteAvatar.ts');
export const FIREBASE_JSON_FILE = join(root, 'firebase.json');
export const FRAME_PUBLIC_DIR = 'frame-site';

/** src/shared/ai/siteAvatar.ts の定数を文字列として読む（.ts を実行しない）。見つからなければ throw */
export function readAvatarConstants(file = AVATAR_CONSTANTS_FILE) {
  const src = readFileSync(file, 'utf8');
  const one = (re, name) => {
    const m = re.exec(src);
    if (!m) throw new Error(`siteAvatar.ts から ${name} を読めません`);
    return m[1];
  };
  const absOrigin = one(/export const ABS_ORIGIN = '([^']+)';/, 'ABS_ORIGIN');
  const frameSiteId = one(/export const FRAME_SITE_ID = '([^']+)';/, 'FRAME_SITE_ID');
  const cmsRaw = one(/export const CMS_ORIGINS_PROD = Object\.freeze\(\[([^\]]*)\]\)/, 'CMS_ORIGINS_PROD');
  const cmsOriginsProd = [...cmsRaw.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  if (cmsOriginsProd.length === 0) throw new Error('siteAvatar.ts の CMS_ORIGINS_PROD が空です');
  return { absOrigin, frameSiteId, frameOriginProd: `https://${frameSiteId}.web.app`, cmsOriginsProd };
}

/** shell.js の「const NAME = ...;」の行をちょうど 1 つだけ探して右辺を返す（0 個・2 個以上は throw）。frame-site/shell.js との約束 */
export function readShellConst(src, name) {
  const re = new RegExp(`^const ${name} = (.+);\\s*$`, 'gm');
  const hits = [...src.matchAll(re)];
  if (hits.length !== 1) throw new Error(`frame-site/shell.js に「const ${name} = ...;」の行が ${hits.length} 個あります（ちょうど 1 つ）`);
  return hits[0][1].trim();
}

/**
 * CSP を読む。ブラウザは同名の 2 つ目以降を無視するので、重複は拒否する（後勝ちで読むと、先頭に足した緩い指定を見落とす。codex P2）
 */
const parseCsp = (v) => {
  const m = new Map();
  for (const s of String(v).split(';').map((x) => x.trim()).filter(Boolean)) {
    const [k, ...rest] = s.split(/\s+/);
    const key = k.toLowerCase();
    if (m.has(key)) throw new Error(`frame の CSP に ${key} が 2 回あります（ブラウザは最初だけを使う）`);
    m.set(key, rest);
  }
  return m;
};
/** 枠の CSP に置いてよい指令（これ以外＝script-src-elem・script-src-attr・style-src-elem 等の上書き指令は拒否する。codex P2） */
const FRAME_CSP_DIRECTIVES = ['default-src', 'script-src', 'connect-src', 'img-src', 'style-src', 'font-src', 'media-src', 'frame-src', 'form-action', 'base-uri', 'object-src', 'worker-src', 'frame-ancestors'];
const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));

/**
 * 枠サイト（frame）を送る前の静的検査。1 つでも違えば throw。
 * firebase.json の hosting が配列で frame の entry があること・public・rewrites なし・X-Frame-Options なし・P-4 の CSP・
 * shell.js の定数（CMS_ORIGINS・ABS_ORIGIN）が siteAvatar.ts と一致すること
 */
export function checkFrameSite({ firebaseJson = FIREBASE_JSON_FILE, constantsFile = AVATAR_CONSTANTS_FILE, frameDir = join(root, FRAME_PUBLIC_DIR) } = {}) {
  const c = readAvatarConstants(constantsFile);
  if (c.frameSiteId !== HOSTING_SITE_FRAME) throw new Error(`FRAME_SITE_ID(${c.frameSiteId}) が scripts/firebase-projects.mjs の HOSTING_SITE_FRAME(${HOSTING_SITE_FRAME}) と違います`);
  const cfg = JSON.parse(readFileSync(firebaseJson, 'utf8'));
  if (!Array.isArray(cfg.hosting)) throw new Error('firebase.json の hosting が配列ではありません（app と frame の 2 つ）');
  const entries = cfg.hosting.filter((h) => h && h.site === c.frameSiteId);
  if (entries.length !== 1) throw new Error(`firebase.json の hosting に site=${c.frameSiteId} の entry が ${entries.length} 個あります（ちょうど 1 つ）`);
  const e = entries[0];
  if (e.target) throw new Error('frame の entry に target があります（site だけ。.firebaserc は使わない。P-1）');
  if (e.public !== FRAME_PUBLIC_DIR) throw new Error(`frame の public が ${FRAME_PUBLIC_DIR} ではありません`);
  if (e.rewrites?.length || e.redirects?.length || e.cleanUrls || e.trailingSlash !== undefined) throw new Error('frame に rewrites / redirects / cleanUrls / trailingSlash があります（持たない）');
  for (const f of ['after.html', 'shell.js']) if (!existsSync(join(frameDir, f))) throw new Error(`${FRAME_PUBLIC_DIR}/${f} がありません`);

  const headers = (e.headers ?? []).flatMap((r) => (r.headers ?? []).map((h) => ({ source: r.source, key: String(h.key).toLowerCase(), value: String(h.value) })));
  if (headers.some((h) => h.key === 'x-frame-options')) throw new Error('frame に X-Frame-Options があります（frame-ancestors で許可するので付けない）');
  const one = (key) => {
    const hs = headers.filter((h) => h.key === key);
    if (hs.length !== 1) throw new Error(`frame のヘッダ ${key} が ${hs.length} 個です（ちょうど 1 つ）`);
    if (hs[0].source !== '**') throw new Error(`frame のヘッダ ${key} の source が ** ではありません`);
    return hs[0].value;
  };
  if (one('x-content-type-options').toLowerCase() !== 'nosniff') throw new Error('frame の X-Content-Type-Options が nosniff ではありません');
  if (one('referrer-policy') !== 'no-referrer') throw new Error('frame の Referrer-Policy が no-referrer ではありません');
  if (one('permissions-policy').replace(/\s+/g, ' ') !== 'microphone=(), camera=(), geolocation=()') throw new Error('frame の Permissions-Policy が microphone=(), camera=(), geolocation=() ではありません');

  const csp = parseCsp(one('content-security-policy'));
  const extra = [...csp.keys()].filter((k) => !FRAME_CSP_DIRECTIVES.includes(k));
  if (extra.length) throw new Error(`frame の CSP に許可していない指令があります: ${extra.join(' ')}`);
  const need = (dir) => {
    if (!csp.has(dir)) throw new Error(`frame の CSP に ${dir} がありません`);
    return csp.get(dir);
  };
  for (const d of ['default-src', 'frame-src', 'form-action', 'base-uri', 'object-src', 'worker-src']) {
    if (!sameSet(need(d), ["'none'"])) throw new Error(`frame の CSP ${d} が 'none' ではありません`);
  }
  const shellUrl = `${c.frameOriginProd}/shell.js`;
  const script = need('script-src');
  if (!script.includes(shellUrl)) throw new Error(`frame の CSP script-src に ${shellUrl} がありません`);
  // P-4: abs はパス指定か 1 オリジン（widget-voice の実ファイル名が内容ハッシュ付きなので 1 オリジン）。自分のオリジン全体・unsafe-*・ワイルドカードは拒否
  const badScript = script.filter((t) => t !== shellUrl && t !== c.absOrigin && !t.startsWith(`${c.absOrigin}/`));
  if (badScript.length) throw new Error(`frame の CSP script-src に許可していない値があります: ${badScript.join(' ')}`);
  if (!sameSet(need('connect-src'), [c.absOrigin])) throw new Error('frame の CSP connect-src が abs のオリジンだけではありません');
  if (!sameSet(need('media-src'), [c.absOrigin])) throw new Error('frame の CSP media-src が abs のオリジンだけではありません');
  if (!sameSet(need('img-src'), [c.absOrigin, 'data:'])) throw new Error('frame の CSP img-src が abs と data: だけではありません');
  if (!sameSet(need('style-src'), [c.absOrigin, "'unsafe-inline'"])) throw new Error("frame の CSP style-src が abs と 'unsafe-inline' だけではありません");
  if (!sameSet(need('font-src'), ['data:'])) throw new Error('frame の CSP font-src が data: だけではありません');
  if (!sameSet(need('frame-ancestors'), [...c.cmsOriginsProd])) throw new Error(`frame の CSP frame-ancestors が CMS の本番オリジン 2 つ（${c.cmsOriginsProd.join(' ')}）と一致しません`);

  // shell.js の定数（frame-site/shell.js に「const CMS_ORIGINS = [...];」と「const ABS_ORIGIN = '...';」の行がちょうど 1 つずつ）
  const shell = readFileSync(join(frameDir, 'shell.js'), 'utf8');
  let cms;
  let abs;
  try {
    cms = JSON.parse(readShellConst(shell, 'CMS_ORIGINS').replace(/'/g, '"'));
    abs = JSON.parse(readShellConst(shell, 'ABS_ORIGIN').replace(/'/g, '"'));
  } catch (err) {
    throw new Error(`frame-site/shell.js の定数を読めません: ${err.message}`);
  }
  if (!Array.isArray(cms) || !sameSet(cms, [...c.cmsOriginsProd])) throw new Error('shell.js の CMS_ORIGINS が siteAvatar.ts の CMS_ORIGINS_PROD と一致しません（本番の shell には本番の 2 つだけ。開発用オリジンは serve-frame.mjs が差し替える。P-2）');
  if (abs !== c.absOrigin) throw new Error('shell.js の ABS_ORIGIN が siteAvatar.ts の ABS_ORIGIN と一致しません');
  return { frameSiteId: c.frameSiteId, frameOrigin: c.frameOriginProd };
}

/** firebase hosting:sites:list を実行して JSON を返す（本番へは何も変えない読み取り）。tests は差し替える */
export function runFirebaseSitesList(project) {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('firebase-tools/package.json')), 'lib', 'bin', 'firebase.js');
  const r = spawnSync(process.execPath, [cli, 'hosting:sites:list', '--project', project, '--json', '--non-interactive'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`firebase hosting:sites:list が失敗しました: ${(r.stderr || r.error?.message || '').slice(0, 300)}`);
  return r.stdout;
}

/** 出す対象のサイトが本番に存在するか（P-1。無い・読めない・形が想定外なら止める）。run は JSON 文字列を返す関数（tests は差し替える） */
export function checkHostingSitesExist(project, kinds, run = runFirebaseSitesList) {
  const want = [];
  if (kinds.app) want.push(hostingSiteApp(project));
  // app のビルドは CSP の frame-src と枠の src で枠のオリジンを指す。枠のサイトが未作成のまま app を出すと、他人が取れる ID を指してしまう（sec MED-1）。app でも枠の存在を確かめる
  if (kinds.frame || kinds.app) want.push(HOSTING_SITE_FRAME);
  if (want.length === 0) return [];
  let parsed;
  try {
    parsed = JSON.parse(run(project));
  } catch (err) {
    throw new Error(`hosting:sites:list の結果を読めません: ${err.message}`);
  }
  const sites = parsed?.result?.sites ?? parsed?.sites ?? (Array.isArray(parsed?.result) ? parsed.result : null);
  if (!Array.isArray(sites)) throw new Error('hosting:sites:list の結果に sites がありません');
  const ids = sites.map((s) => String(s.siteId ?? s.name ?? '').split('/').pop());
  const missing = want.filter((id) => !ids.includes(id));
  if (missing.length) {
    const hint = missing.includes(HOSTING_SITE_FRAME) ? '（枠のサイトはユーザーの GO で firebase hosting:sites:create を先に実行する。IMPL_PLAN_SITE_AVATAR §5）' : '';
    throw new Error(`Hosting サイト ${missing.join(', ')} が --project ${project} にありません${hint}`);
  }
  return want;
}

/** .env 形式のファイルを順に読み（後が優先）、1 つのキーの値を返す。無ければ undefined */
function readEnvValue(key, files) {
  let value;
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m || m[1] !== key) continue;
      const v = m[2].trim();
      const q = /^(['"])(.*)\1$/.exec(v);
      value = q ? q[2] : v.replace(/\s+#.*$/, '');
    }
  }
  return value;
}

/** functions/.env と functions/.env.<project>（後が優先。firebase CLI と同じ順）から 1 つのキーの値を読む。無ければ undefined */
export function readFunctionsEnvValue(key, project, functionsDir = join(root, 'functions')) {
  return readEnvValue(key, ['.env', `.env.${project}`].map((name) => join(functionsDir, name)));
}

export const LIVE_ENV_FILE = join(root, '.env.live.local');

/**
 * 画面の AI フラグ（VITE_FEATURE_AI_REQUIREMENTS）が .env.live.local に明示されていなければ hosting を送らない。
 * 書き忘れると既定の off でビルドされ、黙って AI の画面が消える（2026-11-26 に worktree の .env.live.local から抜けて本番が off になった）。
 * off を出したいときも off と書く。値は src/features/requirements/aiDraft/aiDraftState.ts の parseAiFlagMode と同じ 3 つだけ
 */
export function checkLiveAiFlag(envFile = LIVE_ENV_FILE) {
  return checkLiveFlag('VITE_FEATURE_AI_REQUIREMENTS', envFile, '今の本番は internal');
}

/** サイトマップの AI 画面のフラグ（VITE_FEATURE_AI_SITEMAP）。checkLiveAiFlag と同じ型（LIVE_SITEMAP_IMPL_PLAN U-F2・影響分析 穴 5） */
export function checkLiveAiSitemapFlag(envFile = LIVE_ENV_FILE) {
  return checkLiveFlag('VITE_FEATURE_AI_SITEMAP', envFile, '法務の記録までは off か internal');
}

/** デザインの AI 画面のフラグ（VITE_FEATURE_AI_DESIGN）。checkLiveAiFlag と同じ型（LIVE_DESIGN_IMPL_PLAN U-F2・段 1 は off を明示） */
export function checkLiveAiDesignFlag(envFile = LIVE_ENV_FILE) {
  return checkLiveFlag('VITE_FEATURE_AI_DESIGN', envFile, '削除の配線と法務の記録までは off');
}

function checkLiveFlag(key, envFile, hint) {
  const raw = readEnvValue(key, [envFile]);
  if (raw === undefined || raw === '') {
    throw new Error(`.env.live.local に ${key} がありません（off / internal / on のどれかを明示して build:live し直す。${hint}）`);
  }
  // 前後の空白も含めて完全一致（dotenv は引用符の中の空白を残し、画面側は off と解釈するため）
  if (!['off', 'internal', 'on'].includes(raw)) throw new Error(`${key}=${raw} は不正です（off / internal / on）`);
  return raw;
}

/**
 * dist-live に焼き込まれた AI フラグ（vite.config.ts の buildMeta が書く build-meta.json）が、期待する値と同じか。
 * .env.live.local をビルド後に書き換えた・シェルの環境変数で上書きされた、を送る前に止める（code review 2026-11-26 Major）
 */
export function checkBuiltAiFlag(expected, dir = join(root, 'dist-live')) {
  checkBuiltFlag('VITE_FEATURE_AI_REQUIREMENTS', 'aiFlag', expected, dir);
}

/** dist-live に焼き込まれたサイトマップの AI フラグ（build-meta.json の aiSitemapFlag）が期待する値と同じか（checkBuiltAiFlag と同じ型） */
export function checkBuiltAiSitemapFlag(expected, dir = join(root, 'dist-live')) {
  checkBuiltFlag('VITE_FEATURE_AI_SITEMAP', 'aiSitemapFlag', expected, dir);
}

/** dist-live に焼き込まれたデザインの AI フラグ（build-meta.json の aiDesignFlag）が期待する値と同じか（checkBuiltAiFlag と同じ型） */
export function checkBuiltAiDesignFlag(expected, dir = join(root, 'dist-live')) {
  checkBuiltFlag('VITE_FEATURE_AI_DESIGN', 'aiDesignFlag', expected, dir);
}

function checkBuiltFlag(key, metaKey, expected, dir) {
  const file = join(dir, 'build-meta.json');
  if (!existsSync(file)) throw new Error('dist-live/build-meta.json がありません（npm run build:live し直す）');
  let meta;
  try {
    meta = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('dist-live/build-meta.json が読めません（npm run build:live し直す）');
  }
  if (meta?.[metaKey] !== expected) {
    throw new Error(`dist-live は ${key}=${meta?.[metaKey]} でビルドされています（.env.live.local は ${expected}。シェルの環境変数・他の .env を確かめて build:live し直す）`);
  }
}

export const AI_LEGAL_CLEARANCE_FILE = join(root, 'docs', 'legal', 'AI_REQUIREMENTS_LEGAL_CLEARANCE.md');

/**
 * AI 下書きのお客様公開（MODE=on）は法務済みの記録が無ければ送らない（AI_REQUIREMENTS_PLAN.md §5 L-c・T-11・SEC-H1）。
 * 値の解釈は functions/src/ai/flags.ts の parseMode と同じ（前後の空白を除いて小文字）。internal・off・未設定は通す
 */
export function checkAiLegalClearance(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, purgeWiring = true } = {}) {
  const mode = String(readFunctionsEnvValue('AI_REQUIREMENTS_MODE', project, functionsDir) ?? '').trim().toLowerCase();
  if (mode === 'on' && !existsSync(legalFile)) {
    throw new Error('AI_REQUIREMENTS_MODE=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md（法務の結論の記録）がありません。internal までにするか、ユーザーの承認後に記録を作ってから出す');
  }
  checkAiSitemapLegalClearance(project, { functionsDir, legalFile, purgeWiring });
  checkAiDesignLegalClearance(project, { functionsDir, legalFile, purgeWiring });
  checkDiagnosisGuard(project, { functionsDir, legalFile, purgeWiring });
  checkDesignStudioGuard(project, { functionsDir, legalFile, purgeWiring });
  checkStudioImagesGuard(project, { functionsDir, legalFile, purgeWiring });
  checkStudioHtmlIoGuard(project, { functionsDir, legalFile, purgeWiring });
  return mode;
}

/**
 * 法務の記録に、対象 scope の行があるか（sec M-3）。行の先頭から `AI-SCOPE:` で始まり、カンマ区切りの対象のどれかが scope と完全一致するときだけ true。
 * 散文の中の言及・行頭の飾り（- や `）・`sitemap-draft` のような別の語・コードブロック（``` / ~~~ の中＝書き方の例）は数えない（sec L-3）
 */
export function hasAiScopeLine(text, scope) {
  let fence = null;
  for (const line of String(text).split(/\r?\n/)) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = /^AI-SCOPE:[ \t]*(.*?)[ \t]*$/.exec(line);
    if (m && m[1].split(',').map((s) => s.trim()).includes(scope)) return true;
  }
  return false;
}

/**
 * サイトマップの AI 下書きの関門（AI_SITEMAP_MODE。LIVE_SITEMAP_AI.md §7・IMPL_PLAN sec M-3・AI_DRAFT_PURGE.md §8.2 G-2・G-3）。off・未設定・不明な値（parseMode では off）は通す。
 * internal・on は保持日数（AI_SITEMAP_RETENTION_DAYS が 1〜400 の整数）と削除の配線（src と lib に 'sitemap'・purgeAiDraftOutputs の export）を要求する。
 * on はさらに法務の記録に行 `AI-SCOPE: sitemap` を要求する（ファイルの有無だけだと、要件定義書の法務が先に済んだ時点でサイトマップも通ってしまう）
 */
export function checkAiSitemapLegalClearance(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, purgeWiring = true } = {}) {
  const mode = String(readFunctionsEnvValue('AI_SITEMAP_MODE', project, functionsDir) ?? '').trim().toLowerCase();
  if (mode !== 'internal' && mode !== 'on') return mode;
  if (mode === 'on') {
    const text = existsSync(legalFile) ? readFileSync(legalFile, 'utf8') : null;
    if (text === null || !hasAiScopeLine(text, 'sitemap')) {
      throw new Error('AI_SITEMAP_MODE=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: sitemap」（サイトマップの法務の結論）がありません。internal までにするか、ユーザーの承認後に記録してから出す');
    }
  }
  checkRetentionDays('AI_SITEMAP_MODE', mode, 'AI_SITEMAP_RETENTION_DAYS', project, functionsDir);
  try {
    checkAiPurgeWiring(functionsDir, 'sitemap', { purgeWiring });
  } catch (e) {
    throw new Error(`AI_SITEMAP_MODE=${mode} ですが削除の配線（purgeAiDraftOutputs）を確認できません: ${e.message}。削除ジョブの配線の前に internal / on にしない`);
  }
  return mode;
}

export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 400;

/**
 * 保持日数の解釈（AI_DRAFT_PURGE.md §3.1・§8.2 G-3）。functions/src/ai/purge.ts の parseRetentionDays と同じ規則を JS で持つ
 * （関門は TS を import しない。一致は tests/unit/aiPurgeCases.mjs の表で両方を試して固定する）。
 * 文字列だけ・前後の空白を除く・10 進の数字だけ（符号・小数点・指数・16 進は不可）・1〜400。それ以外は null。既定値なし
 */
export function parseRetentionDays(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= RETENTION_MIN_DAYS && n <= RETENTION_MAX_DAYS ? n : null;
}

/** mode が internal / on のとき、保持日数の環境変数が正しい整数でなければ止める（G-3。env だけで判定するのでビルド前の早い検査でも止まる） */
function checkRetentionDays(modeKey, mode, daysKey, project, functionsDir) {
  const raw = readFunctionsEnvValue(daysKey, project, functionsDir);
  if (parseRetentionDays(raw) === null) {
    throw new Error(`${modeKey}=${mode} ですが ${daysKey}（生出力の保持日数）が ${RETENTION_MIN_DAYS}〜${RETENTION_MAX_DAYS} の整数ではありません（未設定・小数・範囲外。コードに既定値は無い）。functions/.env.${project} に書いてから出す`);
  }
}

/**
 * JS / TS のコメントだけを空白に置き換える（文字列・テンプレートリテラルの中身は残す）。コメントアウトした配線を配線と数えないため（DT-27）。
 * 正規表現リテラルは扱わない（検査する purge.ts・index.ts の宣言の形には要らない。読み違えても配線が「無い」側＝拒否に倒れる）
 */
export function stripJsComments(src) {
  const s = String(src);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (c === '/' && n === '/') {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = s.indexOf('*/', i + 2);
      const stop = end === -1 ? s.length : end + 2;
      out += s.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\\') j++;
        else if (c !== '`' && s[j] === '\n') break;
        j++;
      }
      out += s.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const PURGE_FN = 'purgeAiDraftOutputs';
const PURGE_TARGETS = 'AI_DRAFT_PURGE_TARGETS';

/** src/ai/purge.ts（コメントを除いた本文）が `export const AI_DRAFT_PURGE_TARGETS ... = [ ... 'design' ... ]` を持つか */
export function sourceHasPurgeTarget(src, target = 'design') {
  const body = stripJsComments(src);
  const m = new RegExp(`\\bexport\\s+const\\s+${PURGE_TARGETS}\\b[^=;]*=\\s*\\[([^\\]]*)\\]`).exec(body);
  if (!m) return false;
  return [...m[1].matchAll(/(['"`])([^'"`]*)\1/g)].some((x) => x[2] === target);
}

/** export の一覧（`a`・`a as b`・`a: b`）から公開される名前を取り出す */
function exportedNames(list) {
  return list.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
    const asName = /^(?:[A-Za-z_$][\w$]*\s+as\s+)?([A-Za-z_$][\w$]*)$/.exec(x);
    const renamed = /^[A-Za-z_$][\w$]*\s*:\s*([A-Za-z_$][\w$]*)$/.exec(x);
    return asName ? asName[1] : renamed ? renamed[1] : null;
  });
}

/**
 * src/index.ts（コメントを除いた本文）が purgeAiDraftOutputs を export しているか。
 * 認める形: `export const|let|function purgeAiDraftOutputs`・`export const { ..., purgeAiDraftOutputs, ... } = x`・`export { ..., purgeAiDraftOutputs, ... }`（`x as purgeAiDraftOutputs` を含む。`export type { }` は数えない）
 */
export function sourceExportsPurge(src, name = PURGE_FN) {
  const body = stripJsComments(src);
  if (new RegExp(`\\bexport\\s+(?:const|let|var|async\\s+function|function)\\s+${name}\\b`).test(body)) return true;
  for (const m of body.matchAll(/\bexport\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) if (exportedNames(m[1]).includes(name)) return true;
  for (const m of body.matchAll(/\bexport\s*\{([^}]*)\}/g)) if (exportedNames(m[1]).includes(name)) return true;
  return false;
}

/**
 * ビルド済みの lib/index.js（tsc の CommonJS）の本文に、purgeAiDraftOutputs へ値を入れる文（`exports.purgeAiDraftOutputs = <void 0・exports. 以外>`）か
 * re-export の getter があるか。lib/index.js は import しない（initializeApp・setGlobalOptions などの副作用を deploy の検査で起こさない）
 */
export function builtIndexExportsPurge(js, name = PURGE_FN) {
  const body = stripJsComments(js);
  const assign = new RegExp(`\\bexports\\.${name}\\s*=(?!\\s*void\\s+0\\b)(?!\\s*exports\\.)\\s*\\S`);
  const getter = new RegExp(`Object\\.defineProperty\\(\\s*exports\\s*,\\s*(['"])${name}\\1\\s*,\\s*\\{[^}]*\\bget\\b`);
  return assign.test(body) || getter.test(body);
}

/**
 * ビルド済みの lib/ai/purge.js だけを新しいキャッシュで require して AI_DRAFT_PURGE_TARGETS を読む（配列でなければ null）。
 * firebase-functions を読み込もうとしたら拒否する（関数の定義・副作用を検査の中で起こさない。対象の定数は firebase-functions に依存しないモジュールに置く）
 */
export function readBuiltPurgeTargets(functionsDir) {
  const file = join(functionsDir, 'lib', 'ai', 'purge.js');
  if (!existsSync(file)) throw new Error('functions/lib/ai/purge.js がありません（AI_DRAFT_PURGE_TARGETS がビルドに入っていない）');
  const req = createRequire(join(functionsDir, 'package.json'));
  const libDirs = [resolve(functionsDir, 'lib'), realpathSync(join(functionsDir, 'lib'))].map((d) => d + sep);
  const dropLib = () => {
    for (const k of Object.keys(req.cache)) if (libDirs.some((d) => resolve(k).startsWith(d))) delete req.cache[k];
  };
  const origLoad = Module._load;
  let blocked = null;
  Module._load = function load(request, ...rest) {
    if (/^firebase-functions(?:\/|$)/.test(String(request))) {
      blocked = String(request);
      throw new Error(`blocked: ${request}`);
    }
    return origLoad.call(this, request, ...rest);
  };
  let mod;
  let loadError = null;
  try {
    dropLib();
    mod = req(file);
  } catch (e) {
    loadError = e;
  } finally {
    Module._load = origLoad;
    dropLib();
  }
  if (blocked) throw new Error(`functions/lib/ai/purge.js が ${blocked} を読み込みます（AI_DRAFT_PURGE_TARGETS は firebase-functions に依存しないモジュールに置く）`);
  if (loadError) throw new Error(`functions/lib/ai/purge.js が読めません: ${loadError.message}`);
  const targets = mod?.[PURGE_TARGETS];
  return Array.isArray(targets) ? targets.filter((x) => typeof x === 'string') : null;
}

/**
 * 削除の配線（AI_DRAFT_PURGE.md §8.2 G-1。Q-10・DS-17・DT-27）。src（コメントを除く）を先に、ビルド済みの lib を後に確かめる。対象名（'sitemap'・'design'）は引数。
 * 片方だけ（古い lib に配線が残る・src にだけ在る）は拒否。purgeWiring:false は lib の検査を省く（ビルド前の早い検査用。main() はビルド後に true でもう一度呼ぶ）
 */
export function checkAiPurgeWiring(functionsDir, target, { purgeWiring = true } = {}) {
  const read = (rel) => {
    const f = join(functionsDir, ...rel.split('/'));
    return existsSync(f) ? readFileSync(f, 'utf8') : null;
  };
  const purgeSrc = read('src/ai/purge.ts');
  if (purgeSrc === null || !sourceHasPurgeTarget(purgeSrc, target)) {
    throw new Error(`functions/src/ai/purge.ts の AI_DRAFT_PURGE_TARGETS に '${target}' がありません`);
  }
  const indexSrc = read('src/index.ts');
  if (indexSrc === null || !sourceExportsPurge(indexSrc)) {
    throw new Error('functions/src/index.ts が purgeAiDraftOutputs を export していません');
  }
  if (!purgeWiring) return;
  const targets = readBuiltPurgeTargets(functionsDir);
  if (!targets || !targets.includes(target)) {
    throw new Error(`functions/lib/ai/purge.js の AI_DRAFT_PURGE_TARGETS に '${target}' がありません（lib が古い。functions をビルドし直す）`);
  }
  const indexJs = read('lib/index.js');
  if (indexJs === null || !builtIndexExportsPurge(indexJs)) {
    throw new Error('functions/lib/index.js が purgeAiDraftOutputs を export していません（lib が古い。functions をビルドし直す）');
  }
}

/** デザインの AI 文言の削除の配線（checkAiPurgeWiring(dir, 'design') と同じ。既存の呼び出し・テストの名前を残す） */
export function checkAiDesignPurgeWiring(functionsDir, { purgeWiring = true } = {}) {
  checkAiPurgeWiring(functionsDir, 'design', { purgeWiring });
}

/**
 * デザインの AI 文言の関門（AI_DESIGN_MODE。LIVE_DESIGN_IMPL_PLAN Q-10・DS-17）。off・未設定・不明な値（parseMode では off）は通す。
 * internal は保持日数（AI_DESIGN_RETENTION_DAYS。G-3）と削除の配線を要求し、on はさらに法務の記録に行 `AI-SCOPE: design` を要求する（要件定義書・サイトマップの記録だけでは通さない）
 */
export function checkAiDesignLegalClearance(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, purgeWiring = true } = {}) {
  const mode = String(readFunctionsEnvValue('AI_DESIGN_MODE', project, functionsDir) ?? '').trim().toLowerCase();
  if (mode !== 'internal' && mode !== 'on') return mode;
  if (mode === 'on') {
    const text = existsSync(legalFile) ? readFileSync(legalFile, 'utf8') : null;
    if (text === null || !hasAiScopeLine(text, 'design')) {
      throw new Error('AI_DESIGN_MODE=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: design」（デザインの法務の結論）がありません。internal までにするか、ユーザーの承認後に記録してから出す');
    }
  }
  checkRetentionDays('AI_DESIGN_MODE', mode, 'AI_DESIGN_RETENTION_DAYS', project, functionsDir);
  try {
    checkAiDesignPurgeWiring(functionsDir, { purgeWiring });
  } catch (e) {
    throw new Error(`AI_DESIGN_MODE=${mode} ですが削除の配線（purgeAiDraftOutputs）を確認できません: ${e.message}。削除ジョブの配線の前に internal / on にしない`);
  }
  return mode;
}

/**
 * 診断の AI の関門（AI_DIAGNOSIS_MODE。LIVE_STAGES_5_8_DATA.md §7.3 checkDiagnosisGuard・NC-D1）。fail closed。
 * off（本番の既定）・未設定・不明な値（parseMode では off）は通す。internal・on は **internal から**次を全部要求する
 * （公開テキストでも国外の AI へ送るため、デザインより厳しい）: 法務の記録の行 `AI-SCOPE: diagnosis`・保持日数 AI_DIAGNOSIS_RETENTION_DAYS（1〜400）・
 * 削除の配線（src と lib の AI_DRAFT_PURGE_TARGETS に 'diagnosis'・purgeAiDraftOutputs の export）。戻り値は読んだ mode の文字列
 */
export function checkDiagnosisGuard(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, purgeWiring = true } = {}) {
  const mode = String(readFunctionsEnvValue('AI_DIAGNOSIS_MODE', project, functionsDir) ?? '').trim().toLowerCase();
  if (mode !== 'internal' && mode !== 'on') return mode;
  const text = existsSync(legalFile) ? readFileSync(legalFile, 'utf8') : null;
  if (text === null || !hasAiScopeLine(text, 'diagnosis')) {
    throw new Error(`AI_DIAGNOSIS_MODE=${mode} ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: diagnosis」（診断の法務の結論）がありません。off のままにするか、ユーザーの承認後に記録してから出す`);
  }
  checkRetentionDays('AI_DIAGNOSIS_MODE', mode, 'AI_DIAGNOSIS_RETENTION_DAYS', project, functionsDir);
  try {
    checkAiPurgeWiring(functionsDir, 'diagnosis', { purgeWiring });
  } catch (e) {
    throw new Error(`AI_DIAGNOSIS_MODE=${mode} ですが削除の配線（purgeAiDraftOutputs）を確認できません: ${e.message}。削除ジョブの配線の前に internal / on にしない`);
  }
  return mode;
}

// ---------------- ライブ営業プレゼン（PRESENT_AI_MODE。docs/design/PRESENT_LIVE_PLAN.md §4・§5・§8 U5・NC-1・NC-3） ----------------
// 値の解釈は functions/src/present/flags.ts・cost.ts と同じ（関門は TS を import しない。一致は tests/rules/present-guard.test.mjs で固定する）

/** TTL policy（expireAt）が ACTIVE でなければ on にしない collection group（functions/src/ai/shared/presentContract.ts PRESENT_TTL_GROUPS と同じ 5 件） */
export const PRESENT_TTL_GROUPS = ['presentRuns', 'presentParts', 'presentVariants', 'presentBlobs', 'presentReservations'];
export const PRESENT_TTL_FIELD = 'expireAt';
export const PRESENT_STITCH_SECRET = 'STITCH_API_KEY';
/** 0.67.0: PRESENT_DESIGN_PROVIDER=gemini のときに要る Secret（flags.ts presentWorkerSecretNames も provider=gemini のときだけ結ぶ） */
export const PRESENT_GEMINI_SECRET = 'GEMINI_API_KEY';
/** 0.67.0: provider=gemini のときに法務の記録へ要る行（AI-SCOPE: present-gemini。「present」とは別の行） */
export const PRESENT_GEMINI_SCOPE = 'present-gemini';
/** 0.69.0: provider=image2html のときに更に要る行（お客様の写真を Gemini へ送る） */
export const PRESENT_IMAGE2HTML_SCOPE = 'present-image2html';

/** PRESENT_DESIGN_PROVIDER の値。未設定・空は stitch。stitch / gemini 以外（綴り違い）は throw（実行時は stitch に倒れるが、意図せず戻ったまま出さない） */
export function parsePresentProviderStrict(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'stitch') return 'stitch';
  if (v === 'gemini') return 'gemini';
  if (v === 'image2html') return 'image2html';
  throw new Error(`PRESENT_DESIGN_PROVIDER=${raw} は不正です（stitch / gemini / image2html）`);
}

/** gcloud を 1 回だけ呼ぶ（読み取りのみ。--project を必ず渡す。既定のプロジェクトに頼らない）。Windows の gcloud は .cmd なので shell 経由（引数は固定の文字列と検査済みの ID だけ） */
export function runGcloud(args) {
  const r = spawnSync('gcloud', args, { encoding: 'utf8', shell: process.platform === 'win32', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? '', error: r.error ? String(r.error.code ?? 'spawn-error') : null };
}

/** gcloud の JSON 出力を読む（失敗・JSON でない・配列でない → throw。出力の中身はメッセージへ出さない） */
function gcloudJson(exec, args, what, label = 'PRESENT_AI_MODE=on') {
  let r;
  try {
    r = exec(args);
  } catch {
    r = { status: null, stdout: '', error: 'exec-throw' };
  }
  if (!r || r.status !== 0) {
    throw new Error(`${label} ですが ${what} を確認できません（gcloud が無い・未ログイン・権限なし・失敗。status=${r?.status ?? 'null'}${r?.error ? ` ${r.error}` : ''}）。確認できるまで on にしない`);
  }
  let v;
  try {
    v = JSON.parse(r.stdout || '[]');
  } catch {
    throw new Error(`${label} ですが ${what} の gcloud の出力が JSON ではありません`);
  }
  if (!Array.isArray(v)) throw new Error(`${label} ですが ${what} の gcloud の出力が一覧ではありません`);
  return v;
}

/** PRESENT_AI_MODE の値。未設定・空は off。off / mock / on 以外（綴り違い）は throw（実行時は off に倒れるが、黙って off で出さない） */
export function parsePresentModeStrict(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === '') return 'off';
  if (v === 'off' || v === 'mock' || v === 'on') return v;
  throw new Error(`PRESENT_AI_MODE=${raw} は不正です（off / mock / on）`);
}

/** flags.ts parsePresentTtlHours と同じ（10 進の整数 1〜72、または 'none'＝期限なし）。不正なら null */
export function parsePresentTtlHours(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (s.toLowerCase() === 'none') return 'none';
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 1 && n <= 72 ? n : null;
}

/** cost.ts parsePositive と同じ（正の有限数の 10 進。0・負・空・指数表記は不正）。不正なら null */
export function parsePresentPositive(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** `gcloud firestore fields ttls list --format=json` の結果から、ACTIVE でない（無い）group を返す */
export function missingActiveTtlGroups(fields, groups = PRESENT_TTL_GROUPS, field = PRESENT_TTL_FIELD) {
  const active = new Set();
  for (const f of fields) {
    const m = /\/collectionGroups\/([^/]+)\/fields\/([^/]+)$/.exec(String(f?.name ?? ''));
    if (m && m[2] === field && f?.ttlConfig?.state === 'ACTIVE') active.add(m[1]);
  }
  return groups.filter((g) => !active.has(g));
}

/**
 * ライブ営業プレゼンの関門。返り値は mode。off（未設定）は何も見ない。mock は TTL 時間だけ（外部へ送らない・Secret 不要）。
 * on: 費用の params・TTL 時間・法務の行「AI-SCOPE: present」・src の Secret の結び付け・Secret の有効な版・TTL policy 5 件 ACTIVE。
 * mode は firebase-tools が discovery に渡すのと同じ functions/.env・.env.<project> から読む（シェルの環境変数は discovery に届かない。
 * firebase-tools 15.35 lib/deploy/functions/prepare.js:542-551・runtimes/node/index.js:116-123）
 */
export function checkPresentGuard(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, exec = runGcloud } = {}) {
  const env = (k) => readFunctionsEnvValue(k, project, functionsDir);
  const mode = parsePresentModeStrict(env('PRESENT_AI_MODE'));
  if (mode === 'off') return mode;
  if (parsePresentTtlHours(env('PRESENT_RUN_TTL_HOURS')) === null) {
    throw new Error(`PRESENT_AI_MODE=${mode} ですが PRESENT_RUN_TTL_HOURS が 1〜72 の整数または none（期限なし）ではありません（functions/.env.${project} に書く）`);
  }
  if (mode === 'mock') return mode;
  const badCost = ['PRESENT_JPY_PER_USD', 'PRESENT_STITCH_JPY_PER_SCREEN'].filter((k) => parsePresentPositive(env(k)) === null);
  if (badCost.length) throw new Error(`PRESENT_AI_MODE=on ですが費用の params（${badCost.join(', ')}）が正の数ではありません（functions/.env.${project}。値の変更はユーザー確認）`);
  const legalText = existsSync(legalFile) ? readFileSync(legalFile, 'utf8') : '';
  if (!hasAiScopeLine(legalText, 'present')) {
    throw new Error('PRESENT_AI_MODE=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: present」（ライブ営業プレゼンの法務の結論。NC-3）がありません。mock までにするか、ユーザーの判断の記録後に出す');
  }
  const provider = parsePresentProviderStrict(env('PRESENT_DESIGN_PROVIDER'));
  // 0.67.0 sec M3: Gemini（Google への実データの送信・Chromium でのサーバ描画）は別の法務の結論が要る。Stitch 用の「present」の行では通さない
  const usesGemini = provider === 'gemini' || provider === 'image2html';
  if (usesGemini && !hasAiScopeLine(legalText, PRESENT_GEMINI_SCOPE)) {
    throw new Error(`PRESENT_DESIGN_PROVIDER=${provider} ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: ${PRESENT_GEMINI_SCOPE}」（Gemini へのデータ送信の法務の結論）がありません。stitch のままにするか、ユーザーの判断の記録後に出す`);
  }
  if (provider === 'image2html' && !hasAiScopeLine(legalText, PRESENT_IMAGE2HTML_SCOPE)) {
    throw new Error(`PRESENT_DESIGN_PROVIDER=image2html ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: ${PRESENT_IMAGE2HTML_SCOPE}」（お客様の写真を Gemini へ送ることの記録）がありません。ユーザーの判断の記録後に出す`);
  }
  const flagsSrc = join(functionsDir, 'src', 'present', 'flags.ts');
  if (!existsSync(flagsSrc) || !stripJsComments(readFileSync(flagsSrc, 'utf8')).includes(`'${PRESENT_STITCH_SECRET}'`)) {
    throw new Error(`PRESENT_AI_MODE=on ですが functions/src/present/flags.ts が worker に ${PRESENT_STITCH_SECRET} を結んでいません`);
  }
  if (usesGemini && !stripJsComments(readFileSync(flagsSrc, 'utf8')).includes(`'${PRESENT_GEMINI_SECRET}'`)) {
    throw new Error(`PRESENT_DESIGN_PROVIDER=${provider} ですが functions/src/present/flags.ts が worker に ${PRESENT_GEMINI_SECRET} を結んでいません`);
  }
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error(`--project ${project} は gcloud に渡せる ID の形ではありません`);
  const versions = gcloudJson(exec, ['secrets', 'versions', 'list', PRESENT_STITCH_SECRET, '--project', project, '--filter=state=ENABLED', '--format=json'], `Secret ${PRESENT_STITCH_SECRET}`);
  if (versions.length === 0) throw new Error(`PRESENT_AI_MODE=on ですが Secret ${PRESENT_STITCH_SECRET} に有効な版がありません（NC-1。ユーザーが Secret Manager に作る）`);
  if (usesGemini) {
    const gv = gcloudJson(exec, ['secrets', 'versions', 'list', PRESENT_GEMINI_SECRET, '--project', project, '--filter=state=ENABLED', '--format=json'], `Secret ${PRESENT_GEMINI_SECRET}`, `PRESENT_DESIGN_PROVIDER=${provider}`);
    if (gv.length === 0) throw new Error(`PRESENT_DESIGN_PROVIDER=${provider} ですが Secret ${PRESENT_GEMINI_SECRET} に有効な版がありません（Secret Manager に作る。stitch へ戻すなら PRESENT_DESIGN_PROVIDER=stitch）`);
  }
  const fields = gcloudJson(exec, ['firestore', 'fields', 'ttls', 'list', '--project', project, '--format=json'], 'TTL policy');
  const missing = missingActiveTtlGroups(fields);
  if (missing.length) throw new Error(`PRESENT_AI_MODE=on ですが TTL policy（${PRESENT_TTL_FIELD}）が ACTIVE ではない collection group があります: ${missing.join(', ')}（5 件すべて ACTIVE になってから on にする）`);
  return mode;
}

// ---------------- デザインスタジオのページごと AI 3 案（STUDIO_AI_MODE。DATA_STUDIO_AI_DESIGN §12・THREAT T-13・T-14・IMPL_PLAN U5） ----------------
// 値の解釈は functions/src/studioAi/flags.ts と同じ。既存の checkAiDesignLegalClearance（AI_DESIGN_MODE。文言の AI）は変えない
export const STUDIO_AI_COLLECTIONS_EXPECTED = ['studioAi', 'studioAiTargetLog', 'studioAiPages', 'studioAiRuns'];
// F2: スタジオ worker は image2html（Claude + Gemini）。Stitch は要求しない（present の worker は引き続き STITCH_API_KEY を要る＝PRESENT_STITCH_SECRET）
export const STUDIO_SECRETS = ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY'];
export const STUDIO_PURGE_FN = 'purgeStudioAiProject';
export const STUDIO_SWEEP_FN = 'sweepStudioAiRuns';
export const STUDIO_RETENTION_FILE = join(root, 'docs', 'design', 'DATA_RETENTION_DRAFT.md');
export const STUDIO_PURGE_MARKER = /^STUDIO-AI-PURGE:/m;

/** STUDIO_AI_MODE の値。未設定・空は off。off / internal / on 以外は throw（綴り違いを黙って off にしない）。on はお客様へ出す（IMPL_PLAN_STUDIO_AI_ONLY U7。関門は checkDesignStudioGuard） */
export function parseStudioModeStrict(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return 'off';
  if (v === 'internal' || v === 'on') return v;
  throw new Error(`STUDIO_AI_MODE=${raw} は不正です（off / internal / on）`);
}

/** flags.ts parseAllowlist と同じ（カンマ区切り・重複除去・ID の形だけ） */
export function parseStudioAllowlist(raw) {
  return [...new Set(String(raw ?? '').split(',').map((x) => x.trim()).filter((x) => /^[A-Za-z0-9_-]{1,128}$/.test(x)))];
}

/** src のコメントを除いた本文から `STUDIO_AI_PROJECT_COLLECTIONS = [ ... ]` の文字列を読む（無ければ null） */
export function sourceStudioCollections(src) {
  const m = /\bexport\s+const\s+STUDIO_AI_PROJECT_COLLECTIONS\b[^=;]*=\s*\[([^\]]*)\]/.exec(stripJsComments(src));
  return m ? [...m[1].matchAll(/(['"`])([^'"`]*)\1/g)].map((x) => x[2]) : null;
}

/** ビルド済みの lib/ai/shared/<name>.js だけを読んで export の配列を返す（firebase-functions を読み込もうとしたら拒否＝副作用を起こさない） */
export function readBuiltStringArray(functionsDir, fileName, exportName) {
  const rel = `functions/lib/ai/shared/${fileName}`;
  const file = join(functionsDir, 'lib', 'ai', 'shared', fileName);
  if (!existsSync(file)) throw new Error(`${rel} がありません（lib が古い。functions をビルドし直す）`);
  const req = createRequire(join(functionsDir, 'package.json'));
  const origLoad = Module._load;
  let mod;
  try {
    delete req.cache[file];
    Module._load = function load(request, ...rest) {
      if (/^firebase-functions(?:\/|$)/.test(String(request))) throw new Error(`blocked: ${request}`);
      return origLoad.call(this, request, ...rest);
    };
    mod = req(file);
  } catch (e) {
    throw new Error(`${rel} が読めません: ${e.message}`);
  } finally {
    Module._load = origLoad;
    delete req.cache[file];
  }
  const v = mod?.[exportName];
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null;
}

/** ビルド済みの lib/ai/shared/studioAiContract.js の STUDIO_AI_PROJECT_COLLECTIONS */
export function readBuiltStudioCollections(functionsDir) {
  return readBuiltStringArray(functionsDir, 'studioAiContract.js', 'STUDIO_AI_PROJECT_COLLECTIONS');
}

const sameSetSorted = (a, b) => Array.isArray(a) && a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

/** 削除の配線（C-13c・DATA §12 ⑤）: export・コレクションの一致・runbook の印・日次の片付けの段。purgeWiring:false は lib の検査を省く */
export function checkStudioPurgeWiring(functionsDir, { retentionFile = STUDIO_RETENTION_FILE, purgeWiring = true } = {}) {
  const read = (rel) => {
    const f = join(functionsDir, ...rel.split('/'));
    return existsSync(f) ? readFileSync(f, 'utf8') : null;
  };
  const idx = read('src/index.ts');
  if (idx === null || !sourceExportsPurge(idx, STUDIO_PURGE_FN)) throw new Error(`functions/src/index.ts が ${STUDIO_PURGE_FN} を export していません`);
  const contract = read('src/ai/shared/studioAiContract.ts');
  if (contract === null || !sameSetSorted(sourceStudioCollections(contract), STUDIO_AI_COLLECTIONS_EXPECTED)) {
    throw new Error(`functions/src/ai/shared/studioAiContract.ts の STUDIO_AI_PROJECT_COLLECTIONS が関門の期待値（${STUDIO_AI_COLLECTIONS_EXPECTED.join(', ')}）と一致しません（新しいコレクションを足したら削除と関門の両方を直す）`);
  }
  if (!existsSync(retentionFile) || !STUDIO_PURGE_MARKER.test(readFileSync(retentionFile, 'utf8'))) {
    throw new Error('docs/design/DATA_RETENTION_DRAFT.md に行頭が「STUDIO-AI-PURGE:」の行（案件の削除手順にスタジオ AI の一括削除を含める）がありません');
  }
  const ai = read('src/ai/index.ts');
  if (ai === null || !new RegExp(`\\b${STUDIO_SWEEP_FN}\\s*\\(`).test(stripJsComments(ai))) {
    throw new Error(`functions/src/ai/index.ts の purgeAiDraftOutputs に ${STUDIO_SWEEP_FN}（lease 切れの run の片付けの段）の呼び出しがありません`);
  }
  if (!purgeWiring) return;
  const libIdx = read('lib/index.js');
  if (libIdx === null || !builtIndexExportsPurge(libIdx, STUDIO_PURGE_FN)) throw new Error(`functions/lib/index.js が ${STUDIO_PURGE_FN} を export していません（lib が古い。functions をビルドし直す）`);
  const cols = readBuiltStudioCollections(functionsDir);
  if (!sameSetSorted(cols, STUDIO_AI_COLLECTIONS_EXPECTED)) throw new Error('functions/lib の STUDIO_AI_PROJECT_COLLECTIONS が関門の期待値と一致しません（lib が古い。functions をビルドし直す）');
  const libAi = read('lib/ai/index.js');
  if (libAi === null || !new RegExp(`\\b${STUDIO_SWEEP_FN}\\)?\\s*\\(`).test(stripJsComments(libAi))) throw new Error(`functions/lib/ai/index.js に ${STUDIO_SWEEP_FN} の呼び出しがありません（lib が古い）`);
}

/**
 * ビルド済みの lib（functions/lib/studioAi/page.js）の studioRedactUsesKnownNames() を別プロセスで呼び、true のときだけ true。
 * ソースの文字列一致ではなく「動いている関数が登録名のカナリアを伏せるか」を見る（U2 の配線。読めない・偽・例外は false）
 */
export function studioRedactWiringOk(functionsDir = join(root, 'functions')) {
  const file = join(functionsDir, 'lib', 'studioAi', 'page.js');
  if (!existsSync(file)) return false;
  const code = 'try{const m=require(process.argv[1]);process.stdout.write(typeof m.studioRedactUsesKnownNames==="function"&&m.studioRedactUsesKnownNames()===true?"OK":"NG")}catch(e){process.stdout.write("NG")}';
  const r = spawnSync(process.execPath, ['-e', code, file], { encoding: 'utf8', timeout: 60_000 });
  return r.status === 0 && String(r.stdout).trim() === 'OK';
}

// ---------------- スタジオ AI の画像（STUDIO_AI_IMAGES。IMPL_PLAN_STUDIO_IMAGES_PINS U0d・SO2-SEC-15・SO2-TEST-15） ----------------
export const DESIGN_PIN_COLLECTIONS_EXPECTED = ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate'];
export const STUDIO_IMAGES_SCOPE = 'studio-images';
export const STUDIO_IMAGES_RETENTION_MARKER = /^STUDIO-IMAGES-PINS-RETENTION:/m;

/** STUDIO_AI_IMAGES の値。未設定・空は off。off / on 以外は throw（綴り違いを黙って off にしない。functions/src/studioAi/flags.ts は不明を off に倒す） */
export function parseStudioImagesStrict(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return 'off';
  if (v === 'on') return 'on';
  throw new Error(`STUDIO_AI_IMAGES=${raw} は不正です（off / on）`);
}

/** src のコメントを除いた本文から `DESIGN_PIN_COLLECTIONS = [ ... ]` の文字列を読む（無ければ null） */
export function sourceDesignPinCollections(src) {
  const m = /\bexport\s+const\s+DESIGN_PIN_COLLECTIONS\b[^=;]*=\s*\[([^\]]*)\]/.exec(stripJsComments(src));
  return m ? [...m[1].matchAll(/(['"`])([^'"`]*)\1/g)].map((x) => x[2]) : null;
}

/**
 * 画像の関門。返り値は mode（off / on）。値の綴り違いは常に throw。
 * on: ①法務の行「AI-SCOPE: studio-images」②STUDIO_AI_MODE が off でない（画像だけ動かさない）③DATA_RETENTION の印（STUDIO-IMAGES-PINS-RETENTION:）
 * ④functions/src と lib（purgeWiring が true のときだけ lib）の DESIGN_PIN_COLLECTIONS が期待値と一致（ピンの purge の配線漏れ）。on のとき、または pinsWiring: true のとき（deploy の本流は常にこれを付ける＝ピンは画像の関門と無関係に出るため）
 */
export function checkStudioImagesGuard(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, retentionFile = STUDIO_RETENTION_FILE, purgeWiring = true, pinsWiring = false } = {}) {
  const env = (k) => readFunctionsEnvValue(k, project, functionsDir);
  const mode = parseStudioImagesStrict(env('STUDIO_AI_IMAGES'));
  if (mode === 'on') {
    if (!existsSync(legalFile) || !hasAiScopeLine(readFileSync(legalFile, 'utf8'), STUDIO_IMAGES_SCOPE)) {
      throw new Error(`STUDIO_AI_IMAGES=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: ${STUDIO_IMAGES_SCOPE}」（画像の取得・保存の法務の記録）がありません。off のままにするか、ユーザーの判断の記録後に出す`);
    }
    if (parseStudioModeStrict(env('STUDIO_AI_MODE')) === 'off') {
      throw new Error('STUDIO_AI_IMAGES=on ですが STUDIO_AI_MODE が off です（スタジオ AI が止まっている間は画像だけを動かさない。STUDIO_AI_MODE を internal / on にするか画像を off に戻す）');
    }
  }
  const wiring = mode === 'on' || pinsWiring;
  if (wiring) {
    if (!existsSync(retentionFile) || !STUDIO_IMAGES_RETENTION_MARKER.test(readFileSync(retentionFile, 'utf8'))) {
      throw new Error('docs/design/DATA_RETENTION_DRAFT.md に行頭が「STUDIO-IMAGES-PINS-RETENTION:」の行（画像・ピンの保持）がありません');
    }
  }
  if (wiring) {
    const srcFile = join(functionsDir, 'src', 'ai', 'shared', 'designPins.ts');
    const src = existsSync(srcFile) ? sourceDesignPinCollections(readFileSync(srcFile, 'utf8')) : null;
    if (!sameSetSorted(src, DESIGN_PIN_COLLECTIONS_EXPECTED)) {
      throw new Error(`functions/src/ai/shared/designPins.ts の DESIGN_PIN_COLLECTIONS が関門の期待値（${DESIGN_PIN_COLLECTIONS_EXPECTED.join(', ')}）と一致しません（コレクションを足したら purge と関門の両方を直す）`);
    }
    if (purgeWiring && !sameSetSorted(readBuiltStringArray(functionsDir, 'designPins.js', 'DESIGN_PIN_COLLECTIONS'), DESIGN_PIN_COLLECTIONS_EXPECTED)) {
      throw new Error('functions/lib の DESIGN_PIN_COLLECTIONS が関門の期待値と一致しません（lib が古い。functions をビルドし直す）');
    }
  }
  return mode;
}

// ---------------- スタジオの手直し（STUDIO_HTML_IO。IMPL_PLAN_STUDIO_HTML_IO U7・D-3・SO-SEC-HIO-*） ----------------
export const STUDIO_HTML_IO_SCOPE = 'studio-html-io';
export const STUDIO_HTML_IO_RETENTION_MARKER = /^STUDIO-HTML-IO-RETENTION:/m;
export const STUDIO_HTML_IO_CALLABLES = ['designRefine', 'submitDesignRefine', 'transitionDesignRefine'];

/** STUDIO_HTML_IO の値。未設定・空は off。off / internal / on 以外は throw（綴り違いを黙って off にしない。functions/src/studioAi/flags.ts は不明を off に倒す） */
export function parseStudioHtmlIoStrict(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return 'off';
  if (v === 'internal' || v === 'on') return v;
  throw new Error(`STUDIO_HTML_IO=${raw} は不正です（off / internal / on）`);
}

/**
 * 手直しの関門。返り値は mode。off・未設定は何も見ない（綴り違いだけ throw）。
 * internal・on: ①STUDIO_AI_MODE が off でない（手直しだけ動かさない）②DATA_RETENTION の印（STUDIO-HTML-IO-RETENTION:）③3 callable が src の index.ts から export されている（purgeWiring: true のときは lib の index.js も。配線漏れ）
 * on: ④法務の行「AI-SCOPE: studio-html-io」⑤Rules のテスト件数 1 以上・失敗 0（lib を見る段だけ）。rulesTests はテスト用に差し替えられる
 */
export function checkStudioHtmlIoGuard(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, retentionFile = STUDIO_RETENTION_FILE, purgeWiring = true, rulesTests = runRulesTestsForGuard } = {}) {
  const env = (k) => readFunctionsEnvValue(k, project, functionsDir);
  const mode = parseStudioHtmlIoStrict(env('STUDIO_HTML_IO'));
  if (mode === 'off') return mode;
  const label = `STUDIO_HTML_IO=${mode}`;
  if (parseStudioModeStrict(env('STUDIO_AI_MODE')) === 'off') {
    throw new Error(`${label} ですが STUDIO_AI_MODE が off です（スタジオ AI が止まっている間は手直しだけを動かさない。STUDIO_AI_MODE を internal / on にするか STUDIO_HTML_IO を off に戻す）`);
  }
  if (!existsSync(retentionFile) || !STUDIO_HTML_IO_RETENTION_MARKER.test(readFileSync(retentionFile, 'utf8'))) {
    throw new Error(`${label} ですが docs/design/DATA_RETENTION_DRAFT.md に行頭が「STUDIO-HTML-IO-RETENTION:」の行（手直しの系列の保持）がありません`);
  }
  if (mode === 'on' && (!existsSync(legalFile) || !hasAiScopeLine(readFileSync(legalFile, 'utf8'), STUDIO_HTML_IO_SCOPE))) {
    throw new Error(`STUDIO_HTML_IO=on ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: ${STUDIO_HTML_IO_SCOPE}」（手直しの法務の記録）がありません。internal のままにするか、ユーザーの判断の記録後に出す`);
  }
  const read = (rel) => {
    const p = join(functionsDir, ...rel.split('/'));
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  };
  const idx = read('src/index.ts');
  for (const name of STUDIO_HTML_IO_CALLABLES) {
    if (idx === null || !sourceExportsPurge(idx, name)) throw new Error(`${label} ですが functions/src/index.ts が ${name} を export していません（配線漏れ）`);
  }
  if (purgeWiring) {
    const libIdx = read('lib/index.js');
    for (const name of STUDIO_HTML_IO_CALLABLES) {
      if (libIdx === null || !builtIndexExportsPurge(libIdx, name)) throw new Error(`${label} ですが functions/lib/index.js が ${name} を export していません（lib が古い。functions をビルドし直す）`);
    }
    if (mode === 'on') {
      let c;
      try { c = rulesTests(); } catch (e) { throw new Error(`STUDIO_HTML_IO=on ですが Rules のテストを実行できません: ${e.message}`); }
      if (!c || !c.tests || c.fail !== 0 || c.pass !== c.tests || (c.status !== undefined && c.status !== 0)) throw new Error('STUDIO_HTML_IO=on ですが Rules のテストが通りません（件数 0 件・失敗あり・終了コード 0 以外）');
      console.log(`[deploy] studio-html-io on: Rules tests=${c.tests} pass=${c.pass} fail=${c.fail}`);
    }
  }
  return mode;
}

/** test:rules（エミュレータ）を実行して件数を返す（on の関門 ⑥。既定の実装） */
function runRulesTestsForGuard() {
  const t = runNode('test-rules.mjs');
  const c = parseTestCounts(t.out);
  return { ...c, status: t.status };
}

/**
 * スタジオ AI の関門。返り値は mode。off・未設定は何も見ない。綴り違いは throw。
 * internal（社内。全案件で生成・admin の依頼と代理承認だけ。お客様には見せない。SO-INT）: 法務の行「AI-SCOPE: design-studio」・費用 params・
 * Gemini と Anthropic の Secret の有効な版・削除の配線を全部要求する。保持日数は要求しない（ユーザー決定: 案件の削除まで保持。時間では消さない）
 * on（お客様の案件すべて。IMPL_PLAN_STUDIO_AI_ONLY U7）: 法務の行は「AI-SCOPE: design-studio-customer」（design-studio だけでは止める）。
 * 許可リストは要求しない・効かせない（あれば無視の警告ログ）。加えて ②既知名マスクの配線（ビルド済み lib の関数を実行して確認。lib を見る段だけ）・
 * ⑥ Rules テストの件数 1 以上・失敗 0（lib を見る段だけ）。費用 params・Secret・削除の配線は internal と同じ。
 * redactCheck・rulesTests はテスト用に差し替えられる
 */
export function checkDesignStudioGuard(project, { functionsDir = join(root, 'functions'), legalFile = AI_LEGAL_CLEARANCE_FILE, retentionFile = STUDIO_RETENTION_FILE, exec = runGcloud, purgeWiring = true, redactCheck = studioRedactWiringOk, rulesTests = runRulesTestsForGuard } = {}) {
  const env = (k) => readFunctionsEnvValue(k, project, functionsDir);
  const mode = parseStudioModeStrict(env('STUDIO_AI_MODE'));
  if (mode === 'off') return mode;
  const scope = mode === 'on' ? 'design-studio-customer' : 'design-studio';
  const label = `STUDIO_AI_MODE=${mode}`;
  if (!existsSync(legalFile) || !hasAiScopeLine(readFileSync(legalFile, 'utf8'), scope)) {
    throw new Error(`${label} ですが docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md に行「AI-SCOPE: ${scope}」（スタジオ AI の法務の記録${mode === 'on' ? '。お客様の案件すべてへ出す判断。design-studio だけでは出せない' : ''}）がありません。${mode === 'on' ? 'internal のままにするか' : 'off のままにするか'}、ユーザーの判断の記録後に出す`);
  }
  const allow = parseStudioAllowlist(env('STUDIO_AI_PROJECT_ALLOWLIST'));
  // SO-INT（12-13 ユーザー決定）: internal も全案件が対象。許可リストは要求せず、効かせない（値があれば警告）
  if (allow.length > 0) console.warn(`[deploy] STUDIO_AI_MODE=${mode} では STUDIO_AI_PROJECT_ALLOWLIST を無視します（全案件が対象。SO-INT で許可リストの判定を廃止）`);
  const badCost = ['PRESENT_JPY_PER_USD', 'PRESENT_STITCH_JPY_PER_SCREEN'].filter((k) => parsePresentPositive(env(k)) === null);
  if (badCost.length) throw new Error(`${label} ですが費用の params（${badCost.join(', ')}）が正の数ではありません（functions/.env.${project}。値の変更はユーザー確認）`);
  checkStudioPurgeWiring(functionsDir, { retentionFile, purgeWiring });
  if (purgeWiring) {
    // SO-INT: internal も全案件が対象なので、既知名マスクの配線は internal・on の両方で必須
    let ok = false;
    try { ok = redactCheck(functionsDir) === true; } catch { ok = false; }
    if (!ok) throw new Error(`STUDIO_AI_MODE=${mode} ですが既知名マスクの配線（functions/lib の studioRedactUsesKnownNames()）が確認できません（lib が古い・U2 が入っていない。functions をビルドし直す）`);
  }
  if (mode === 'on' && purgeWiring) {
    let c;
    try { c = rulesTests(); } catch (e) { throw new Error(`STUDIO_AI_MODE=on ですが Rules のテストを実行できません: ${e.message}`); }
    if (!c || !c.tests || c.fail !== 0 || c.pass !== c.tests || (c.status !== undefined && c.status !== 0)) throw new Error('STUDIO_AI_MODE=on ですが Rules のテストが通りません（件数 0 件・失敗あり・終了コード 0 以外）');
    console.log(`[deploy] studio on: Rules tests=${c.tests} pass=${c.pass} fail=${c.fail}`);
  }
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error(`--project ${project} は gcloud に渡せる ID の形ではありません`);
  for (const secret of STUDIO_SECRETS) {
    const versions = gcloudJson(exec, ['secrets', 'versions', 'list', secret, '--project', project, '--filter=state=ENABLED', '--format=json'], `Secret ${secret}`, label);
    if (versions.length === 0) throw new Error(`${label} ですが Secret ${secret} に有効な版がありません`);
  }
  return mode;
}

/** test:rules の出力（node --test の spec）から件数を読む */
export function parseTestCounts(out) {
  const num = (k) => {
    const m = new RegExp(`(?:ℹ|#)\\s*${k}\\s+(\\d+)`).exec(out);
    return m ? Number(m[1]) : null;
  };
  return { tests: num('tests'), pass: num('pass'), fail: num('fail') };
}

function runNode(script, args = []) {
  const r = spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8', env: process.env, maxBuffer: 64 * 1024 * 1024 });
  process.stdout.write(r.stdout ?? '');
  process.stderr.write(r.stderr ?? '');
  return { status: r.status ?? 1, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}` };
}

/** Rules を送る前の確認（どれか 1 つでも通らなければ送らない） */
/** storage: 送る前に test-storage.mjs（エミュレータ。storage.rules。1 件以上・失敗 0）を通す */
function checkStorageRulesBeforeDeploy() {
  const t = runNode('test-storage.mjs');
  const c = parseTestCounts(t.out);
  console.log(`[deploy] test:storage tests=${c.tests} pass=${c.pass} fail=${c.fail}`);
  if (t.status !== 0 || !c.tests || c.fail !== 0 || c.pass !== c.tests) throw new Error('storage の Rules のテストが通りません（件数 0 件・失敗あり・終了コード 0 以外）');
}

function checkRulesBeforeDeploy() {
  const check = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(root, 'scripts', 'gen-rules-questions.mjs'), '--check'], { cwd: root, stdio: 'inherit' });
  if (check.status !== 0) throw new Error('rules:check が通りません（npm run rules:gen で Rules を作り直す）');
  const t = runNode('test-rules.mjs');
  const c = parseTestCounts(t.out);
  console.log(`[deploy] test:rules tests=${c.tests} pass=${c.pass} fail=${c.fail}`);
  if (t.status !== 0 || !c.tests || c.fail !== 0 || c.pass !== c.tests) throw new Error('test:rules が通りません（件数 0 件・失敗あり・終了コード 0 以外）');
}

/** デザインの知識（docs → functions/src に焼き込む生成物）が最新か。終了コード 0 以外・起動できないは止める（fail-closed。0.61.0 Acceptance C3） */
export function checkKnowledgeBeforeDeploy(run = () => spawnSync(process.execPath, [join(root, 'scripts', 'gen-design-knowledge.mjs'), '--check'], { cwd: root, stdio: 'inherit' })) {
  const r = run();
  if (!r || r.error || r.status !== 0) throw new Error('knowledge:check が通りません（知識の生成物を作り直してから functions を出す）');
  console.log('[deploy] knowledge:check ok');
}

/** Functions を送る前の確認（ビルド → エミュレータのテスト。どれか 1 つでも通らなければ送らない） */
function checkFunctionsBeforeDeploy() {
  // test-functions.mjs が functions/ をビルドしてから試す（lib/ はこのビルドのものが送られる）
  const t = runNode('test-functions.mjs');
  const c = parseTestCounts(t.out);
  console.log(`[deploy] test:functions tests=${c.tests} pass=${c.pass} fail=${c.fail}`);
  if (t.status !== 0 || !c.tests || c.fail !== 0 || c.pass !== c.tests) throw new Error('test:functions が通りません（件数 0 件・失敗あり・終了コード 0 以外）');
}

/** MIGRATION_FREEZE は off / drain / on だけ（未設定は off）。綴り違いは関数側で停止（on）になるので、出す前に止める */
export function checkMigrationFreezeValue(value) {
  if (value === undefined || value === '' || value === 'on' || value === 'off' || value === 'drain') return value || 'off';
  throw new Error(`MIGRATION_FREEZE=${value} は off / drain / on 以外です（functions/.env.<project>）`);
}

export const FREEZE_CONFIG_FILE = 'firebase.freeze.json';

/** 停止版 Rules が今の Rules から生成した結果と一致するか（rules:check の一部。fail-closed） */
function checkFreezeRulesGenerated() {
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'gen-freeze-rules.mjs'), '--check'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('停止版 Rules が古い（npm run rules:gen）');
}

function main() {
  const args = parseDeployArgs(process.argv.slice(2));
  const { project, targets } = checkDeploy(args);
  const kinds = hostingKinds(targets);
  if (kinds.app) {
    const aiFlag = checkLiveAiFlag();
    checkHostingBuild(project);
    checkBuiltAiFlag(aiFlag);
    console.log(`[deploy] VITE_FEATURE_AI_REQUIREMENTS=${aiFlag}（dist-live と一致）`);
    const sitemapFlag = checkLiveAiSitemapFlag();
    checkBuiltAiSitemapFlag(sitemapFlag);
    console.log(`[deploy] VITE_FEATURE_AI_SITEMAP=${sitemapFlag}（dist-live と一致）`);
    const designFlag = checkLiveAiDesignFlag();
    checkBuiltAiDesignFlag(designFlag);
    console.log(`[deploy] VITE_FEATURE_AI_DESIGN=${designFlag}（dist-live と一致）`);
  }
  if (kinds.frame) {
    const f = checkFrameSite();
    console.log(`[deploy] frame: ${f.frameOrigin}（CSP・shell.js の定数が siteAvatar.ts と一致）`);
  }
  if (kinds.app || kinds.frame) {
    const ids = checkHostingSitesExist(project, kinds);
    console.log(`[deploy] Hosting サイトあり: ${ids.join(', ')}`);
  }
  if (targets.includes('firestore:rules')) checkRulesBeforeDeploy();
  if (targets.includes('storage')) checkStorageRulesBeforeDeploy();
  if (args.freeze) { checkFreezeRulesGenerated(); console.log('[deploy] --freeze: 書き込み停止版の Rules を出します（解除は --freeze 無しの通常のデプロイ）'); }
  if (targets.includes('functions')) {
    console.log(`[deploy] MIGRATION_FREEZE=${checkMigrationFreezeValue(readFunctionsEnvValue('MIGRATION_FREEZE', project))}`);
    // ビルド前は src だけで早く止め（lib はまだ古い）、ビルドとテストの後に lib まで確かめる（Q-10）
    checkAiLegalClearance(project, { purgeWiring: false });
    checkStudioImagesGuard(project, { purgeWiring: false, pinsWiring: true });
    checkStudioHtmlIoGuard(project, { purgeWiring: false });
    const presentMode = checkPresentGuard(project);
    checkKnowledgeBeforeDeploy();
    checkFunctionsBeforeDeploy();
    checkAiLegalClearance(project);
    checkStudioImagesGuard(project, { pinsWiring: true });
    checkStudioHtmlIoGuard(project);
    const envOf = (key) => readFunctionsEnvValue(key, project) || '(未設定)';
    console.log(`[deploy] AI_SITEMAP_MODE=${envOf('AI_SITEMAP_MODE')} AI_SITEMAP_RETENTION_DAYS=${envOf('AI_SITEMAP_RETENTION_DAYS')}（法務・削除の配線・保持日数の関門を通過）`);
    console.log(`[deploy] AI_DESIGN_MODE=${envOf('AI_DESIGN_MODE')} AI_DESIGN_RETENTION_DAYS=${envOf('AI_DESIGN_RETENTION_DAYS')}（法務・削除の配線・保持日数の関門を通過）`);
    console.log(`[deploy] PRESENT_AI_MODE=${presentMode} PRESENT_RUN_TTL_HOURS=${envOf('PRESENT_RUN_TTL_HOURS')}（params・Secret・TTL policy・法務の関門を通過）`);
  }
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('firebase-tools/package.json')), 'lib', 'bin', 'firebase.js');
  const cmd = [cli, 'deploy', '--project', project, '--only', cliOnlyArg(targets, project), '--non-interactive', ...(args.freeze ? ['--config', FREEZE_CONFIG_FILE] : [])];
  console.log(`firebase ${cmd.slice(1).join(' ')}`);
  if (args.dryRun) return;
  // functions の読み込み待ち（既定 10 秒）を延ばす（scripts/test-functions.mjs と同じ理由）
  const env = { ...process.env, FUNCTIONS_DISCOVERY_TIMEOUT: process.env.FUNCTIONS_DISCOVERY_TIMEOUT ?? '60' };
  const r = spawnSync(process.execPath, cmd, { cwd: root, stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`deploy を中止しました: ${e.message}`);
    process.exit(1);
  }
}
