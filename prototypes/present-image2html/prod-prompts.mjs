#!/usr/bin/env node
// 試作: 本番の指示文ビルダー（functions/lib/present/image2htmlPrompts.js。先に functions をビルドする）で、
// 試作の入力（out/aigran-input/input.json の形: kind・device・clientRequest・photos[{file,kind,usage}]・site{mustKeep,text}・answers）から
// リニューアルの StitchInput を組み、3 案の prompt-image-{n}.txt / prompt-html-{n}.txt を書く。run.mjs --prompt-file-dir で使う。
// 本番の関数を読むだけ（DB・設定・キーには触れない）。2026-12-17 I2H-2.1.0 の回帰（アイグラン）用。
//   node prod-prompts.mjs --input out/aigran-input/input.json --out out/aigran-i2h21-prompts
// 添付の順: 試作の photos を全部「今のサイトの画像」s1〜sN として渡す（ロゴは role logo・他は photo）。run.mjs も同じ順で添付する
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']] : acc), []),
);
const req = createRequire(import.meta.url);
const P = req(path.join(HERE, '..', '..', 'functions', 'lib', 'present', 'image2htmlPrompts.js'));

const input = JSON.parse(await readFile(path.resolve(args.input), 'utf8'));
const outDir = path.resolve(args.out);
await mkdir(outDir, { recursive: true });
const a = input.answers ?? {};
const hex = /#[0-9A-Fa-f]{6}/.exec(String(a.brandColor ?? ''))?.[0] ?? null;
const siteImages = (input.photos ?? []).map((p, i) => ({ id: i + 1, role: /ロゴ|logo/i.test(p.kind ?? '') ? 'logo' : 'photo', w: p.size?.w ?? 800, h: p.size?.h ?? 600, mime: 'image/jpeg', bytes: new Uint8Array(0) }));
const base = {
  brief: { goal: a.goal ?? '', audience: a.audience ?? '', impressions: a.impressions ?? [], mustKeep: input.site?.mustKeep ?? [], brandColor: hex, device: input.device === 'mobile' ? 'mobile' : 'pc' },
  outlineText: input.site?.text ?? '',
  deviceType: input.device === 'mobile' ? 'MOBILE' : 'DESKTOP',
  client: input.clientRequest ? { freeDesign: input.clientRequest, photos: [] } : null,
  photoImages: [],
  siteImages,
  newSite: input.kind === 'new' ? { siteType: input.newSite?.siteType ?? 'other' } : null,
};
for (const index of [0, 1, 2]) {
  const si = { ...base, index };
  await writeFile(path.join(outDir, `prompt-image-${index + 1}.txt`), P.buildImage2HtmlImagePrompt(si));
  await writeFile(path.join(outDir, `prompt-html-${index + 1}.txt`), P.buildImage2HtmlHtmlPrompt(si));
}
// run.mjs が data-i2h-photo="s{n}" を添付のファイルに戻せるよう、slot の対応を書く（ファイル名だけ）
await writeFile(path.join(outDir, 'slots.json'), JSON.stringify(siteImages.map((s) => `s${s.id}`)));
await writeFile(path.join(outDir, 'version.txt'), P.IMAGE2HTML_PROMPT_VERSION);
console.log(`${P.IMAGE2HTML_PROMPT_VERSION} → ${outDir}（3 案 × 2）`);
