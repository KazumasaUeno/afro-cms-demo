// 段階 5〜8 の段 0（U-0R）: Rules・storage.rules・firebase.json・Index の静的な不変条件
// 出典: docs/reviews/2026-12-09-stages58-plan-review.md（U-0R・§4 G-1〜G-3）、docs/design/LIVE_STAGES_5_8_DATA.md §3.2・§3.3・§10、
//   脅威モデル docs/reviews/2026-12-09-stages58-threat-model.md（ST-01・ST-07）
// ここは文字列の静的検査だけ（エミュレータは起動しない）。挙動の検証は tests/rules/stg58-stage0.test.mjs と tests/storage/stg58-storage.test.mjs（INT で実行）
// G-1〜G-3 の計測は上記エミュレータの suite が持つ。ここではその suite が存在し、ゲートを検査していることを固定する
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
const has = (p) => existsSync(join(root, p));
const stripComments = (s) => s.replace(/\/\/[^\n]*/g, '');

const RULES = stripComments(read('firestore.rules'));

/** `match <header> {` から対応する閉じ括弧までの本文（見つからなければ null）。from 以降で最初の 1 件 */
function block(src, header, from = 0) {
  const i = src.indexOf(`match ${header}`, from);
  if (i < 0) return null;
  const open = src.indexOf('{', i + header.length + 6);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(open + 1, j);
  }
  return null;
}
/** 本文の直下の allow 文（ネストした match の中は除く）を { ops, cond } にする */
function allows(body) {
  let flat = '', depth = 0;
  for (const ch of body) {
    if (ch === '{') depth++;
    if (depth === 0) flat += ch;
    if (ch === '}') depth--;
  }
  return [...flat.matchAll(/allow\s+([a-z,\s]+?)\s*:\s*if\s+([^;]+);/g)].map((m) => ({ ops: m[1].split(',').map((s) => s.trim()), cond: m[2].trim() }));
}
const writeAllows = (body) => allows(body).filter((a) => a.ops.some((o) => ['create', 'update', 'delete', 'write'].includes(o)));
const FIRESTORE_WRITES = ['create', 'update', 'delete'];

/** コレクションの Rules 本文（projects の直下 or トップレベル） */
const PROJ = block(RULES, '/projects/{pid}');

