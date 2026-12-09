#!/usr/bin/env node
// node scripts/test-storage.mjs — storage.rules のテスト（Firestore と Storage のエミュレータ。demo-afro-cms 固定）
// - test-rules.mjs と同じ: 必ず emulators:exec を通す（gcloud の既定は別のお客様の本番。テスト側も環境変数が無ければ throw する）
// - 引数でファイルを絞れる（例: node scripts/test-storage.mjs tests/storage/stg58-storage.test.mjs）
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMULATOR_PROJECT_ID } from './firebase-projects.mjs';
import { pathWithJavaHome } from './test-rules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  if (!EMULATOR_PROJECT_ID.startsWith('demo-')) throw new Error(`EMULATOR_PROJECT_ID=${EMULATOR_PROJECT_ID} は demo- ではありません`);
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('firebase-tools/package.json')), 'lib', 'bin', 'firebase.js');
  const { pathKey, value } = pathWithJavaHome();
  const env = { ...process.env, [pathKey]: value };
  delete env.GOOGLE_APPLICATION_CREDENTIALS;
  const files = process.argv.slice(2).filter((a) => /^tests\/storage\/[\w.-]+\.test\.mjs$/.test(a));
  const inner = `node --test --test-concurrency=1 --test-reporter=spec ${files.length ? files.join(' ') : 'tests/storage/*.test.mjs'}`;
  const args = [cli, 'emulators:exec', '--project', EMULATOR_PROJECT_ID, '--only', 'firestore,storage', inner];
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`test:storage を中止しました: ${e.message}`);
    process.exit(1);
  }
}
