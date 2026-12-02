#!/usr/bin/env node
// U0 live runner: N parallel generations (default 3) + get_screen + download-host check. prototypes/ only.
// Fictional sample content only. No production DB / auth / API. No SDK.
//
//   node prototypes/present-stitch-spike/run-live.mjs --dry-run          ... print requests, no network, no key
//   node prototypes/present-stitch-spike/run-live.mjs                    ... live (needs STITCH_API_KEY in the environment)
//   options: --web-only  --fife-width 1280  --n 3  --rounds 1  --budget-ms 600000  --device MOBILE|DESKTOP|TABLET|AGNOSTIC  --model GEMINI_3_FLASH|GEMINI_3_1_PRO
//
// The key is read ONLY from process.env.STITCH_API_KEY. It is never printed or written. Output: ./out/<timestamp>/ (gitignored).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_TYPES, MODEL_IDS, STITCH_MCP_URL, SpikeError, buildHeaders, createSession, createProjectCall, generateScreenCall,
  imageKind, probeDownload, projectIdOf, screenFiles, screenFromGenerate, screenIdOf, screensFromList, scrub, unwrapHtml,
} from './stitch-mcp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const PLAN_BUDGET_MS = 180_000; // plan §8 U3: 180 s incl. poll per variant

// Fictional bakery. No real person, company, URL or contact. Directions mirror the 3-proposal idea (safe / bold / warm).
export const SAMPLE = {
  brand: '架空のパン屋「こむぎ日和」（サンプル）',
  color: '#C8743A',
  page: 'トップページ',
  directions: ['落ち着いた王道（読みやすさ優先）', '写真を大きく使う大胆な構成', '手書き風の温かい雰囲気'],
};
export function samplePrompt(i, s = SAMPLE, webOnly = false) {
  return [
    ...(webOnly ? ['出力は Web ページ 1 画面の UI デザインにしてください（写真やイラスト 1 枚だけの画像は出力しないでください）。'] : []),
    `日本語の Web サイトの${s.page}を 1 画面デザインしてください。対象は${s.brand}です。`,
    `方向性: ${s.directions[i % s.directions.length]}。ブランド色は ${s.color}。`,
    '構成: ヘッダー（ロゴ文字・メニュー）、ヒーロー（キャッチコピー「毎朝、焼きたてを。」）、おすすめ商品 3 点のカード、',
    '営業時間（7:00〜18:00 / 火曜定休）、アクセス（地図の場所だけ。住所は「〇〇市△△町 1-2-3（架空）」）、フッター。',
    '電話番号・メールアドレス・実在の店名や人名は入れないでください。',
  ].join('\n');
}

function args(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const n = Number(opt('--n', '3')), rounds = Number(opt('--rounds', '1')), budgetMs = Number(opt('--budget-ms', '600000'));
  const device = opt('--device'), model = opt('--model');
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error('--n 1..5');
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 3) throw new Error('--rounds 1..3');
  if (!Number.isFinite(budgetMs) || budgetMs < 30_000 || budgetMs > 900_000) throw new Error('--budget-ms 30000..900000');
  if (device && !DEVICE_TYPES.includes(device)) throw new Error(`--device ${DEVICE_TYPES.join('|')}`);
  if (model && !MODEL_IDS.includes(model)) throw new Error(`--model ${MODEL_IDS.join('|')}`);
  const fife = opt('--fife-width');
  if (fife !== undefined && !/^[1-9][0-9]{2,3}$/.test(fife)) throw new Error('--fife-width 100..9999');
  return { n, rounds, budgetMs, device, model, fife, webOnly: argv.includes('--web-only'), dry: argv.includes('--dry-run') };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errRow = (e) => ({ code: e instanceof SpikeError ? e.code : 'UNEXPECTED', httpStatus: e?.httpStatus ?? null, rpcCode: e?.rpcCode ?? null });