describe('Q01・Q06・Q07・Q08・Q11・Q16・O03・X03: 新しいコレクションはクライアントの書き込みが全拒否（DATA §3.2・F-1）', () => {
  const SUBS = ['quality/{sid}', 'cmsPages/{pageId}', 'cmsAssets/{assetId}', 'cmsEvents/{eventId}', 'cmsSlugs/{slugKey}', 'publishJobs/{jobId}', 'diagnoses/{did}', 'reports/{rid}'];
  const NAMES = (s) => s.split('/')[0];
  for (const sub of SUBS) {
    test(`projects/{pid}/${NAMES(sub)}: match が存在し、書き込み系の allow はすべて if false`, () => {
      const m = PROJ && new RegExp(`match\\s+/${NAMES(sub)}/\\{[A-Za-z]+\\}\\s*\\{`).exec(PROJ);
      assert.ok(m, `projects の中に match /${NAMES(sub)}/{…} が無い（未実装）`);
      const body = block(PROJ, m[0].replace(/^match\s+/, '').replace(/\s*\{$/, ''));
      assert.ok(body !== null, `${NAMES(sub)} の本文を取り出せない`);
      const w = writeAllows(body);
      for (const a of w) assert.equal(a.cond, 'false', `${NAMES(sub)}: allow ${a.ops.join(',')} が if ${a.cond}（false でなければならない）`);
      assert.ok(!/allow\s+write\s*:\s*if\s+(?!false\b)/.test(body), `${NAMES(sub)}: allow write が false 以外`);
      const covered = new Set(w.filter((a) => a.cond === 'false').flatMap((a) => (a.ops.includes('write') ? FIRESTORE_WRITES : a.ops)));
      for (const op of FIRESTORE_WRITES) {
        const open = allows(body).some((a) => a.cond !== 'false' && (a.ops.includes(op) || a.ops.includes('write')));
        assert.ok(!open, `${NAMES(sub)}: ${op} が開いている`);
      }
      assert.ok(covered.size === 3 || writeAllows(body).length === 0, `${NAMES(sub)}: 書き込みの allow は無しか、3 操作すべてを if false で明示`);
    });
  }
  test('cmsPages の下の body・versions も書き込み全拒否で、canRead(pid) で読める（DATA §3.2）', () => {
    const pages = block(PROJ ?? '', '/cmsPages/{pageId}');
    assert.ok(pages, 'cmsPages の match が無い');
    for (const sub of ['body', 'versions']) {
      const m = new RegExp(`match\\s+/${sub}/\\{[A-Za-z]+\\}\\s*\\{`).exec(pages);
      assert.ok(m, `cmsPages の下に match /${sub}/{…} が無い`);
      const body = block(pages, m[0].replace(/^match\s+/, '').replace(/\s*\{$/, ''));
      assert.ok(writeAllows(body).every((a) => a.cond === 'false'), `${sub}: 書き込みが false 以外`);
      assert.ok(allows(body).some((a) => a.ops.includes('get') && /canRead\(pid\)/.test(a.cond)), `${sub}: get が canRead(pid) でない`);
    }
  });
  test('トップレベル publishTargets・aiDiagnosisUsage も書き込み全拒否', () => {
    for (const name of ['publishTargets/{pid}', 'aiDiagnosisUsage/{ym}']) {
      const re = new RegExp(`match\\s+/${name.split('/')[0]}/\\{[A-Za-z]+\\}\\s*\\{`).exec(RULES);
      assert.ok(re, `match /${name.split('/')[0]}/{…} が無い`);
      const body = block(RULES, re[0].replace(/^match\s+/, '').replace(/\s*\{$/, ''));
      assert.ok(writeAllows(body).every((a) => a.cond === 'false'), `${name}: 書き込みが false 以外`);
    }
  });
  test('approvals: build・quality の記録 kind はクライアントから作れない（apprCreateOk の kind の分岐に build/quality/cms を許す式が無い）', () => {
    const fn = /function apprCreateOk[\s\S]*?\n    }/.exec(RULES)?.[0] ?? '';
    for (const kind of ['build', 'quality', 'cms', 'operation']) {
      const m = new RegExp(`k == '${kind}'\\s*\\?\\s*([^\\n:]+)`).exec(fn);
      assert.ok(!m || m[1].trim().startsWith('false'), `kind ${kind} がクライアントから作れる分岐（${m?.[1].trim()}）`);
    }
  });
});

describe('Q16・Q11・Q01: projects の要約 3 キー（build・quality・operation）の hasOnly と作成時の禁止（DATA §2.1〜2.3・G-1）', () => {
  const vp = /function validProject\(d\) \{[\s\S]*?\n    }/.exec(RULES)?.[0] ?? '';
  const pc = /function projCreateOk\(pid, r\) \{[\s\S]*?\n    }/.exec(RULES)?.[0] ?? '';
  const only = /d\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/.exec(vp)?.[1] ?? '';
  for (const k of ['build', 'quality', 'operation']) {
    test(`validProject の hasOnly に '${k}'、(!has || is map) の型検査がある`, () => {
      assert.ok(new RegExp(`'${k}'`).test(only), `validProject の hasOnly に '${k}' が無い`);
      assert.ok(new RegExp(`!d\\.keys\\(\\)\\.hasAny\\(\\['${k}'\\]\\)\\s*\\|\\|\\s*d\\.${k} is map`).test(vp), `d.${k} is map の検査が無い`);
    });
    test(`projCreateOk は作成時に '${k}' を持たせない`, () => {
      const forbid = /!d\.keys\(\)\.hasAny\(\[([^\]]*)\]\)/.exec(pc)?.[1] ?? '';
      assert.ok(new RegExp(`'${k}'`).test(forbid), `projCreateOk の禁止リストに '${k}' が無い`);
    });
  }
  test('どの update 分岐の changed().hasOnly / ch.hasOnly にも 3 キーが入っていない（クライアントは変えられない）', () => {
    const lists = [...RULES.matchAll(/(?:ch|changed\(\))\.hasOnly\(\[([^\]]*)\]\)/g)].map((m) => m[1]);
    assert.ok(lists.length > 0, 'ch.hasOnly の分岐が 1 件も見つからない（パターンの前提が崩れた）');
    for (const l of lists) for (const k of ['build', 'quality', 'operation']) assert.ok(!new RegExp(`'${k}'`).test(l), `ch.hasOnly([${l}]) に '${k}'`);
  });
});

describe('ST-01: cmsEvents は追記のみ（クライアントの create・update・delete は全員 false。管理者を含む）', () => {
  test('cmsEvents の match は get・list が canRead(pid)、書き込みは false の明示', () => {
    const body = block(PROJ ?? '', '/cmsEvents/{eventId}');
    assert.ok(body, 'cmsEvents の match が無い');
    assert.ok(allows(body).some((a) => a.ops.includes('get') && a.cond === 'canRead(pid)'), 'get が canRead(pid) でない');
    assert.ok(allows(body).some((a) => a.ops.includes('list') && a.cond === 'canRead(pid)'), 'list が canRead(pid) でない');
    const w = writeAllows(body);
    assert.ok(w.length >= 1, '書き込み系の allow が無い（暗黙の拒否に頼らず false を明示する）');
    assert.ok(w.every((a) => a.cond === 'false'), 'cmsEvents の書き込みが false 以外');
    const ops = new Set(w.flatMap((a) => (a.ops.includes('write') ? FIRESTORE_WRITES : a.ops)));
    for (const op of FIRESTORE_WRITES) assert.ok(ops.has(op), `cmsEvents: ${op} を false と明示していない`);
  });
});

