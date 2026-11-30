#!/usr/bin/env node
// Google Stitch を PRM-DES-002 と同じ入力で比べる（ユーザー判断 2026-12-01）。prototypes/ だけ。本番 DB・認証・API に接続しない。
//   node prototypes/ai-design-eval/run-stitch-eval.mjs --cases-file out/<案件>/case.mjs --pages-file out/<案件>/pages.mjs            … dry-run（既定。通信 0）
//   … --go   … 実行（STITCH_API_KEY。ユーザーが実行の直前に入れる）
// 他モデルとの違い（条件の差。結果と一緒に記録する）:
//   - Stitch は「文章 1 本 → 1 画面」なので、3 案を 1 回で JSON に出させず、案 1〜3 の方向を 1 つずつ指示して 3 回作る（system と user を 1 本の文章にまとめる）
//   - 出力形式（JSON・name/concept/changes/palette）の指示は外す。HTML の決まり・素材・文章の決まりはそのまま送る
//   - 画像（ロゴ・マスコット）は送らない（素材の一覧の文字だけ）。HTML は Stitch が返す URL から取得し、そのまま検査する
// 送る前に run-page-eval.mjs と同じ消毒（preparePages）を掛け、送る文章に canary（登録名・裸のドメイン）が 1 つでも残れば exit 3
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scrubSecrets } from './clients.mjs';
import { buildPagePayload, checkVariant, PROMPT_VERSION_PAGE, SYSTEM_PROMPT_PAGE } from './prompt-page.mjs';
import { loadManifest } from './assets.mjs';
import { preparePages } from './run-page-eval.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const LET = ['A', 'B', 'C'];
// 2026-12-01 probe: modelId（GEMINI_3_1_PRO / GEMINI_3_FLASH）は invalid argument、DESKTOP は応答に画面が無い。既定は両方とも指定しない（Stitch の既定モデル）
export const STITCH_MODELS = { DEFAULT: 'stitch-default', GEMINI_3_1_PRO: 'stitch-gemini-3-1-pro', GEMINI_3_FLASH: 'stitch-gemini-3-flash' };

/** SYSTEM_PROMPT_PAGE から 3 案の方向（案 1〜3）を取り出す。文面が変わって取れなければ止める（黙ってずれない） */
export function directionsOf(system = SYSTEM_PROMPT_PAGE) {
  const line = system.split('\n').find((l) => l.startsWith('- 3 案（この順で）'));
  const m = line && [...line.matchAll(/案 (\d) = ([^／]+)/g)].map((x) => x[2].trim());
  if (!m || m.length !== 3) throw new Error('SYSTEM_PROMPT_PAGE の「3 案（この順で）」の行が読めない');
  return m;
}

/** 1 案ぶんの指示文（system を 1 案用に直す＋user の入力）。出力形式の行だけ外し、ほかの決まりは同じ文面 */
export function stitchPrompt(system, payload, index) {
  const dir = directionsOf(system)[index];
  const swaps = [
    [/お客様の「今のページ」を、お客様のデザイン要件定義に沿って作り直した改善版を 3 案作ります。\n/, 'お客様の「今のページ」を、お客様のデザイン要件定義に沿って作り直した改善版を作ります（3 案のうちの 1 案）。\n'],
    [/^- 3 案（この順で）.*$/m, `- 今回作るのは案 ${index + 1}: ${dir}`],
    [/^- 3 案とも、/m, '- '],
    [/^- name は.*\n/m, ''],
    [/^- palette は.*$/m, '- アクセント色はお客様のブランド色'],
    [/1 案 = <!doctype html>/, '<!doctype html>'],
    [/1 案の HTML は/, 'HTML は'],
    [/\n出力は指定の JSON だけ。$/, ''],
  ];
  let s = system;
  for (const [re, to] of swaps) { if (!re.test(s)) throw new Error(`指示文の置き換え先が無い: ${re}`); s = s.replace(re, to); }
  return `${s}\n\n# 入力\n次の「今のページ」の改善版（案 ${index + 1}）を作ってください。\n\n<client_input>\n${JSON.stringify(payload, null, 2)}\n</client_input>`;
}