/** One variant: generate (no retry: reference says do not retry on connection errors) -> recover via list_screens -> get_screen -> downloads. */
async function runVariant({ key, projectId, i, prompt, device, model, budgetMs, outDir, tag, fife }) {
  const t0 = Date.now();
  const row = { variant: i, promptChars: prompt.length, device: device ?? null, model: model ?? null };
  const s = createSession({ key });
  try {
    let screen = null;
    try {
      const raw = await s.generateScreen({ projectId, prompt, deviceType: device, modelId: model }, budgetMs);
      screen = screenFromGenerate(raw);
      row.generate = { code: screen ? 'ok' : 'INCOMPLETE', ms: Date.now() - t0, topKeys: Object.keys(raw ?? {}).slice(0, 10), responseBytes: s.lastResponseBytes };
    } catch (e) {
      row.generate = { ...errRow(e), ms: Date.now() - t0 };
      if (!['TIMEOUT', 'NETWORK'].includes(row.generate.code)) throw e;
    }
    // Recovery: find our screen by its prompt (Screen.prompt) in list_screens until the budget ends. Parallel-safe (prompts differ).
    while (!screen && Date.now() - t0 < budgetMs) {
      await sleep(15_000);
      const list = screensFromList(await s.listScreens({ projectId }, 30_000).catch(() => null));
      screen = list.find((x) => typeof x?.prompt === 'string' && x.prompt.trim() === prompt.trim()) ?? null;
      if (screen) row.recoveredFromList = true;
    }
    if (!screen) throw new SpikeError('NO_SCREEN', null);
    row.screenMs = Date.now() - t0;
    row.withinPlanBudget = row.screenMs <= PLAN_BUDGET_MS;
    const screenId = screenIdOf(screen);
    // Like the SDK (Screen.getHtml/getImage): prefer download URLs already in the generate response; get_screen is a fallback.
    // 2026-12-02 live: get_screen right after generate returned TOOL_INVALID_ARGUMENT x3 -> record it, do not fail the variant.
    row.generateScreenKeys = Object.keys(screen ?? {}).slice(0, 20);
    row.screenType = typeof screen?.screenType === 'string' ? screen.screenType.slice(0, 40) : null;
    row.deviceTypeOut = typeof screen?.deviceType === 'string' ? screen.deviceType.slice(0, 40) : null;
    row.size = { width: screen?.width ?? null, height: screen?.height ?? null };
    const t1 = Date.now();
    const full = await s.getScreen({ projectId, screenId }, 60_000).catch((e) => { row.getScreen = errRow(e); return null; });
    row.getScreenMs = Date.now() - t1;
    if (full) row.getScreen = { code: 'ok', screenKeys: Object.keys(full).slice(0, 20) };
    const files = screenFiles(screen?.htmlCode || screen?.screenshot ? screen : (full ?? screen));
    row.files = { html: { host: files.html.host, https: files.html.https, mimeType: files.html.mimeType, keyAllowed: files.html.keyAllowed }, screenshot: { host: files.screenshot.host, https: files.screenshot.https, mimeType: files.screenshot.mimeType, keyAllowed: files.screenshot.keyAllowed } };
    for (const kind of ['html', 'screenshot']) {
      const f = files[kind];
      if (!f.url) { row[`${kind}Download`] = { result: 'NO_URL' }; continue; }
      const p = await probeDownload(f.url, { key });
      const { body, ...facts } = p;
      row[`${kind}Download`] = facts;
      if (!body) continue;
      if (kind === 'html') {
        const raw = new TextDecoder().decode(body);
        const html = unwrapHtml(raw);
        row.htmlWrapped = html !== raw;
        row.htmlBytes = Buffer.byteLength(html);
        row.htmlHasTailwindCdn = /<script[^>]+src="https:\/\/cdn\.tailwindcss\.com/i.test(html);
        row.htmlScriptTags = (html.match(/<script\b/gi) ?? []).length;
        writeFileSync(join(outDir, `${tag}-v${i}.html`), html);
      } else {
        let img = body;
        try { const j = JSON.parse(new TextDecoder().decode(body)); if (typeof j?.dataString === 'string') { img = Buffer.from(j.dataString, 'base64'); row.screenshotWrapped = { mimeType: String(j?.imageMetadata?.mimeType ?? '').slice(0, 20) }; } } catch { /* raw image */ }
        row.screenshotKind = imageKind(img);
        row.screenshotBytes = img.length;
        row.screenshotDownloadBytes = body.length;
        // (a) FIFE sizing suffix like the SDK's buildFifeSuffix (=w1280). Same host -> same key rule.
        if (fife) {
          const pf = await probeDownload(`${f.url}=w${fife}`, { key });
          const { body: fb, ...ff } = pf; row.fife = { width: Number(fife), ...ff };
          if (fb) { let fi = fb; try { const j = JSON.parse(new TextDecoder().decode(fb)); if (typeof j?.dataString === 'string') fi = Buffer.from(j.dataString, 'base64'); } catch { /* raw */ }
            row.fife.kind = imageKind(fi); row.fife.bytes = fi.length;
            if (row.fife.kind === 'png' && fi.length > 24) row.fife.px = { w: fi.readUInt32BE(16), h: fi.readUInt32BE(20) };
            writeFileSync(join(outDir, `${tag}-v${i}-w${fife}.${row.fife.kind ?? 'bin'}`), fi); }
        }
        writeFileSync(join(outDir, `${tag}-v${i}.${row.screenshotKind ?? 'bin'}`), img);
      }
    }
    row.code = 'ok';
  } catch (e) {
    Object.assign(row, errRow(e));
  }
  row.totalMs = Date.now() - t0;
  return row;
}

