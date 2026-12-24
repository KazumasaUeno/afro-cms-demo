// U3e: render / image の成果物を infra/.build/ に作る（デプロイ前に 1 回。成果物は git に入れない）。
//   .build/layer/{name}.zip       Chromium レイヤー（GitHub release をバージョン＋sha256 で固定。一致しなければ失敗）
//   .build/fonts/                 Noto Sans JP（OFL。GitHub release を sha256 で固定。一致しなければ失敗）。render-fn に fonts/ + fontconfig/ として同梱（SEC C2）
//   .build/render-fn/             backend/dist + puppeteer-core + sharp（linux-arm64 向け。infra/render-bundle/render-fn の lock で npm ci）
//   .build/image-fn/              backend/dist + sharp のみ
// 前提: backend で `npm run build` 済み（backend/dist/src/lambda/ がある）。ネットワークが要る。秘密は扱わない。
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const infra = join(here, '..');
const backend = join(infra, '..', 'backend');
const build = join(infra, '.build');
const layer = JSON.parse(readFileSync(join(infra, 'lib', 'render-layer.json'), 'utf8'));
const font = JSON.parse(readFileSync(join(infra, 'lib', 'render-font.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(backend, 'package.json'), 'utf8'));
const ver = (n) => { const v = { ...pkg.dependencies, ...pkg.devDependencies }[n]; if (!v || !/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`${n} は固定バージョンで backend/package.json にあること: ${v}`); return v; };

const sha256File = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

async function fetchLayer() {
  const dir = join(build, 'layer'); mkdirSync(dir, { recursive: true });
  const dest = join(dir, layer.name);
  if (existsSync(dest) && sha256File(dest) === layer.sha256) { console.log(`layer: cached (${layer.sha256.slice(0, 12)})`); return; }
  console.log(`layer: downloading ${layer.name}`);
  const res = await fetch(layer.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  const got = sha256File(tmp);
  if (got !== layer.sha256 || statSync(tmp).size !== layer.bytes) { rmSync(tmp); throw new Error(`layer sha256/size mismatch: got ${got}`); }
  rmSync(dest, { force: true }); // rename は同ボリュームなので copy で足りる
  cpSync(tmp, dest); rmSync(tmp);
  console.log('layer: verified sha256');
}

// SEC C2: Noto Sans JP（OFL）を固定の release から取り、sha256 を検証して必要な 3 ウェイトと LICENSE だけを取り出す
async function fetchFonts() {
  const dir = join(build, 'fonts'); mkdirSync(dir, { recursive: true });
  const zip = join(dir, 'source.zip');
  if (!(existsSync(zip) && sha256File(zip) === font.sha256)) {
    console.log(`fonts: downloading ${font.release}`);
    const res = await fetch(font.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`font download failed: HTTP ${res.status}`);
    const tmp = `${zip}.part`;
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    const got = sha256File(tmp);
    if (got !== font.sha256 || statSync(tmp).size !== font.bytes) { rmSync(tmp); throw new Error(`font zip sha256/size mismatch: got ${got}`); }
    rmSync(zip, { force: true }); cpSync(tmp, zip); rmSync(tmp);
  }
  console.log('fonts: verified sha256');
  const ex = join(dir, 'x'); rmSync(ex, { recursive: true, force: true }); mkdirSync(ex, { recursive: true });
  // unzip があれば使う。無ければ bsdtar（Windows 標準の tar は zip を展開できる）。パスの "C:" を tar が遠隔と誤解しないよう相対パスで実行する
  const names = [...font.files, 'LICENSE'];
  try { execFileSync('unzip', ['-q', '-o', 'source.zip', ...names, '-d', 'x'], { cwd: dir, stdio: 'inherit' }); }
  catch { execFileSync('tar', ['-xf', 'source.zip', '-C', 'x', ...names], { cwd: dir, stdio: 'inherit' }); }
  for (const f of [...font.files, 'LICENSE']) if (!existsSync(join(ex, f))) throw new Error(`font: ${f} が zip に無い`);
  return ex;
}

// fontconfig: 同梱フォントだけを見る（+ Chromium レイヤーが /tmp/fonts へ展開するラテン文字用）。外部取得なし
export const FONTS_CONF = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>/var/task/fonts</dir>
  <dir>/tmp/fonts</dir>
  <cachedir>/tmp/fontconfig-cache</cachedir>
  <alias><family>sans-serif</family><prefer><family>Noto Sans JP</family></prefer></alias>
  <alias><family>serif</family><prefer><family>Noto Sans JP</family></prefer></alias>
  <alias><family>monospace</family><prefer><family>Noto Sans JP</family></prefer></alias>
</fontconfig>
`;

function addFonts(out, ex) {
  const fd = join(out, 'fonts'); mkdirSync(fd, { recursive: true });
  for (const f of font.files) cpSync(join(ex, f), join(fd, f));
  cpSync(join(ex, 'LICENSE'), join(fd, 'LICENSE.NotoSansJP.txt'));
  const cd = join(out, 'fontconfig'); mkdirSync(cd, { recursive: true });
  writeFileSync(join(cd, 'fonts.conf'), FONTS_CONF);
}

// 依存は infra/render-bundle/{name}/ の package.json + package-lock.json（コミット済み。backend/package-lock.json と同じ解決）。
// lock が無い・package.json と食い違う・backend の固定バージョンと食い違うときは失敗する（`npm ci` が検査する）。
export function checkLock(name, deps, dir) {
  const pj = join(dir, 'package.json'), lk = join(dir, 'package-lock.json');
  if (!existsSync(pj) || !existsSync(lk)) throw new Error(`${name}: ${dir} に package.json / package-lock.json が無い（コミット済みの lock が必須）`);
  const want = Object.fromEntries(deps.map((d) => [d, ver(d)]));
  const got = JSON.parse(readFileSync(pj, 'utf8')).dependencies ?? {};
  if (JSON.stringify(want) !== JSON.stringify(got)) throw new Error(`${name}: package.json の dependencies が backend の固定バージョンと食い違う: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
  const root = JSON.parse(readFileSync(lk, 'utf8')).packages?.[''];
  if (JSON.stringify(root?.dependencies ?? {}) !== JSON.stringify(want)) throw new Error(`${name}: package-lock.json が package.json と同期していない`);
}

function bundle(name, deps, fontsDir) {
  const src = join(infra, 'render-bundle', name);
  checkLock(name, deps, src);
  const out = join(build, name);
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  if (!existsSync(join(backend, 'dist', 'src', 'lambda'))) throw new Error('backend/dist が無い: backend で npm run build してから');
  cpSync(join(backend, 'dist'), out, { recursive: true });
  cpSync(join(src, 'package.json'), join(out, 'package.json')); cpSync(join(src, 'package-lock.json'), join(out, 'package-lock.json'));
  // ネイティブ（sharp）は Lambda の linux-arm64 向けを取る。スクリプトは走らせない（--ignore-scripts。sharp 0.33+ は prebuilt の optional package を使う）。npm ci は lock と package.json が食い違えば失敗する
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=linux', '--cpu=arm64', '--libc=glibc'], { cwd: out, stdio: 'inherit', shell: process.platform === 'win32' });
  if (!existsSync(join(out, 'node_modules', '@img', 'sharp-linux-arm64'))) throw new Error(`${name}: @img/sharp-linux-arm64 が入っていない`);
  if (fontsDir) addFonts(out, fontsDir);
  console.log(`${name}: ok (${deps.join(', ')}${fontsDir ? ', fonts' : ''})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await fetchLayer();
  const fontsDir = await fetchFonts();
  bundle('render-fn', ['puppeteer-core', 'sharp'], fontsDir);
  bundle('image-fn', ['sharp']);
}
