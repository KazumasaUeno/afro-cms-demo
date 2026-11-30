#!/usr/bin/env node
// PRM-DES-002（今のページ → 同じページの改善版 3 案）の評価。prototypes/ だけ。本番 DB・認証・API に接続しない。
//   node prototypes/ai-design-eval/run-page-eval.mjs --cases-file out/<案件>/case.mjs --pages-file out/<案件>/pages.mjs [--models a,b] [--allow-real-provider gemini] [--cap 20]  … dry-run（既定。通信 0）
//   … --go [--concurrency 1]  … 実 API（ユーザーが評価専用キーで）
//   素材（PRM-DES-002@0.2.0）: out/<案件>/assets/manifest.json（assets.mjs）があれば素材の一覧（文字だけ）を送る。--no-assets で送らない。
//   --send-images でロゴ・マスコットの画像も送る（Anthropic と Gemini。写真は送らない。既定 off）
// 先に snapshot.mjs で out/<案件>/current/ を作る。送る前に本番と同じ消毒（redact-real.mjs）を全文字列（今のページの要約を含む）に掛け、
// 全 Provider の送信本文で canary（登録名・入力と今のページの裸のドメイン）が 0 でなければ止める。
// 止まる条件: 次の 1 回を最悪の額で見積もると累計が --cap を超える／モデルごとに最初の 2 回がすべて失敗
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wireRequest } from '../ai-requirements-eval/providers.mjs';
import { clientFor, costMicroUsd, KEY_ENV, keyShapeProblem, PRICED_MODELS, providerOf, scrubSecrets, textOf, tokensOf } from './clients.mjs';
import { CTA_BY_CV, inputText } from './cases.mjs';
import { summarizePage } from './page-snapshot.mjs';
import { buildPageRequest, checkVariant, IMAGE_PROVIDERS, imageTokens, PAGE_DEFAULTS, parsePageOutput, PROMPT_VERSION_PAGE, sendableImage, variantsDistinct } from './prompt-page.mjs';
import { loadManifest } from './assets.mjs';
import { writePageGallery } from './gallery-page.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const LET = ['A', 'B', 'C'];