async function main() {
  const o = args(process.argv.slice(2));
  const prompts = Array.from({ length: o.n }, (_, i) => samplePrompt(i, SAMPLE, o.webOnly));
  if (o.dry) {
    const projectTitle = 'present-spike (sample)';
    console.log(JSON.stringify({
      endpoint: STITCH_MCP_URL,
      headers: buildHeaders({ url: STITCH_MCP_URL, key: 'DRY_RUN_PLACEHOLDER_KEY' }), // shows that the header is attached for this host
      createProject: createProjectCall(1, projectTitle),
      generate: prompts.map((p, i) => generateScreenCall(i + 2, { projectId: '1234567890', prompt: p, deviceType: o.device, modelId: o.model })),
    }, null, 2).replace('DRY_RUN_PLACEHOLDER_KEY', '[REDACTED]'));
    console.log('dry-run: no network call was made.');
    return;
  }
  const key = process.env.STITCH_API_KEY;
  if (!key || key.trim().length < 20) {
    console.error('STITCH_API_KEY is not set. Set it in this shell only (do not write it to a file), then re-run. Nothing was sent.');
    process.exit(2);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = resolve(join(here, 'out', stamp));
  mkdirSync(outDir, { recursive: true });
  const result = { startedAt: new Date().toISOString(), endpoint: STITCH_MCP_URL, options: { ...o, dry: undefined }, rounds: [] };
  const save = () => writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  try {
    for (let r = 0; r < o.rounds; r++) {
      const round = { round: r };
      const t0 = Date.now();
      const s = createSession({ key });
      const created = await s.createProject(`present-spike ${stamp.slice(0, 16)} r${r}`, 60_000);
      const projectId = projectIdOf(created);
      round.createProjectMs = Date.now() - t0;
      round.sessionIdIssued = Boolean(s.sessionId);
      const tg = Date.now();
      const settled = await Promise.allSettled(prompts.map((prompt, i) => runVariant({ key, projectId, i, prompt, device: o.device, model: o.model, budgetMs: o.budgetMs, outDir, tag: `r${r}`, fife: o.fife })));
      round.parallelWallMs = Date.now() - tg;
      round.variants = settled.map((x) => (x.status === 'fulfilled' ? x.value : { code: 'UNEXPECTED' }));
      result.rounds.push(round);
      save();
      for (const v of round.variants) {
        console.log(`r${r} v${v.variant} ${v.code} screen=${v.screenMs ?? '-'}ms total=${v.totalMs}ms html=${v.files?.html?.host ?? '-'}:${v.htmlDownload?.result ?? '-'}${v.htmlDownload?.keySkipped ? '(key skipped)' : ''} shot=${v.files?.screenshot?.host ?? '-'}:${v.screenshotDownload?.result ?? '-'} ${v.httpStatus ?? ''}`);
      }
      console.log(`r${r} parallel wall ${round.parallelWallMs}ms (plan budget ${PLAN_BUDGET_MS}ms per variant)`);
    }
  } catch (e) {
    result.fatal = errRow(e);
    console.error(`fatal ${result.fatal.code} ${result.fatal.httpStatus ?? ''}`);
  } finally {
    result.finishedAt = new Date().toISOString();
    // Defence in depth: the key must never be in the saved result.
    const text = JSON.stringify(result, null, 2);
    writeFileSync(join(outDir, 'result.json'), scrub(text, [key]));
    console.log(`result: ${join(outDir, 'result.json')}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