describe('O01: 新しい読み取りの条件（DATA §3.2）', () => {
  test('quality/current の get は proj(pid).quality.status が requested か completed のときだけお客様に開く', () => {
    const body = block(PROJ ?? '', '/quality/{sid}');
    assert.ok(body, 'quality の match が無い');
    const get = allows(body).find((a) => a.ops.includes('get'));
    assert.ok(get, 'get の allow が無い');
    assert.match(get.cond, /quality\.status\s+in\s+\[\s*'requested'\s*,\s*'completed'\s*\]/, 'お客様の get が quality.status in [requested, completed] で絞られていない');
    assert.match(get.cond, /isAdmin\(\)/);
    assert.match(get.cond, /assigned\(pid\)/);
    const list = allows(body).find((a) => a.ops.includes('list'));
    assert.ok(list && !/clientOf/.test(list.cond), 'quality の list はお客様に開けない（admin・担当のみ）');
  });
  test('cmsSlugs は get・list とも false、publishJobs・diagnoses は admin・担当のみ（お客様の clientOf を含まない）', () => {
    const slugs = block(PROJ ?? '', '/cmsSlugs/{slugKey}');
    assert.ok(slugs, 'cmsSlugs の match が無い');
    assert.ok(allows(slugs).every((a) => a.cond === 'false'), 'cmsSlugs が false 以外');
    for (const n of ['publishJobs/{jobId}', 'diagnoses/{did}']) {
      const b = block(PROJ ?? '', `/${n}`);
      assert.ok(b, `${n} の match が無い`);
      const reads = allows(b).filter((a) => a.ops.some((o) => ['get', 'list', 'read'].includes(o)));
      assert.ok(reads.length > 0 && reads.every((a) => !/clientOf|canRead/.test(a.cond) && /isAdmin\(\)/.test(a.cond) && /assigned/.test(a.cond)), `${n}: 読み取りが admin・担当だけになっていない`);
    }
  });
});

describe('ST-07・R-5・G-3: storage.rules', () => {
  const has_ = has('storage.rules');
  const SR = has_ ? read('storage.rules') : '';
  const SRC = stripComments(SR);
  test('storage.rules が存在し、firebase.json の storage 節から参照され、エミュレータ 9199 が設定されている', () => {
    assert.ok(has_, 'storage.rules が無い');
    const fb = JSON.parse(read('firebase.json'));
    assert.equal(fb.storage?.rules, 'storage.rules', 'firebase.json に storage.rules の参照が無い');
    assert.equal(fb.emulators?.storage?.port, 9199, 'storage エミュレータが 9199 でない');
  });
  test('G-3: Firestore への参照（firestore.get / exists / getAfter の文書）が distinct 2 ちょうど = accounts と projects。3 つ目なし', () => {
    const refs = new Set([...SRC.matchAll(/firestore\.(?:get|exists|getAfter)\(\s*([^)]*\))\s*\)?/g)].map((m) => m[1].replace(/\s+/g, '')));
    assert.ok(SRC.includes('firestore.'), 'Firestore を参照していない（役割の判定が無い）');
    const paths = [...SRC.matchAll(/\/databases\/\([^)]*\)\/documents\/(\w+)\//g)].map((m) => m[1]);
    assert.deepEqual([...new Set(paths)].sort(), ['accounts', 'projects'], `参照する文書の種類が accounts と projects の 2 つでない: ${[...new Set(paths)]}`);
    assert.ok(refs.size <= 4, '参照の呼び出しの書き方が多すぎる（関数に集約する）');
  });
  test('ST-07: 役割の判定に status == active・email 一致・email_verified == true を使う', () => {
    assert.match(SRC, /status\s*==\s*'active'/, 'status == active が無い');
    assert.match(SRC, /\.email\s*==\s*request\.auth\.token\.email/, 'accounts.email と token.email の一致が無い');
    assert.match(SRC, /email_verified\s*==\s*true/, 'email_verified == true が無い');
  });
  test('R-5: ルールにもクライアント（src/）にも getDownloadURL の依存が無い', () => {
    assert.ok(has_, 'storage.rules が無い');
    assert.ok(!/getDownloadURL/.test(SR.replace(/\/\/[^\n]*getDownloadURL[^\n]*/g, '')), 'storage.rules が getDownloadURL に依存');
    const hits = [];
    const walk = (d) => { for (const e of require_fs().readdirSync(join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name) && /getDownloadURL/.test(read(p))) hits.push(p); } };
    walk('src');
    assert.deepEqual(hits, [], `getDownloadURL の使用: ${hits}`);
  });
  test('アップロードの条件: cms-uploads/{pid}/{uid}/{uploadId} は本人・20MB 以下・image/(jpeg|png|webp)・作成のみ（上書き・削除不可）', () => {
    assert.ok(has_, 'storage.rules が無い');
    const m = /match\s+\/cms-uploads\/\{pid\}\/\{uid\}\/\{uploadId\}\s*\{/.exec(SRC);
    assert.ok(m, 'cms-uploads/{pid}/{uid}/{uploadId} の match が無い');
    const body = block(SRC, '/cms-uploads/{pid}/{uid}/{uploadId}');
    assert.match(body, /request\.auth\.uid\s*==\s*uid/);
    assert.match(body, /request\.resource\.size\s*<=\s*20\s*\*\s*1024\s*\*\s*1024/);
    assert.match(body, /image\/\(jpeg\|png\|webp\)/);
    assert.ok(/allow\s+create\s*:/.test(body), 'create の allow が無い');
    assert.ok(!/allow\s+(?:[a-z,\s]*\b)?(?:write|update|delete)\b[^:]*:\s*if\s+(?!false\b)/.test(body), '上書き・削除が許されている');
    assert.ok(!/allow\s+read[^:]*:\s*if\s+(?!false\b)/.test(body), 'アップロード先の read は false');
  });
  test('cms/{pid}/assets・cms-dryrun・cms/{pid}/layout はクライアント書き込み false、catch-all は read・write とも false', () => {
    assert.ok(has_, 'storage.rules が無い');
    for (const p of ['/cms/{pid}/assets/{assetId}/{file}', '/cms-dryrun/{pid}/{path=**}', '/cms/{pid}/layout/{path=**}']) {
      const b = block(SRC, p);
      assert.ok(b, `${p} の match が無い`);
      assert.ok(writeAllows(b).every((a) => a.cond === 'false'), `${p}: 書き込みが false 以外`);
    }
    const c = block(SRC, '/{allPaths=**}');
    assert.ok(c && allows(c).every((a) => a.cond === 'false'), 'catch-all が false でない');
  });
});