/** 実在の案件 1 件＋ページ定義 → 送る準備（消毒・canary・要約）。テストからも呼ぶ */
export async function preparePages(rawCase, pagesDef, currentDir, manifest = null) {
  const { redactRealCase, canariesOf, knownNamesOf, buildNameMatchers, maskKnownNames, stripBareDomains, sanitizeText } = await import('./redact-real.mjs');
  const c = redactRealCase(rawCase);
  const { names, keep } = knownNamesOf(rawCase);
  const matcher = buildNameMatchers(names, keep);
  const sendText = (s) => maskKnownNames(stripBareDomains(sanitizeText(String(s ?? ''), { singleLine: true })), matcher);
  const canaries = canariesOf(rawCase);
  const read = (id, f) => readFileSync(join(currentDir, id, f), 'utf8');
  const siteDef = pagesDef.find((p) => p.site);
  const site = { html: read(siteDef.id, 'page.html'), css: read(siteDef.id, 'page.css') };
  // 今のページに現れるホスト（リンク・画像・文中）も canary に足す（送信本文に出てはいけない）
  const DOM = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi;
  const ctaWords = CTA_BY_CV[c.hearing['q-cv']]?.words ?? [];
  const pages = pagesDef.map((p) => {
    const page = { html: read(p.id, 'page.html'), css: read(p.id, 'page.css') };
    for (const h of [page.html, page.css]) for (const m of h.matchAll(DOM)) if (!/(^|\.)w3\.org$/i.test(m[1])) canaries.domains.push(m[1].toLowerCase());
    const snap = summarizePage(page, { site: p.site ? null : site, sendText, ctaWords });
    return { ...p, label: sendText(p.label), snap, inputs: [inputText(c), snap.main, snap.chrome].join('\n'), ctaWords };
  });
  canaries.domains = [...new Set(canaries.domains)];
  // 素材の一覧（送る文字＝説明・alt にも同じ消毒。ファイル名・URL・取った場所のパスは送らない）
  const assets = (manifest?.assets ?? []).map((a) => ({ id: a.id, role: a.role, mime: a.mime, width: a.width, height: a.height, bytes: a.bytes, sendApproved: a.sendApproved === true, description: sendText(a.description), alt: sendText(a.alt ?? ''), file: join(manifest.dir, a.file) }));
  return { c, pages, canaries, assets };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const fail = (m) => { console.error(m); process.exit(2); };
  const MODELS = list(opt('--models', 'claude-sonnet-5-5,claude-opus-5-5'));
  const CAP = Number(opt('--cap', '20'));
  const EFFORT = opt('--effort', PAGE_DEFAULTS.effort);
  const MAX_TOKENS = Number(opt('--max-tokens', String(PAGE_DEFAULTS.maxTokens)));
  const CONCURRENCY = Math.max(1, Number(opt('--concurrency', '2')));
  const allowReal = list(opt('--allow-real-provider', ''));
  const go = args.includes('--go');
  const sendImages = args.includes('--send-images');
  const noAssets = args.includes('--no-assets');
  const casesFile = opt('--cases-file');
  const pagesFile = opt('--pages-file');
  if (!casesFile || !pagesFile) fail('--cases-file と --pages-file（out/ 配下）を指定');
  if (!(CAP > 0) || !(MAX_TOKENS >= 1000)) fail('--cap / --max-tokens が不正');
  const outRoot = resolve(here, 'out') + (process.platform === 'win32' ? '\\' : '/');
  for (const f of [casesFile, pagesFile]) if (!resolve(f).toLowerCase().startsWith(outRoot.toLowerCase())) fail('--cases-file / --pages-file は prototypes/ai-design-eval/out/ 配下だけ');
  const plan = [];
  for (const model of MODELS) {
    let provider; try { provider = providerOf(model); } catch (e) { fail(e.message); }
    if (provider !== 'anthropic' && !allowReal.includes(provider)) fail(`実在のお客様の入力は Anthropic と --allow-real-provider で明示した Provider だけ: ${model}（${provider}）`);
    if (!PRICED_MODELS.includes(model)) fail(`単価が無いモデル: ${model}`);
    plan.push({ model, provider });
  }
  const { loadPages } = await import('./snapshot.mjs');
  let def; try { def = await loadPages(pagesFile); } catch (e) { fail(e.message); }
  const currentDir = join(def.dir, 'current');
  if (!existsSync(join(currentDir, 'index.json'))) fail(`${currentDir} が無い。先に snapshot.mjs --pages-file ${pagesFile}`);
  const raw = ((await import(new URL(`file:///${resolve(casesFile).replace(/\\/g, '/')}`).href)).CASES ?? []).find((x) => x.id === def.caseId);
  if (!raw) fail(`cases ファイルに ${def.caseId} が無い`);
  let manifest = null;
  if (!noAssets) { try { manifest = loadManifest(resolve(opt('--assets-dir', join(def.dir, 'assets')))); } catch (e) { fail(e.message); } }
  if (sendImages && !manifest) fail('--send-images には素材が要る（先に assets.mjs --pages-file …）');
  let prep; try { prep = await preparePages(raw, def.pages, currentDir, manifest); } catch (e) { fail(e.message); }
  const { c, pages, canaries, assets } = prep;
  const assetIds = assets.map((a) => a.id);
  const imagesAll = assets.filter(sendableImage).map((a) => ({ id: a.id, role: a.role, mime: a.mime, width: a.width, height: a.height, data: readFileSync(a.file).toString('base64') }));
  const images = sendImages ? imagesAll : [];
  const assetsSent = assets.map(({ file, bytes, mime, sendApproved, ...a }) => a); // 送る一覧（ローカルのパスは入れない）
  if (sendImages) for (const { model, provider } of plan) if (!IMAGE_PROVIDERS.includes(provider)) fail(`--send-images は ${IMAGE_PROVIDERS.join('・')} だけ: ${model}`);
  if (sendImages && !images.length) fail('--send-images: 渡してよい画像が 0 枚（assets-notes.json でロゴ・マスコットに sendImage: true と checkedBy を付けて assets.mjs をもう一度）');
  const byRole = assets.reduce((o, a) => ({ ...o, [a.role]: (o[a.role] ?? 0) + 1 }), {});
  console.log(`素材: ${assets.length} 点（${Object.entries(byRole).map(([r, n]) => `${r} ${n}`).join('・') || 'なし'}）／画像を送る: ${sendImages ? `${images.length} 枚（${images.map((i) => `${i.id} ${i.role}`).join('・')}）` : 'しない（文字の一覧だけ）'}`);
  const { canaryHits } = await import('./redact-real.mjs');

  // canary の関門（全モデル × 全ページの、各社の形の送信本文）
  let hits = 0;
  const bodies = [];
  const wire = (provider, req) => JSON.stringify(provider === 'anthropic' ? req : wireRequest(provider, req).body);
  for (const { model, provider } of plan) for (const p of pages) {
    const mk = (imgs) => buildPageRequest(c, p, p.snap, { model, effort: EFFORT, maxTokens: MAX_TOKENS, assets: assetsSent, images: imgs });
    const req = mk(images);
    const body = wire(provider, req);
    // 画像なし／画像ありの両方の形で照合（どちらも送り得る形なので）
    const textBody = wire(provider, mk([]));
    const h = canaryHits(body, canaries);
    const h2 = canaryHits(imagesAll.length && !images.length && IMAGE_PROVIDERS.includes(provider) ? wire(provider, mk(imagesAll)) : textBody, canaries);
    hits += h.names + h.domains + h2.names + h2.domains;
    bodies.push({ model, provider, page: p, req, chars: textBody.length, imageTokAll: imagesAll.reduce((a, i) => a + imageTokens(i), 0), imageTokAllWorst: imagesAll.reduce((a, i) => a + imageTokens(i, true), 0) });
    console.log(`canary ${model} ${p.id}: 登録名 ${h.names}／ドメイン ${h.domains}（照合 名前 ${canaries.names.length}・ドメイン ${canaries.domains.length}）／送信本文 ${body.length} 字（今のページ ${p.snap.stats.mainChars} 字・共通部分 ${p.snap.stats.chromeChars} 字）`);
  }
  if (hits) { console.error(`canary が送信本文に ${hits} 件残っている。どこへも送らずに止める`); process.exit(3); }
  console.log('canary 0（全モデル・全ページ）');

  // 費用の見積もり: 入力 = 送信本文（画像を除く）の字数（日本語は 1 字 ≒ 1 トークンを上限に、典型は 0.7）＋画像のトークン（幅×高さ÷750。最悪は縮小なし）、出力 = 典型 30k／最悪 max_tokens
  const est = (b, worst, withImages = sendImages) => costMicroUsd(b.model, { input: Math.ceil(b.chars * (worst ? 1 : 0.7)) + (withImages ? (worst ? b.imageTokAllWorst : b.imageTokAll) : 0), output: worst ? MAX_TOKENS : 30_000 });
  const out = resolve(opt('--out', join(here, 'out', `page-${new Date().toISOString().replace(/[:.]/g, '-')}`)));
  mkdirSync(join(out, 'requests'), { recursive: true });
  writeFileSync(join(out, 'meta.json'), JSON.stringify({ promptVersion: PROMPT_VERSION_PAGE, models: MODELS, case: c.id, pages: pages.map((p) => ({ id: p.id, label: p.label, stats: p.snap.stats, keyElements: p.snap.keyElements.map((e) => ({ id: e.id, min: e.min, total: e.words.length })) })), effort: EFFORT, maxTokens: MAX_TOKENS, capUsd: CAP, go, assets: assets.length, assetsByRole: byRole, sendImages, imagesSent: images.map((i) => i.id), startedAt: new Date().toISOString() }, null, 2));
  const usd = (bs, worst, wi) => +(bs.reduce((a, b) => a + est(b, worst, wi), 0) / 1e6).toFixed(2);
  const rows = plan.map(({ model, provider }) => { const bs = bodies.filter((b) => b.model === model); return { model, provider, keyEnv: KEY_ENV[provider], calls: bs.length, typicalUsd: usd(bs, false, false), worstUsd: usd(bs, true, false), typicalUsdImg: usd(bs, false, true), worstUsdImg: usd(bs, true, true), imageTokPerCall: bs[0]?.imageTokAll ?? 0 }; });
  console.table(rows);
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  console.log(`${PROMPT_VERSION_PAGE}: 予定 ${bodies.length} 回（${plan.length} モデル × ${pages.length} ページ。1 回 = 3 案）／画像なし: 推定 $${sum('typicalUsd').toFixed(2)}・最悪 $${sum('worstUsd').toFixed(2)}／--send-images（${imagesAll.length} 枚）: 推定 $${sum('typicalUsdImg').toFixed(2)}・最悪 $${sum('worstUsdImg').toFixed(2)}／今回は ${sendImages ? '画像あり' : '画像なし'}／上限 --cap $${CAP}`);
  for (const p of pages) console.log(`主要な要素 ${p.id}: ${p.snap.keyElements.map((e) => `${e.id} ${e.min}/${e.words.length}`).join('・')}`);
  if (!go) {
    for (const b of bodies) writeFileSync(join(out, 'requests', `${b.model}__${c.id}__${b.page.id}.json`), JSON.stringify(b.req, null, 2));
    console.log(`dry-run: 送信本文（キーなし）を ${join(out, 'requests')} に書いた。通信はしていない`);
    return;
  }
  const keys = {};
  for (const provider of new Set(plan.map((p) => p.provider))) { const k = process.env[KEY_ENV[provider]]; const pr = keyShapeProblem(provider, k); if (pr) fail(pr); keys[provider] = k; }
  const results = [];
  let spent = 0, reserved = 0, stop = null;
  const jobs = [...bodies];
  const save = () => writeFileSync(join(out, 'rows.json'), JSON.stringify(results, null, 2));
  async function worker() {
    while (jobs.length && !stop) {
      const b = jobs[0];
      const worst = est(b, true);
      if ((spent + reserved + worst) / 1e6 > CAP) { stop = `次の 1 回の最悪 $${(worst / 1e6).toFixed(2)} で上限 $${CAP} を超えるので止める`; break; }
      jobs.shift(); reserved += worst;
      const client = clientFor(b.provider, keys[b.provider]);
      const t0 = Date.now();
      const row = { model: b.model, case: c.id, page: b.page.id, promptVersion: PROMPT_VERSION_PAGE };
      let variants = null;
      try {
        const res = await client.create(b.req);
        const tokens = tokensOf(res.message);
        Object.assign(row, { ms: Date.now() - t0, tokens, costMicroUsd: costMicroUsd(b.model, tokens), stopReason: res.message?.stop_reason ?? null });
        const parsed = ['refusal', 'max_tokens'].includes(row.stopReason) ? { ok: false, reason: row.stopReason } : parsePageOutput(textOf(res.message));
        if (!parsed.ok) row.code = parsed.reason === 'refusal' || parsed.reason === 'max_tokens' ? parsed.reason : 'schema';
        else {
          variants = parsed.variants;
          row.code = 'ok';
          row.checks = variants.map((v, i) => ({ variant: LET[i], ...checkVariant(v.html, { brandHex: c.project.accent, inputs: b.page.inputs, ctaWords: b.page.ctaWords, keyElements: b.page.snap.keyElements, assetIds }) }));
          row.distinct = variantsDistinct(variants).distinct;
        }
      } catch {
        const e = client.lastError ?? { code: 'upstream' };
        Object.assign(row, { ms: Date.now() - t0, code: e.code, httpStatus: e.httpStatus ?? null, detail: scrubSecrets(e.detail ?? '', Object.values(keys)), costMicroUsd: 0 });
      }
      reserved -= worst; spent += row.costMicroUsd ?? 0;
      results.push(row);
      if (variants) {
        mkdirSync(join(out, 'html'), { recursive: true }); mkdirSync(join(out, 'raw'), { recursive: true });
        writeFileSync(join(out, 'raw', `${b.model}__${c.id}__${b.page.id}.json`), JSON.stringify({ promptVersion: PROMPT_VERSION_PAGE, variants }, null, 2));
        variants.forEach((v, i) => writeFileSync(join(out, 'html', `${b.model}__${c.id}__${b.page.id}__${LET[i]}.html`), v.html));
      }
      const ck = row.checks ?? [];
      console.log(`${b.model} ${b.page.id} ${row.code}${row.httpStatus ? '/' + row.httpStatus : ''} ${((row.ms ?? 0) / 1000).toFixed(0)}s $${((row.costMicroUsd ?? 0) / 1e6).toFixed(3)} 累計 $${(spent / 1e6).toFixed(2)}${ck.length ? ` 禁止=${ck.reduce((a, x) => a + x.forbidden, 0)} 要素欠け=${ck.filter((x) => !x.keyOk).length} ブランド色なし=${ck.filter((x) => !x.brandPresent).length} コントラスト不足=${ck.filter((x) => x.contrastOk === false).length} 素材 ${ck.map((x) => x.assetsUsed).join('/')} 点・不明ID=${ck.reduce((a, x) => a + x.assetUnknown, 0)}` : ''}`);
      const head = results.filter((r) => r.model === b.model);
      if (head.length === 2 && head.every((r) => r.code !== 'ok' && r.code !== 'schema')) stop = `${b.model}: 最初の 2 回がすべて失敗（${head.map((r) => r.code).join(',')}）。キー・課金・モデル名を確認`;
      save();
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  save();
  const g = writePageGallery(out, { caseId: c.id, siteName: c.project.siteName, pages, currentDir, manifest });
  console.log(`一覧: ${g.gallery}／盲検: ${g.sheet}（key.json は採点後に開く）`);
  if (stop) { console.error(stop); process.exit(1); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
