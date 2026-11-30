#!/usr/bin/env node
// 評価用の素材フォルダ（将来の CMS「素材ドライブ」の代わり。2026-11-30 ユーザー判断 B: 公開サイトに載っている画像を取り込んで使わせる。
// 本番の素材ドライブは別に設計する）。prototypes/ だけ。AI は呼ばない。
//   node prototypes/ai-design-eval/assets.mjs --pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs [--max 30] [--refresh]
// - 対象: pages.mjs のページ（snapshot.mjs が取った current/raw/<id>.html を使う）＋同じサイトのトップ（/。転送先が既に取ったページなら読まない）
// - 取得: <img> の src だけ。同じ origin・https・汎用 UA・Cookie なし・1 つずつ順に（間を空ける）。snapshot.mjs の画像キャッシュがあればそれを使う
// - 外す: 他のサイト（広告・追跡）・1×1・noimage・マウスを載せたとき用の _on 画像・SVG・画像でない中身・1MB を超えるもの（縮小は依存が要るのでしない）
// - 出力: out/<案件>/assets/（Git に入らない）a01.png … と manifest.json
//   { id, file, mime, width, height, bytes, sourcePage, sourcePath, alt, nearby, role, description }
//   role の推定: logo / mascot / photo / banner / icon / illust（字句の目安。人の確認が正）
// - 写真（role photo）は職員・子どもの顔が写っている可能性がある（中身は見分けられない）。既定では AI へ画像を送らない（文字の説明だけ）
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const UA = 'Mozilla/5.0 (compatible; design-eval-assets/1.0)';
export const ASSET_LIMITS = { max: 30, maxJobPhotos: 6, maxBytes: 1_000_000, delayMs: 400, htmlBytes: 2_000_000 };
const ROLE_ORDER = ['logo', 'mascot', 'photo', 'banner', 'illust', 'icon'];
export const ROLE_JA = { logo: 'ロゴ', mascot: 'マスコット', photo: '写真', banner: 'バナー・文字の画像', illust: 'イラスト', icon: 'アイコン' };

/* ---------------- 純関数（テストする） ---------------- */

/** 画像の先頭のバイトから種類と大きさ（PNG / JPEG / GIF / WebP）。読めなければ null（画像でない中身＝エラーページ等） */
export function imageInfo(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf.readUInt32BE(0) === 0x89504e47) return { mime: 'image/png', ext: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.toString('ascii', 0, 4) === 'GIF8') return { mime: 'image/gif', ext: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16);
    const need = { VP8X: 30, 'VP8 ': 30, VP8L: 25 }[kind];
    if (!need || buf.length < need) return null; // 途中で切れた WebP は読まない（範囲外を読まない）
    if (kind === 'VP8X') return { mime: 'image/webp', ext: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { mime: 'image/webp', ext: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { mime: 'image/webp', ext: 'webp', width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }; }
    return null;
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', ext: 'jpg', width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return null;
  }
  return null;
}