describe('Index: DATA §10 と cmsEvents（C-6）', () => {
  const idx = JSON.parse(read('firestore.indexes.json')).indexes;
  const sig = (i) => `${i.collectionGroup}|${i.queryScope}|${i.fields.map((f) => `${f.fieldPath} ${f.order ?? f.arrayConfig}`).join(',')}`;
  const all = new Set(idx.map(sig));
  const REQUIRED = [
    'cmsPages|COLLECTION_GROUP|status ASCENDING,scheduledAt ASCENDING',
    'cmsPages|COLLECTION|status ASCENDING,scheduledAt ASCENDING',
    'publishJobs|COLLECTION_GROUP|state ASCENDING,nextAttemptAt ASCENDING',
    'publishJobs|COLLECTION_GROUP|state ASCENDING,leaseUntil ASCENDING',
    'cmsPages|COLLECTION|type ASCENDING,status ASCENDING',
    'cmsEvents|COLLECTION|pageId ASCENDING,at DESCENDING',
  ];
  for (const r of REQUIRED) test(`複合 Index: ${r}`, () => assert.ok(all.has(r), `${r} が firestore.indexes.json に無い`));
});

describe('U-0R の成果物とゲート G-1〜G-3 の suite が存在し、ゲートを検査している', () => {
  test('エミュレータの suite と実行スクリプトが存在する', () => {
    for (const f of ['tests/rules/stg58-stage0.test.mjs', 'tests/storage/stg58-storage.test.mjs', 'scripts/test-storage.mjs']) assert.ok(has(f), `${f} が無い`);
  });
  test('stg58-stage0 が G-1（TEST-09 の k が減らない）・G-2（代理承認の参照の余り ≧ 4）を検査している', () => {
    const s = has('tests/rules/stg58-stage0.test.mjs') ? read('tests/rules/stg58-stage0.test.mjs') : '';
    assert.match(s, /G-1/); assert.match(s, /G-2/); assert.match(s, /BASELINE/);
  });
  test('stg58-storage が G-3（Firestore 参照 2）と ST-07 の役割 × 文書ありなしの表を検査している', () => {
    const s = has('tests/storage/stg58-storage.test.mjs') ? read('tests/storage/stg58-storage.test.mjs') : '';
    assert.match(s, /G-3/); assert.match(s, /email_verified/); assert.match(s, /disabled/);
  });
});

import { readdirSync } from 'node:fs';
function require_fs() { return { readdirSync }; }
