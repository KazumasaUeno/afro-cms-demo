#!/usr/bin/env node
// 試作: 公開サイトを 1 回だけ取得し、文字・ロゴ・主な写真を input.json にまとめる（out/ はコミットしない）。
// 使い方: node build-input.mjs https://aigran-recruit.net/ [出力フォルダ]
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageSize } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const url = process.argv[2] ?? 'https://aigran-recruit.net/';
const outDir = path.resolve(process.argv[3] ?? path.join(HERE, 'out', 'aigran-input'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const get = async (u) => {
  const r = await fetch(u, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error(`${u} HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};

const html = (await get(url)).toString('utf8');
// ---- 文字 ----
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const body = html
  .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|li|h\d|dt|dd|div|a|tr|section)>/gi, '\n')
  .replace(/<[^>]+>/g, '');
const seen = new Set();
const lines = decode(body).split('\n').map((l) => l.replace(/[\u200b\s]+/g, ' ').trim()).filter((l) => l && !seen.has(l) && seen.add(l));
const text = lines.join('\n').slice(0, 3500);

// ---- 画像（ロゴ＋主な写真。小さいアイコン・ボタン画像は除く） ----
const imgs = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)].map((m) => ({ tag: m[0], src: m[1] }));
const abs = (s) => new URL(s, url).href;
const pick = [];
const add = (re, kind, usage) => { const f = imgs.find((i) => re.test(i.src)); if (f && !pick.some((p) => p.url === abs(f.src))) pick.push({ url: abs(f.src), kind, usage }); };
add(/text_logo/, 'ロゴ', 'ヘッダーの左上にそのまま置く（作り直さない）');
add(/img_chara/, 'マスコット', '公式マスコット。ヒーローや応募ボタン付近など目立つ所に使う');
for (const f of imgs.filter((i) => /img_mv\d+\.jpg/.test(i.src)).slice(0, 4)) pick.push({ url: abs(f.src), kind: '写真', usage: '今のサイトのメイン写真。適した場所に使う' });

await mkdir(outDir, { recursive: true });
const photos = [];
for (const [i, p] of pick.entries()) {
  const buf = await get(p.url);
  const file = `site-${i + 1}${path.extname(new URL(p.url).pathname).toLowerCase() || '.jpg'}`;
  await writeFile(path.join(outDir, file), buf);
  photos.push({ file, kind: p.kind, usage: p.usage, size: imageSize(buf), from: p.url });
  console.log(file, p.kind, JSON.stringify(imageSize(buf)), buf.length);
}

const input = {
  kind: 'renewal', device: 'desktop', page: 'トップページ',
  clientRequest: '今のサイトが古く見えるので、新しく信頼感のある明るい印象にしたい。求職者が求人を探して応募しやすいページにしてほしい。色は水色（#4FB3E8）を基調に、明るく。写真は実写中心。',
  photos,
  site: { name: '株式会社アイグラン（求人サイト）', industry: '保育園・児童発達支援などの運営（採用サイト）', mustKeep: ['求人一覧（中途・新卒・パート）', '現在地から求人を探す', '新規開園のオープニング求人', '家賃補助あり対象施設の求人'], text },
  answers: { goal: '応募', pain: '古く見える', audience: '求職者', impressions: ['信頼', '明るい'], brandColor: '水色 #4FB3E8' },
};
await writeFile(path.join(outDir, 'input.json'), JSON.stringify(input, null, 2));
console.log(`text ${text.length} 文字 ／ ${path.join(outDir, 'input.json')}`);
