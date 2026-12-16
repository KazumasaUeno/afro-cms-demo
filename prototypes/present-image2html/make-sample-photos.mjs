#!/usr/bin/env node
// 見本の「お客様の写真」（架空）を 2 枚だけ作る。1 回きり。費用は台帳（out/ledger.json）に入れる
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gemini, partsOf, costJpy, ledger } from './lib.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = 'gemini-3.1-flash-image';
const SHOTS = [
  ['photo-garden.jpg', '日本の保育園の園庭で、3〜5歳の子どもたちが芝生と木の遊具で楽しそうに遊んでいる自然な写真。晴れた午前、やわらかい光。顔ははっきり写さない後ろ姿や横顔中心。文字なし。', '3:2'],
  ['photo-room.jpg', '木の床と木の家具の明るい保育室の自然な写真。大きな窓から光が入り、積み木や絵本が置かれている。人物なし。文字なし。', '3:2'],
];
const book = await ledger(path.join(HERE, 'out'));
await mkdir(path.join(HERE, 'sample'), { recursive: true });
for (const [file, prompt, aspect] of SHOTS) {
  book.assertRoom(15);
  const r = await gemini(MODEL, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: aspect, imageSize: '1K' } } });
  const jpy = costJpy(MODEL, r.usage);
  await book.add({ step: `sample-${file}`, model: MODEL, ms: r.ms, jpy, usage: r.usage });
  const p = partsOf(r.json).find((x) => x.inlineData?.data);
  if (!p) throw new Error('画像が返らなかった');
  await writeFile(path.join(HERE, 'sample', file), Buffer.from(p.inlineData.data, 'base64'));
  console.log(`${file} ${(r.ms / 1000).toFixed(0)} 秒 ¥${jpy} (${p.inlineData.mimeType})`);
}