// SDK は ESM だけ（exports に require が無い）ので、stitch/node_modules の入口を import する
export function unwrapHtml(body) {
  try { const j = JSON.parse(body); if (typeof j?.dataString === 'string') return j.dataString; } catch { /* HTML のまま */ }
  return body;
}

async function loadSdk() {
  const entry = join(here, 'stitch', 'node_modules', '@google', 'stitch-sdk', 'dist', 'src', 'index.js');
  if (!existsSync(entry)) throw new Error('prototypes/ai-design-eval/stitch で npm install を 1 回（この評価だけの依存。本番には入れない）');
  return import(pathToFileURL(entry).href);
}

/** --probe: お客様のデータを含まない作り物の短い指示で、どの引数が「invalid argument」かを切り分ける（1 本ずつ・成功したら次の段へ） */
async function probe(sdk) {
  const short = '日本の介護施設の求人一覧ページ。求人カードを 6 枚、絞り込み、応募ボタン。日本語。';
  const filler = (n) => (short + '求人カードには職種・勤務地・給与（ここに給与が入ります）・応募ボタンを置く。').repeat(Math.ceil(n / 60)).slice(0, n);
  const project = await sdk.createProject(`design-eval probe ${new Date().toISOString().slice(0, 16)}`);
  const tryOne = async (label, prompt, device, model) => {
    const t0 = Date.now();
    try { const sc = await project.generate(prompt, device, model); console.log(`PROBE ${label}: ok ${((Date.now() - t0) / 1000).toFixed(0)}s screen=${sc.id}`); return true; }
    catch (e) { console.log(`PROBE ${label}: ${e?.code ?? 'error'} ${((Date.now() - t0) / 1000).toFixed(0)}s ${String(e?.message ?? '').slice(0, 160)}`); return false; }
  };
  if (await tryOne('短い＋DESKTOP＋GEMINI_3_1_PRO', short, 'DESKTOP', 'GEMINI_3_1_PRO')) {
    for (const n of [5000, 9000, 13000]) if (!(await tryOne(`長さ ${n} 字＋DESKTOP＋GEMINI_3_1_PRO`, filler(n), 'DESKTOP', 'GEMINI_3_1_PRO'))) break;
    return;
  }
  if (await tryOne('短い＋指定なし', short, undefined, undefined)) {
    await tryOne('短い＋DESKTOP', short, 'DESKTOP', undefined);
    await tryOne('短い＋GEMINI_3_FLASH', short, undefined, 'GEMINI_3_FLASH');
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const fail = (m) => { console.error(m); process.exit(2); };
  const go = argv.includes('--go');
  const modelArg = opt('--model', 'DEFAULT');
  const modelId = modelArg === 'DEFAULT' ? undefined : modelArg;
  if (!STITCH_MODELS[modelArg]) fail(`--model は ${Object.keys(STITCH_MODELS).join(' / ')}`);
  const device = opt('--device'); // 既定は指定しない
  const casesFile = opt('--cases-file'), pagesFile = opt('--pages-file');
  if (!casesFile || !pagesFile) fail('--cases-file と --pages-file が要る（run-page-eval.mjs と同じもの）');
  const outRoot = join(here, 'out');
  for (const f of [casesFile, pagesFile]) if (!resolve(f).toLowerCase().startsWith(outRoot.toLowerCase())) fail('--cases-file / --pages-file は prototypes/ai-design-eval/out/ 配下だけ');
  const { CASES = [] } = await import(pathToFileURL(resolve(casesFile)).href);
  const { loadPages } = await import('./snapshot.mjs');
  const def = await loadPages(resolve(pagesFile));
  const caseDir = def.dir;
  const rawCase = CASES.find((x) => x.id === def.caseId);
  if (!rawCase) fail(`--cases-file に ${def.caseId} が無い`);
  const manifest = argv.includes('--no-assets') ? null : loadManifest(join(caseDir, 'assets'));
  const { c, pages, canaries, assets } = await preparePages(rawCase, def.pages, join(caseDir, 'current'), manifest);
  const assetsSent = assets.map(({ id, role, width, height, description, alt }) => ({ id, role, width, height, description, alt }));
  const assetIds = assets.map((a) => a.id);
  const { canaryHits } = await import('./redact-real.mjs');

  const model = STITCH_MODELS[modelArg];
  const jobs = [];
  let hits = 0;
  for (const p of pages) {
    const payload = buildPagePayload(c, p, p.snap, assetsSent);
    for (let i = 0; i < 3; i++) {
      const prompt = stitchPrompt(SYSTEM_PROMPT_PAGE, payload, i);
      const h = canaryHits(prompt, canaries);
      hits += h.names + h.domains;
      jobs.push({ page: p, i, prompt });
      console.log(`canary ${model} ${p.id} 案${i + 1}: 登録名 ${h.names}／ドメイン ${h.domains}／送る文章 ${prompt.length} 字`);
    }
  }
  if (hits) { console.error(`canary が送る文章に ${hits} 件残っている。どこへも送らずに止める`); process.exit(3); }
  const projectTitle = `design-eval ${new Date().toISOString().slice(0, 16)}`; // 案件 ID（お客様の名前を含む）は入れない
  { const h = canaryHits(projectTitle, canaries); if (h.names + h.domains || projectTitle.includes(c.id)) { console.error('プロジェクト名に案件の名前が入っている。止める'); process.exit(3); } }
  console.log(`canary 0（${jobs.length} 本＋プロジェクト名）`);

  const out = resolve(opt('--out', join(outRoot, `page-stitch-${new Date().toISOString().replace(/[:.]/g, '-')}`)));
  mkdirSync(join(out, 'requests'), { recursive: true });
  for (const j of jobs) writeFileSync(join(out, 'requests', `${model}__${c.id}__${j.page.id}__${LET[j.i]}.txt`), j.prompt);
  writeFileSync(join(out, 'meta.json'), JSON.stringify({ promptVersion: `${PROMPT_VERSION_PAGE}+stitch-adapt`, provider: 'stitch', modelId, device, case: c.id, pages: pages.map((p) => p.id), assets: assets.length, imagesSent: [], go, startedAt: new Date().toISOString() }, null, 2));
  if (!go) { console.log(`dry-run: 送る文章を ${join(out, 'requests')} に書いた。通信はしていない`); return; }

  const key = process.env.STITCH_API_KEY;
  if (!key || key.length < 20) fail('STITCH_API_KEY が無い（ユーザーが実行の直前に入れる。表示しない）');
  const { Stitch, StitchToolClient } = await loadSdk();
  const client = new StitchToolClient({ apiKey: key, timeout: 900_000 });
  const sdk = new Stitch(client);
  if (opt('--download-test')) {
    // 作成済みの画面の HTML を取れるかだけ試す（生成しない＝クレジットを使わない）。中身は表示しない
    try {
      const screens = await sdk.project(opt('--download-test')).screens();
      console.log(`画面 ${screens.length} 枚`);
      for (const sc of screens.slice(0, 2)) {
        const url = await sc.getHtml();
        const host = (() => { try { return new URL(url).host; } catch { return '(URL でない)'; } })();
        if (!/(^|\.)(googleapis|googleusercontent|google)\.com$/.test(host)) { console.log(`DL ${sc.id}: host=${host}（Google 以外なのでキーを付けて試さない）`); continue; }
        const a = await fetch(url); const b = await fetch(url, { headers: { 'X-Goog-Api-Key': key } });
        const c = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
        console.log(`DL ${sc.id}: host=${host} 素=${a.status} X-Goog-Api-Key=${b.status}(${(await b.text()).length}字) Bearer=${c.status}`);
      }
    } finally { await client.close().catch(() => {}); }
    return;
  }
  if (argv.includes('--probe')) { try { await probe(sdk); } finally { await client.close().catch(() => {}); } return; }
  const results = [];
  const variants = {};
  const save = () => writeFileSync(join(out, 'rows.json'), JSON.stringify(results, null, 2));
  mkdirSync(join(out, 'html'), { recursive: true }); mkdirSync(join(out, 'raw'), { recursive: true });
  try {
    const project = await sdk.createProject(projectTitle);
    console.log(`Stitch プロジェクト ${project.id}`);
    for (const j of jobs) {
      const t0 = Date.now();
      const row = { model, case: c.id, page: j.page.id, variant: LET[j.i], promptVersion: `${PROMPT_VERSION_PAGE}+stitch-adapt`, device, costMicroUsd: 0 };
      try {
        const before = new Set((await project.screens().catch(() => [])).map((x) => x.id));
        let screen;
        try { screen = await project.generate(j.prompt, device, modelId); }
        catch (e) {
          // 応答に画面が無い（Incomplete API response）ときは、生成自体は進んでいることがある。一覧に新しい画面が出るまで最大 5 分待って拾う
          if (!/Incomplete API response/.test(String(e?.message))) throw e;
          for (let k = 0; k < 20 && !screen; k++) {
            await new Promise((r) => setTimeout(r, 15_000));
            const now = await project.screens().catch(() => []);
            const fresh = now.filter((x) => !before.has(x.id));
            if (fresh.length) screen = fresh[fresh.length - 1];
          }
          if (!screen) throw e;
          row.recoveredFromList = true;
        }
        row.screenId = screen.id;
        const url = await screen.getHtml();
        row.downloadHost = (() => { try { return new URL(url).host; } catch { return null; } })();
        // 2026-12-01: 素の GET は 401。キーを付けて取り直す（Stitch API と同じ X-Goog-Api-Key。キーは送り先が Google のときだけ付ける）
        let res = await fetch(url);
        const tried = [res.status];
        if ((res.status === 401 || res.status === 403) && /(^|\.)(googleapis|googleusercontent|google)\.com$/.test(row.downloadHost ?? '')) { res = await fetch(url, { headers: { 'X-Goog-Api-Key': key } }); tried.push(res.status); }
        row.downloadTried = tried;
        if (!res.ok) {
          // URL の取り直し（get_screen）でもう 1 回。だめなら host と WWW-Authenticate の種類だけ残す（URL・本文は残さない）
          const fresh = await sdk.project(project.id).getScreen(screen.id).then((x) => x.getHtml()).catch(() => null);
          if (fresh && fresh !== url) { res = await fetch(fresh); tried.push(`fresh:${res.status}`); }
          if (!res.ok) throw Object.assign(new Error(`download host=${row.downloadHost} auth=${(res.headers.get('www-authenticate') ?? '').split(/[ ,]/)[0] || '-'}`), { code: 'download', httpStatus: res.status });
        }
        // キー付きの取得は {"dataString": "<!DOCTYPE html>…"} の JSON で返る（2026-12-01 実測）。包みを外して HTML にする
        const body = await res.text();
        const html = unwrapHtml(body);
        const f = `${model}__${c.id}__${j.page.id}__${LET[j.i]}.html`;
        writeFileSync(join(out, 'html', f), html);
        Object.assign(row, { ms: Date.now() - t0, code: 'ok', bytes: Buffer.byteLength(html), checks: [{ variant: LET[j.i], ...checkVariant(html, { brandHex: c.project.accent, inputs: j.page.inputs, ctaWords: j.page.ctaWords, keyElements: j.page.snap.keyElements, assetIds }) }] });
        (variants[j.page.id] ??= [])[j.i] = { name: `案 ${j.i + 1}（Stitch）`, concept: directionsOf()[j.i], changes: '（Stitch は変えたことの説明を返さない）', html };
      } catch (e) {
        Object.assign(row, { ms: Date.now() - t0, code: e?.code ?? 'upstream', httpStatus: e?.httpStatus ?? null, detail: scrubSecrets(String(e?.message ?? ''), [key]).slice(0, 300) });
      }
      results.push(row); save();
      const ck = row.checks?.[0];
      console.log(`${model} ${j.page.id} 案${j.i + 1} ${row.code} ${((row.ms ?? 0) / 1000).toFixed(0)}s${ck ? ` ${row.bytes}B 禁止=${ck.forbidden} 要素OK=${ck.keyOk} ブランド色=${ck.brandPresent} コントラスト=${ck.contrastOk}` : ` ${row.detail ?? ''}`}`);
      const done = results.filter((r) => r.code !== 'ok');
      if (results.length === 2 && done.length === 2) { console.error('最初の 2 本がすべて失敗。キー・上限・モデル名を確認して止める'); break; }
    }
  } finally {
    await client.close().catch(() => {});
  }
  for (const [pid, vs] of Object.entries(variants)) writeFileSync(join(out, 'raw', `${model}__${c.id}__${pid}.json`), JSON.stringify({ promptVersion: `${PROMPT_VERSION_PAGE}+stitch-adapt`, variants: vs.map((v) => v ?? { name: '（失敗）', concept: '', changes: '', html: '' }) }, null, 2));
  save();
  console.log(`出力: ${out}（成功 ${results.filter((r) => r.code === 'ok').length}/${results.length}）`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

/**
 * Stitch は <img src="asset:aNN"> を自前の仮画像（gstatic の stitch-placeholder）に差し替えて返す（2026-12-01 実測。width/height と alt は素材の一覧どおり）。
 * 一覧用の写しにだけ、寸法（完全一致）＋ alt と素材の説明の近さ（2 文字の重なり）で asset:<id> に戻す。検査は戻す前の出力そのもの
 */
export const STITCH_PLACEHOLDER = /https:\/\/www\.gstatic\.com\/labs-code\/stitch\/stitch-placeholder-[\w-]+\.svg/;
const bigrams = (s) => { const t = String(s ?? '').replace(/\s+/g, ''); const out = new Set(); for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2)); return out; };
const overlap = (a, b) => { const A = bigrams(a), B = bigrams(b); let n = 0; for (const x of A) if (B.has(x)) n++; return n / Math.max(1, Math.min(A.size, B.size)); };
export function restoreStitchAssets(html, assets) {
  let restored = 0, unmatched = 0;
  const out = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
    if (!STITCH_PLACEHOLDER.test(tag)) return tag;
    const attr = (k) => tag.match(new RegExp(`\\s${k}="([^"]*)"`, 'i'))?.[1] ?? '';
    const w = Number(attr('width')), h = Number(attr('height')), alt = attr('alt');
    const same = assets.filter((a) => a.width === w && a.height === h);
    const pool = same.length ? same : assets;
    const best = pool.map((a) => ({ a, s: overlap(alt, `${a.description} ${a.alt ?? ''}`) })).sort((x, y) => y.s - x.s)[0];
    // 同じ寸法の候補が「番号だけ違う同じ説明」（スライドの写真 1〜5 など）なら、どれでも同じなので先頭を当てる
    const interchangeable = same.length > 1 && new Set(same.map((a) => String(a.description).replace(/\d+/g, '#'))).size === 1;
    if (interchangeable) { restored++; return tag.replace(STITCH_PLACEHOLDER, `asset:${same[0].id}`); }
    if (!best || (same.length !== 1 && best.s < 0.3)) { unmatched++; return tag; }
    restored++;
    return tag.replace(STITCH_PLACEHOLDER, `asset:${best.a.id}`);
  });
  return { html: out, restored, unmatched };
}
