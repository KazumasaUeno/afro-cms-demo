// U3e: render / image の成果物を infra/.build/ に作る（デプロイ前に 1 回。成果物は git に入れない）。
//   .build/layer/{name}.zip       Chromium レイヤー（GitHub release をバージョン＋sha256 で固定。一致しなければ失敗）
//   .build/render-fn/             backend/dist + puppeteer-core + sharp（linux-arm64 向け。npm --os=linux --cpu=arm64）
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

function bundle(name, deps) {
  const out = join(build, name);
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  if (!existsSync(join(backend, 'dist', 'src', 'lambda'))) throw new Error('backend/dist が無い: backend で npm run build してから');
  cpSync(join(backend, 'dist'), out, { recursive: true });
  writeFileSync(join(out, 'package.json'), JSON.stringify({ name, private: true, type: 'module', dependencies: Object.fromEntries(deps.map((d) => [d, ver(d)])) }, null, 2) + '\n');
  // ネイティブ（sharp）は Lambda の linux-arm64 向けを取る。スクリプトは走らせない（--ignore-scripts。sharp 0.33+ は prebuilt の optional package を使う）
  execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=linux', '--cpu=arm64', '--libc=glibc'], { cwd: out, stdio: 'inherit', shell: process.platform === 'win32' });
  if (!existsSync(join(out, 'node_modules', '@img', 'sharp-linux-arm64'))) throw new Error(`${name}: @img/sharp-linux-arm64 が入っていない`);
  console.log(`${name}: ok (${deps.join(', ')})`);
}

await fetchLayer();
bundle('render-fn', ['puppeteer-core', 'sharp']);
bundle('image-fn', ['sharp']);