const attr = (a, n) => a.match(new RegExp(String.raw`(?:^|\s)${n}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, 'i'))?.slice(1).find((x) => x !== undefined) ?? null;
const textOf = (h) => h.replace(/^[^<]*?>/, ' ').replace(/<[^>]*$/, ' ').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** ページの HTML から <img> の候補（src・alt・幅高さの属性・class・近くの文字）。同じ origin・https だけ */
export function imageCandidates(html, pageUrl) {
  const origin = new URL(pageUrl).origin;
  const out = [];
  const body = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, (m) => ' '.repeat(m.length));
  for (const m of body.matchAll(/<img\b([^>]*)>/gi)) {
    const a = m[1];
    const raw = (attr(a, 'src') ?? '').trim();
    if (!raw || /^data:/i.test(raw)) continue;
    let u; try { u = new URL(raw, pageUrl); } catch { continue; }
    if (u.origin !== origin || u.protocol !== 'https:') continue; // 他のサイト（広告・追跡・CDN）は取らない
    const after = textOf(body.slice(m.index + m[0].length, m.index + m[0].length + 400)).slice(0, 40);
    const before = textOf(body.slice(Math.max(0, m.index - 300), m.index)).slice(-40);
    out.push({ url: u.href, path: u.pathname, alt: (attr(a, 'alt') ?? '').replace(/\s+/g, ' ').trim(), cls: attr(a, 'class') ?? '', attrW: Number(attr(a, 'width')) || null, attrH: Number(attr(a, 'height')) || null, nearby: after || before });
  }
  return out;
}

/** 外す候補（取る前に分かるもの） */
export function skipReason(c) {
  if (/noimage|spacer|blank|pixel|1x1/i.test(c.path)) return 'placeholder';
  if (/_on\.(png|jpe?g|gif|webp)$/i.test(c.path)) return 'hover-duplicate';
  if (/\.svg$/i.test(c.path)) return 'svg';
  if (c.attrW && c.attrH && c.attrW <= 2 && c.attrH <= 2) return 'tracker-size';
  return null;
}

/** 役割の推定（字句の目安） */
export function roleOf({ path, alt = '', cls = '', width = 0, height = 0 }) {
  const s = `${path} ${cls}`;
  if (/logo/i.test(s) || /ロゴ/.test(alt)) return 'logo';
  if (/chara|mascot/i.test(s) || /キャラクター|マスコット/.test(alt)) return 'mascot';
  if (/illust/i.test(s)) return 'illust';
  if (/\/job\/\d+\/image|img_mv|\/mv\d|photo|\.jpe?g$/i.test(path) || (!/\.(png|gif|webp)$/i.test(path) && /\/image\//.test(path))) return 'photo';
  if (/btn_|bnr|banner|kv-txt/i.test(s) || (width >= 300 && width / Math.max(1, height) >= 3)) return 'banner';
  if (/ico|icon|arw|arrow|pagetop/i.test(s) || Math.max(width, height) <= 200) return 'icon';
  return 'banner';
}

/** 短い日本語の説明（ファイル名・URL は入れない＝送る文字に案件の名前の英字が混ざらない）。中身を見ていない写真は「未確認」と書く */
export function describe({ role, alt, nearby, path }, n) {
  const hint = alt || nearby || '';
  const q = (s) => (s ? `「${s.slice(0, 40)}」` : '');
  if (role === 'logo') return `会社のロゴ${q(alt)}。今のサイトではヘッダーとフッターにある`;
  if (role === 'mascot') return `公式マスコットのイラスト${q(alt)}`;
  if (role === 'photo') return /\/job\//.test(path) ? `求人カード${q(nearby) || ` ${n}`}の施設の写真（施設・人物が写っている可能性あり。中身は未確認）` : `トップのスライドの写真 ${n}（職員・子どもが写っている可能性あり。中身は未確認）`;
  if (role === 'banner') return `バナー・文字の画像${q(hint)}`;
  if (role === 'illust') return `飾りのイラスト${q(hint)}`;
  return `アイコン${q(hint) || '（矢印・飾り）'}`;
}

/** 候補 → 優先順（ロゴ・マスコット・写真・バナー・イラスト・アイコン。求人カードの写真は数を絞る）で max 件 */
export function pickAssets(cands, { max = ASSET_LIMITS.max, maxJobPhotos = ASSET_LIMITS.maxJobPhotos } = {}) {
  const seen = new Set();
  const uniq = cands.filter((c) => !skipReason(c) && !seen.has(c.url) && seen.add(c.url));
  const withRole = uniq.map((c, i) => ({ ...c, i, role: roleOf({ ...c, width: c.attrW ?? 0, height: c.attrH ?? 0 }) }));
  let jobs = 0;
  const sorted = withRole.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.i - b.i);
  return sorted.filter((c) => !(c.role === 'photo' && /\/job\//.test(c.path) && ++jobs > maxJobPhotos)).slice(0, max);
}

/** 画像を AI に渡す承認: sendImage と checkedBy に加え、確かめた画像の sha1 が今の中身と一致するときだけ（同じパスで画像が差し替わったら再承認。Codex P1 2026-11-30） */
export const approvalOf = (note, sha) => note?.sendImage === true && typeof note.checkedBy === 'string' && !!note.checkedBy.trim() && typeof note.sha1 === 'string' && note.sha1 === sha;

/* ---------------- 取得 ---------------- */

const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 1 つ取る。curl に転送を任せない（-L なし）: 転送先を自分で解決し、https・同じ origin のときだけ次を取る（外へは 1 回も出ない）。最大 3 回 */
function curlTo(url, file, maxBytes, origin) {
  mkdirSync(dirname(file), { recursive: true });
  let cur = url;
  for (let hop = 0; hop <= 3; hop++) {
    const r = spawnSync('curl', ['-sS', '--proto', '=https', '--max-time', '30', '--max-filesize', String(maxBytes), '-A', UA, '-o', file, '-w', '%{http_code} %{redirect_url}', cur], { encoding: 'utf8' });
    const [code, next] = (r.stdout ?? '').trim().split(' ');
    if (r.status === 0 && code === '200') return { ok: true, effective: cur, error: null };
    rmSync(file, { force: true });
    if (r.status !== 0 || !/^30[1278]$/.test(code ?? '') || !next) return { ok: false, effective: null, error: (r.stderr || `HTTP ${code}`).trim().slice(0, 120) };
    let u; try { u = new URL(next, cur); } catch { return { ok: false, effective: null, error: 'redirect: 読めない転送先' }; }
    if (u.protocol !== 'https:' || u.origin !== origin) return { ok: false, effective: null, error: 'redirect: 別のサイトへの転送（取らない）' };
    cur = u.href;
  }
  return { ok: false, effective: null, error: 'redirect: 転送が多すぎる' };
}

export async function importAssets({ caseId, pages, dir }, { max = ASSET_LIMITS.max, refresh = false, log = console.log } = {}) {
  const origin = new URL(pages[0].url).origin;
  const raw = join(dir, 'current', 'raw');
  const assetsDir = join(dir, 'assets');
  const cacheDir = join(assetsDir, '.cache');
  mkdirSync(cacheDir, { recursive: true });
  let network = 0;
  const polite = async () => { if (network++) await sleep(ASSET_LIMITS.delayMs); };
  const srcPages = [];
  for (const p of pages) {
    const f = join(raw, `${p.id}.html`);
    if (!existsSync(f)) throw new Error(`${f} が無い。先に snapshot.mjs --pages-file …`);
    srcPages.push({ id: p.id, label: p.label, url: p.url, html: readFileSync(f, 'utf8') });
  }
  // サイトのトップ（/）。転送先が既に取ったページと同じなら足さない
  const topFile = join(cacheDir, 'top.html');
  await polite();
  const t = !refresh && existsSync(topFile) && existsSync(join(cacheDir, 'top.url')) ? { ok: true, effective: readFileSync(join(cacheDir, 'top.url'), 'utf8') } : curlTo(`${origin}/`, topFile, ASSET_LIMITS.htmlBytes, origin);
  if (t.ok) {
    writeFileSync(join(cacheDir, 'top.url'), t.effective);
    const same = pages.some((p) => new URL(p.url).href.replace(/\/$/, '') === new URL(t.effective).href.replace(/\/$/, ''));
    if (!same) srcPages.push({ id: 'top', label: 'サイトのトップ', url: t.effective, html: readFileSync(topFile, 'utf8') });
    else log(`サイトのトップ（/）は ${new URL(t.effective).pathname} へ転送 = 取得済みのページと同じ（足さない）`);
  } else log(`サイトのトップ（/）: 取れない（${t.error}）。足さない`);

  const cands = srcPages.flatMap((p) => imageCandidates(p.html, p.url).map((c) => ({ ...c, page: p })));
  const picked = pickAssets(cands, { max: max * 2 }); // 取ってから外すもの（1MB 超・画像でない）があるので多めに
  const assets = [];
  const skipped = cands.filter((c) => skipReason(c)).map((c) => ({ path: c.path, reason: skipReason(c) }));
  const counter = {};
  const shas = new Set();
  // 人が書いた説明（任意。out/<案件>/assets-notes.json = { "<sourcePath>": { "role": "mascot", "description": "…", "sendImage": true, "checkedBy": "誰がいつ目で確認したか", "sha1": "確かめた画像の sha1（manifest の sha1）" } }）。
  // 素材ドライブで人が付ける説明と「画像を AI に渡してよい」の承認の代わり。役割の自動推定だけでは画像を渡さない（Codex P1 2026-11-30）
  const notesFile = join(dir, 'assets-notes.json');
  const notes = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : {};
  for (const c of picked) {
    if (assets.length >= max) break;
    const ext = (c.path.match(/\.([a-z0-9]+)$/i)?.[1] ?? 'bin').toLowerCase();
    const snapCache = join(raw, 'img', `${hash(c.url)}.${ext}`); // snapshot.mjs の画像キャッシュ（400KB まで）
    const mine = join(cacheDir, `${hash(c.url)}.${ext}`);
    let file = null;
    if (!refresh && existsSync(snapCache) && statSync(snapCache).size > 0) file = snapCache;
    else if (!refresh && existsSync(mine) && statSync(mine).size > 0) file = mine;
    else { await polite(); const g = curlTo(c.url, mine, ASSET_LIMITS.maxBytes, origin); if (g.ok) file = mine; else { skipped.push({ path: c.path, reason: `fetch: ${g.error}` }); continue; } }
    const buf = readFileSync(file);
    if (buf.length > ASSET_LIMITS.maxBytes) { skipped.push({ path: c.path, reason: 'over-1MB' }); continue; }
    const info = imageInfo(buf);
    if (!info) { skipped.push({ path: c.path, reason: 'not-an-image' }); continue; }
    if (info.width <= 2 && info.height <= 2) { skipped.push({ path: c.path, reason: 'tracker-size' }); continue; }
    const sha = createHash('sha1').update(buf).digest('hex');
    if (shas.has(sha)) { skipped.push({ path: c.path, reason: 'same-content' }); continue; } // 求人カードで同じ写真が使い回されている
    shas.add(sha);
    const note = notes[c.path] ?? {};
    const role = note.role ?? roleOf({ ...c, width: info.width, height: info.height });
    const id = `a${String(assets.length + 1).padStart(2, '0')}`;
    const ck = `${role}${/\/job\//.test(c.path) ? '-job' : ''}`;
    counter[ck] = (counter[ck] ?? 0) + 1;
    copyFileSync(file, join(assetsDir, `${id}.${info.ext}`));
    assets.push({ id, file: `${id}.${info.ext}`, mime: info.mime, width: info.width, height: info.height, bytes: buf.length, sourcePage: c.page.id, sourcePageLabel: c.page.label, sourcePath: c.path, alt: c.alt, nearby: c.nearby, role, description: note.description ?? describe({ ...c, role }, counter[ck]), ...(note.description ? { descriptionBy: 'notes' } : {}), sha1: sha, ...(approvalOf(note, sha) ? { sendApproved: true, checkedBy: note.checkedBy } : {}) });
  }
  const manifest = { caseId, origin, importedAt: new Date().toISOString(), note: '公開サイトの画像の写し（評価用。Git に入らない）。写真は人物が写っている可能性あり', assets, skipped };
  writeFileSync(join(assetsDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

/** manifest.json を読む（無ければ null）。テストと run-page-eval から */
export function loadManifest(assetsDir) {
  const f = join(assetsDir, 'manifest.json');
  if (!existsSync(f)) return null;
  const m = JSON.parse(readFileSync(f, 'utf8'));
  for (const a of m.assets ?? []) {
    if (!/^a\d{2}$/.test(a.id) || !/^a\d{2}\.(png|jpg|gif|webp)$/.test(a.file)) throw new Error(`manifest の形が違う: ${a.id}`);
  }
  return { ...m, dir: assetsDir };
}

/** id → data URI（一覧・盲検で asset:<id> を本物の画像にする） */
export function assetDataUris(manifest) {
  if (!manifest) return {};
  return Object.fromEntries(manifest.assets.filter((a) => existsSync(join(manifest.dir, a.file))).map((a) => [a.id, `data:${a.mime};base64,${readFileSync(join(manifest.dir, a.file)).toString('base64')}`]));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const file = opt('--pages-file');
  if (!file) { console.error('--pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs を指定'); process.exit(2); }
  const max = Number(opt('--max', String(ASSET_LIMITS.max)));
  if (!(max >= 1 && max <= 60)) { console.error('--max は 1〜60'); process.exit(2); }
  const { loadPages } = await import('./snapshot.mjs');
  let def; try { def = await loadPages(file); } catch (e) { console.error(e.message); process.exit(2); }
  try {
    const m = await importAssets(def, { max, refresh: args.includes('--refresh') });
    const by = {}; for (const a of m.assets) by[a.role] = (by[a.role] ?? 0) + 1;
    const total = m.assets.reduce((s, a) => s + a.bytes, 0);
    console.log(`素材 ${m.assets.length} 点（${Object.entries(by).map(([r, n]) => `${r} ${n}`).join('・')}）／合計 ${(total / 1024).toFixed(0)}KB／外した ${m.skipped.length} 件`);
    console.log(`保存: ${join(def.dir, 'assets')}（Git に入らない）。写真は人物が写っている可能性あり（既定では AI へ画像を送らない）`);
  } catch (e) { console.error(e.message); process.exit(2); }
}
