// U-P: SitePublisher Port / DryRun / Aws（docs/design/LIVE_STAGES_5_8_DATA.md §6.2・§6.4・§6.6。ST-02/04/22/23/24）
// 実行: node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/stg58Publish*.test.mjs
// 契約（functions/src/cms/publish/index.ts が export する）:
//   buildAudience(pid) / buildKey(kind, slug, prefix) / assertKeyAllowed(key) / capInvalidation(paths, {all}) /
//   selectPublisher({target, env, deps}) / DryRunPublisher({pid, jobId, storage}) / AwsPublisher({pid, cfg, loadSdk, getIdToken})
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(root, 'functions/src/cms/publish');
const M = await import('../../functions/src/cms/publish/index.ts');

const cfg = { region: 'ap-northeast-1', bucket: 'cms-site-bucket', prefix: 'sites/a/', distributionId: 'E2ABCDEFGHIJKL', roleArn: 'arn:aws:iam::123456789012:role/cms' };

function mockSdk(o = {}) {
  const log = { sent: [], clientCfg: [], loads: 0 };
  const cmd = (name) => class { constructor(input) { this.name = name; this.input = input; } };
  const client = (kind) => class {
    constructor(c) { log.clientCfg.push({ kind, c }); }
    async send(c) {
      log.sent.push({ kind, name: c.name, input: c.input });
      if (c.name === 'AssumeRoleWithWebIdentityCommand') return { Credentials: { AccessKeyId: 'a', SecretAccessKey: 's', SessionToken: 't', Expiration: new Date() } };
      if (c.name === 'HeadObjectCommand') { if (o.head) return o.head(c.input); const e = new Error('nf'); e.name = 'NotFound'; e.$metadata = { httpStatusCode: 404 }; throw e; }
      if (c.name === 'PutObjectCommand' && o.put) return o.put(c.input);
      return {};
    }
  };
  const loadSdk = async () => {
    log.loads++;
    return {
      s3: { S3Client: client('s3'), PutObjectCommand: cmd('PutObjectCommand'), DeleteObjectCommand: cmd('DeleteObjectCommand'), HeadObjectCommand: cmd('HeadObjectCommand') },
      cloudfront: { CloudFrontClient: client('cf'), CreateInvalidationCommand: cmd('CreateInvalidationCommand') },
      sts: { STSClient: client('sts'), AssumeRoleWithWebIdentityCommand: cmd('AssumeRoleWithWebIdentityCommand') },
    };
  };
  return { log, loadSdk };
}
function mkAws(over = {}, sdkOpts = {}) {
  const s = mockSdk(sdkOpts);
  const tokens = [];
  const warns = [];
  const pub = new M.AwsPublisher({ pid: 'p1', cfg, loadSdk: s.loadSdk, getIdToken: async (aud) => { tokens.push(aud); return 'tok'; }, log: { warn: (m, f) => warns.push({ m, f }) }, ...over });
  return { pub, ...s, tokens, warns };
}

// ---- Port と選択（O17 adapter）
test('PUB-1: DryRun が既定。target 無し・env 無し・片方だけ aws のとき DryRunPublisher', () => {
  const deps = { storage: { save: async () => {} }, loadSdk: async () => ({}), getIdToken: async () => 't' };
  const sel = (target, env) => M.selectPublisher({ pid: 'p1', jobId: 'j1', target, env, deps });
  assert.ok(sel(undefined, {}) instanceof M.DryRunPublisher);
  assert.ok(sel({ mode: 'aws', aws: cfg }, {}) instanceof M.DryRunPublisher, 'env 無し');
  assert.ok(sel({ mode: 'aws', aws: cfg }, { CMS_PUBLISH_MODE: 'dryrun' }) instanceof M.DryRunPublisher);
  assert.ok(sel({ mode: 'dryrun' }, { CMS_PUBLISH_MODE: 'aws' }) instanceof M.DryRunPublisher, 'target dryrun');
  assert.ok(sel({ mode: 'verifying', aws: cfg }, { CMS_PUBLISH_MODE: 'aws' }) instanceof M.DryRunPublisher, 'verifying は aws ではない');
});
test('PUB-2: mode=aws かつ CMS_PUBLISH_MODE=aws のときだけ AwsPublisher', () => {
  const deps = { storage: { save: async () => {} }, loadSdk: async () => ({}), getIdToken: async () => 't' };
  const p = M.selectPublisher({ pid: 'p1', jobId: 'j1', target: { mode: 'aws', aws: cfg }, env: { CMS_PUBLISH_MODE: 'aws' }, deps });
  assert.ok(p instanceof M.AwsPublisher);
});
test('PUB-3: DryRun.put は key・sha256・バイト数を記録し、HTML は cms-dryrun/{pid}/{jobId}/{key} に text/plain で保存', async () => {
  const saved = [];
  const d = new M.DryRunPublisher({ pid: 'p1', jobId: 'j9', storage: { save: async (p, b, ct) => saved.push({ p, b, ct }) } });
  const bytes = Buffer.from('<p>hi</p>');
  await d.put('p/about/index.html', bytes, 'text/html; charset=utf-8', 'public, max-age=60', { publishSeq: 3 });
  assert.deepEqual(saved.map((s) => [s.p, s.ct]), [['cms-dryrun/p1/j9/p/about/index.html', 'text/plain']]);
  assert.equal(d.keys.length, 1);
  assert.deepEqual({ ...d.keys[0] }, { key: 'p/about/index.html', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
});
test('PUB-4: DryRun は remove / invalidate を記録だけ（storage に書かない）', async () => {
  const saved = [];
  const d = new M.DryRunPublisher({ pid: 'p1', jobId: 'j1', storage: { save: async (...a) => saved.push(a) } });
  await d.remove('news/x/index.html', { publishSeq: 1 });
  await d.invalidate(['/news/x/*'], 'j1');
  assert.equal(saved.length, 0);
});

// ---- ST-02 audience
test('ST-02: audience は pid から毎回サーバーが組み立てる（afro-cms-4a6ff/publish/{pid}）', () => {
  assert.equal(M.buildAudience('abc123'), 'afro-cms-4a6ff/publish/abc123');
});
test('ST-02: AwsPublisher は保存値の audience を無視し、組み立てた audience で ID トークンを取る', async () => {
  const { pub, tokens } = mkAws({ cfg: { ...cfg, audience: 'evil/other' } });
  await pub.put('news/a/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 1 });
  assert.deepEqual([...new Set(tokens)], ['afro-cms-4a6ff/publish/p1']);
});
test('ST-02: publishTargets の保存形に audience を持たない（validateAwsTarget は audience を拒否）', () => {
  assert.throws(() => M.validateAwsTarget({ ...cfg, audience: 'x' }), /audience/);
  assert.doesNotThrow(() => M.validateAwsTarget(cfg));
  assert.throws(() => M.validateAwsTarget({ ...cfg, prefix: '' }), /prefix/);
});

// ---- ST-24 STS
test('ST-24: AssumeRoleWithWebIdentity は DurationSeconds=900・RoleArn・ID トークン・短いセッション名', async () => {
  const { pub, log } = mkAws();
  await pub.put('news/a/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 1 });
  const a = log.sent.find((s) => s.name === 'AssumeRoleWithWebIdentityCommand');
  assert.ok(a, 'STS が呼ばれない');
  assert.equal(a.input.DurationSeconds, 900);
  assert.equal(a.input.RoleArn, cfg.roleArn);
  assert.equal(a.input.WebIdentityToken, 'tok');
  assert.match(a.input.RoleSessionName, /^[\w+=,.@-]{2,64}$/);
});

// ---- 遅延ロード
test('PUB-5: AWS SDK は構築時ではなく最初の操作で初めて読む（lazy）', async () => {
  const { pub, log } = mkAws();
  assert.equal(log.loads, 0);
  await pub.invalidate(['/news/a/*'], 'j1');
  assert.equal(log.loads >= 1, true);
});

// ---- ST-04 キー
test('ST-04: buildKey は news/ _cms/ p/ だけ。prefix を前置', () => {
  assert.equal(M.buildKey('page', 'about', 'sites/a/'), 'sites/a/p/about/index.html');
  assert.equal(M.buildKey('news', 'hello-1', 'sites/a/'), 'sites/a/news/hello-1/index.html');
  assert.equal(M.buildKey('newsIndex', '', 'sites/a/'), 'sites/a/news/index.json');
  assert.equal(M.buildKey('asset', 'abc123-640', 'sites/a/'), 'sites/a/_cms/assets/abc123-640.webp');
});
test('ST-04: 予約語・不正スラッグを拒否（index.html index _cms news assets .well-known robots.txt sitemap.xml / .. / %・大文字・非ASCII・先頭 /）', () => {
  assert.equal(M.buildKey('page', 'ok-1', 'sites/a/'), 'sites/a/p/ok-1/index.html', '正常スラッグは通る');
  for (const s of ['index.html', 'index', '_cms', 'news', 'assets', '.well-known', 'robots.txt', 'sitemap.xml', '..', 'a/../b', '/abs', 'a%2fb', 'About', '日本語', 'a b', '', 'a\\b', 'a//b'])
    assert.throws(() => M.buildKey('page', s, 'sites/a/'), undefined, `拒否されない: ${JSON.stringify(s)}`);
});
test('ST-04: 開発者登録の除外パス（excludedPaths）も拒否', () => {
  assert.throws(() => M.buildKey('page', 'contact', 'sites/a/', { excludedPaths: ['contact'] }));
  assert.doesNotThrow(() => M.buildKey('page', 'contact2', 'sites/a/', { excludedPaths: ['contact'] }));
});
test('ST-04: put / remove は CMS パス外のキーを拒否（空 prefix・index.html・.. ・先頭 /・%2e）', async () => {
  const { pub, log } = mkAws();
  for (const k of ['index.html', 'sites/a/index.html', 'sites/b/p/x/index.html', 'sites/a/p/../index.html', '/sites/a/p/x', 'sites/a/p/%2e%2e/x', 'sites/a//p/x/index.html', 'sites/a/other/x.html']) {
    await assert.rejects(pub.put(k, Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 1 }), undefined, `put 通過: ${k}`);
    await assert.rejects(pub.remove(k, { publishSeq: 1 }), undefined, `remove 通過: ${k}`);
  }
  assert.equal(log.sent.filter((s) => s.kind === 's3').length, 0);
});
test('ST-04: assertKeyAllowed は news/ _cms/ p/ の下だけ通す', () => {
  for (const k of ['news/a/index.html', '_cms/assets/x-1.webp', 'p/a/index.html']) assert.doesNotThrow(() => M.assertKeyAllowed(k), k);
  for (const k of ['index.html', 'robots.txt', 'assets/x.js', 'news', 'newsletter/x']) assert.throws(() => M.assertKeyAllowed(k), undefined, k);
});
test('ST-04: PutObjectAcl を使わない（ACL 引数も送らない）', async () => {
  const { pub, log } = mkAws();
  await pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 1 });
  await pub.remove('sites/a/p/x/index.html', { publishSeq: 1 });
  assert.equal(log.sent.some((s) => /Acl/i.test(s.name)), false);
  assert.equal(log.sent.some((s) => s.input && 'ACL' in s.input), false);
  for (const f of fs.readdirSync(P)) assert.doesNotMatch(fs.readFileSync(path.join(P, f), 'utf8'), /PutObjectAcl/);
});

// ---- ST-22 content-type
test('ST-22/11: S3 PutObject は ContentType と CacheControl を明示（html=text/html; charset=utf-8 / json=application/json）', async () => {
  const { pub, log } = mkAws();
  await pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'public, max-age=60', { publishSeq: 4 });
  await pub.put('sites/a/news/index.json', Buffer.from('[]'), 'application/json', 'public, max-age=60', { publishSeq: 4 });
  const puts = log.sent.filter((s) => s.name === 'PutObjectCommand');
  assert.equal(puts.length, 2);
  assert.equal(puts[0].input.ContentType, 'text/html; charset=utf-8');
  assert.equal(puts[1].input.ContentType, 'application/json');
  assert.equal(puts[0].input.CacheControl, 'public, max-age=60');
  assert.equal(puts[0].input.Bucket, 'cms-site-bucket');
  assert.equal(puts[0].input.Metadata['cms-publish-seq'], '4');
});
test('ST-22: 許可外の ContentType（text/plain・空・text/html 以外の変種）は put を拒否', async () => {
  const { pub } = mkAws();
  for (const ct of ['text/plain', '', undefined, 'application/octet-stream', 'image/svg+xml'])
    await assert.rejects(pub.put('sites/a/p/x/index.html', Buffer.from('x'), ct, 'c', { publishSeq: 1 }), undefined, String(ct));
});

// ---- ST-23 invalidation
test('ST-23: 無効化は ≦5 パス・/* を出さない（all=true のときだけ /* 1 本）', () => {
  assert.deepEqual(M.capInvalidation(['/a/*', '/b/*']), ['/a/*', '/b/*']);
  assert.throws(() => M.capInvalidation(['/1', '/2', '/3', '/4', '/5', '/6']));
  assert.throws(() => M.capInvalidation(['/*']), undefined, '/* は all のときだけ');
  assert.deepEqual(M.capInvalidation([], { all: true }), ['/*']);
  assert.throws(() => M.capInvalidation(['/a'], { all: true }));
});
test('ST-23: AwsPublisher.invalidate は CallerReference=jobId+Paths のハッシュ・Paths≦5・Distribution 指定', async () => {
  const { pub, log } = mkAws();
  await pub.invalidate(['/p/x/*', '/news/index.json'], 'job-77');
  const c = log.sent.find((s) => s.name === 'CreateInvalidationCommand');
  assert.equal(c.input.DistributionId, 'E2ABCDEFGHIJKL');
  const ref = c.input.InvalidationBatch.CallerReference;
  assert.match(ref, /^job-77-[0-9a-f]{16}$/);
  assert.equal(ref, M.invalidationCallerRef('job-77', ['/p/x/*', '/news/index.json']));
  assert.deepEqual(c.input.InvalidationBatch.Paths.Items, ['/p/x/*', '/news/index.json']);
  assert.equal(c.input.InvalidationBatch.Paths.Quantity, 2);
  await assert.rejects(pub.invalidate(['/1', '/2', '/3', '/4', '/5', '/6'], 'j'));
  await assert.rejects(pub.invalidate(['/*'], 'j'));
});

// ---- 古い内容で上書きしない
test('PUB-6: HeadObject の cms-publish-seq が新しい既存は上書きしない。403/404 は「無い」として書く', async () => {
  const s = mockSdk();
  const orig = s.loadSdk;
  const loadSdk = async () => { const m = await orig(); const C = m.s3.S3Client; m.s3.S3Client = class extends C { async send(c) { if (c.name === 'HeadObjectCommand') { s.log.sent.push({ kind: 's3', name: c.name, input: c.input }); return { Metadata: { 'cms-publish-seq': '9' } }; } return super.send(c); } }; return m; };
  const pub = new M.AwsPublisher({ pid: 'p1', cfg, loadSdk, getIdToken: async () => 't' });
  const r = await pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  assert.equal(s.log.sent.some((x) => x.name === 'PutObjectCommand'), false, '古い seq で上書きした');
  assert.equal(r && r.skipped, 'older');
  const t = mkAws();
  await t.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  assert.equal(t.log.sent.some((x) => x.name === 'PutObjectCommand'), true, '404 のとき書かない');
});

// ---- AWS SDK 依存・遅延 import
const FILE_RE = /\.(ts|tsx|mjs|js)$/;
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : FILE_RE.test(e.name) ? [path.join(d, e.name)] : [])); }
test('DEP-1: functions/package.json に @aws-sdk の 3 つだけを完全一致（^ ~ 無し）で固定', () => {
  const deps = JSON.parse(fs.readFileSync(path.join(root, 'functions/package.json'), 'utf8')).dependencies;
  const aws = Object.keys(deps).filter((k) => k.startsWith('@aws-sdk/')).sort();
  assert.deepEqual(aws, ['@aws-sdk/client-cloudfront', '@aws-sdk/client-s3', '@aws-sdk/client-sts']);
  for (const k of aws) assert.match(deps[k], /^\d+\.\d+\.\d+$/, `${k}=${deps[k]}`);
});
test('DEP-2: functions/package-lock.json に 3 つが入り、ルートの dependencies と一致', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'functions/package-lock.json'), 'utf8'));
  const deps = JSON.parse(fs.readFileSync(path.join(root, 'functions/package.json'), 'utf8')).dependencies;
  for (const k of ['@aws-sdk/client-cloudfront', '@aws-sdk/client-s3', '@aws-sdk/client-sts']) {
    assert.ok(deps[k], k + ' が package.json に無い');
    assert.equal(lock.packages?.['node_modules/' + k]?.version, deps[k], k);
    assert.equal(lock.packages?.['']?.dependencies?.[k], deps[k], k + ' (root)');
  }
});
test('DEP-3: @aws-sdk は aws.ts の中の await import() だけ。静的 import は functions/src のどこにも無い', () => {
  const aws = path.join(P, 'aws.ts');
  assert.ok(fs.existsSync(aws), 'functions/src/cms/publish/aws.ts が無い');
  const src = fs.readFileSync(aws, 'utf8');
  for (const m of ['client-s3', 'client-cloudfront', 'client-sts']) assert.match(src, new RegExp(`await\\s+import\\(\\s*['"]@aws-sdk/${m}['"]\\s*\\)`), m);
  for (const f of walk(path.join(root, 'functions/src'))) {
    const t = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(t, /^\s*import\s[^;\n]*['"]@aws-sdk\//m, `静的 import: ${f}`);
    assert.doesNotMatch(t, /^\s*import\s+['"]@aws-sdk\//m, `静的 import: ${f}`);
    assert.doesNotMatch(t, /\brequire\(\s*['"]@aws-sdk\//, `require: ${f}`);
  }
});
test('DEP-4: functions/src/index.ts から静的 import で辿れるファイルに @aws-sdk の記述が無い（AwsPublisher は動的 import のみ）', () => {
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f) || !fs.existsSync(f)) return;
    seen.add(f);
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/^\s*(?:import|export)\s[^;\n]*?from\s+['"](\.[^'"]+)['"]/gm)) {
      const base = path.resolve(path.dirname(f), m[1]);
      const c = [base, base + '.ts', path.join(base, 'index.ts')].find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
      if (c) visit(c);
    }
  };
  assert.ok(fs.existsSync(path.join(P, 'aws.ts')), 'aws.ts が無い（実体が無いまま緑にしない）');
  visit(path.join(root, 'functions/src/index.ts'));
  assert.ok(seen.size > 1);
  for (const f of seen) {
    const t = fs.readFileSync(f, 'utf8');
    if (path.basename(f) === 'aws.ts') continue;
    assert.doesNotMatch(t, /@aws-sdk\//, `${f}`);
  }
  const awsReach = [...seen].some((f) => path.basename(f) === 'aws.ts');
  assert.equal(awsReach && /^\s*import\s[^;\n]*@aws-sdk/m.test(fs.readFileSync(path.join(P, 'aws.ts'), 'utf8')), false);
});
test('DEP-5: ADR と DEPENDENCY_REVIEW の記録が docs/apps/afro-cms/ にある（3 パッケージ名を含む）', () => {
  const d = path.join(root, 'docs/apps/afro-cms');
  assert.ok(fs.existsSync(d), 'docs/apps/afro-cms/ が無い');
  const files = fs.readdirSync(d).filter((f) => f.endsWith('.md'));
  for (const re of [/ADR/i, /DEPENDENCY_REVIEW/i]) {
    const f = files.find((x) => re.test(x));
    assert.ok(f, `${re} のファイルが無い`);
    const t = fs.readFileSync(path.join(d, f), 'utf8');
    for (const m of ['client-s3', 'client-cloudfront', 'client-sts']) assert.ok(t.includes(m), `${f} に ${m} が無い`);
  }
});

// ---- レビュー指摘（F3/F11, F4/F8, F5, F6, F9, F10, F12）
test('F3/F11: 同じ job で別パスの invalidate は別の CallerReference・同じパスの再送は同じ参照', async () => {
  const { pub, log } = mkAws();
  await pub.invalidate(['/p/a/*'], 'job-1');
  await pub.invalidate(['/p/b/*'], 'job-1');
  await pub.invalidate(['/p/a/*'], 'job-1');
  const refs = log.sent.filter((s) => s.name === 'CreateInvalidationCommand').map((s) => s.input.InvalidationBatch.CallerReference);
  assert.equal(refs.length, 3);
  assert.notEqual(refs[0], refs[1]);
  assert.equal(refs[0], refs[2]);
  for (const r of refs) assert.ok(r.startsWith('job-1-'));
});
test('F5: skip-older のとき WARN cms.deliver.skip-older（キー・pid はハッシュだけ）', async () => {
  const t = mkAws({}, { head: () => ({ Metadata: { 'cms-publish-seq': '9' }, ETag: '"e1"' }) });
  const r = await t.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  assert.equal(r.skipped, 'older');
  const w = t.warns.find((x) => x.m === 'cms.deliver.skip-older');
  assert.ok(w, 'skip-older の WARN が無い');
  assert.equal(JSON.stringify(w).includes('sites/a/p/x'), false, 'キーそのものをログに出した');
  assert.equal(JSON.stringify(w).includes('"p1"'), false, 'pid そのものをログに出した');
});
test('F4/F8/F12: HEAD 403 は WARN head-forbidden を出し、IfNoneMatch * で書く（既存があれば 412 で止まり黙って上書きしない）', async () => {
  const forbidden = () => { const e = new Error('f'); e.name = 'Forbidden'; e.$metadata = { httpStatusCode: 403 }; throw e; };
  const ok = mkAws({}, { head: forbidden });
  await ok.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  assert.ok(ok.warns.some((x) => x.m === 'cms.deliver.head-forbidden'));
  const put = ok.log.sent.find((s) => s.name === 'PutObjectCommand');
  assert.equal(put.input.IfNoneMatch, '*');
  const pre = () => { const e = new Error('pf'); e.name = 'PreconditionFailed'; e.$metadata = { httpStatusCode: 412 }; throw e; };
  const ng = mkAws({}, { head: forbidden, put: pre });
  await assert.rejects(ng.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 }), /put-conflict/);
  assert.equal(ng.log.sent.filter((s) => s.name === 'PutObjectCommand').length, 2, '412 は 1 回だけ HEAD からやり直す');
});
test('F12: 既存ありは IfMatch=ETag・無い(404)は IfNoneMatch * の条件付き PutObject', async () => {
  const a = mkAws({}, { head: () => ({ Metadata: { 'cms-publish-seq': '3' }, ETag: '"etag-1"' }) });
  await a.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  const pa = a.log.sent.find((s) => s.name === 'PutObjectCommand');
  assert.equal(pa.input.IfMatch, '"etag-1"');
  assert.equal('IfNoneMatch' in pa.input, false);
  const b = mkAws();
  await b.pub.put('sites/a/p/x/index.html', Buffer.from('x'), 'text/html; charset=utf-8', 'c', { publishSeq: 5 });
  assert.equal(b.log.sent.find((s) => s.name === 'PutObjectCommand').input.IfNoneMatch, '*');
});
test('F9: 古い remove（publishSeq が既存より小さい）は新しい公開を消さない。同じか新しい seq なら消す', async () => {
  const t = mkAws({}, { head: () => ({ Metadata: { 'cms-publish-seq': '6' }, ETag: '"e"' }) });
  const r = await t.pub.remove('sites/a/p/x/index.html', { publishSeq: 5 });
  assert.equal(r.skipped, 'older');
  assert.equal(t.log.sent.some((s) => s.name === 'DeleteObjectCommand'), false, '古い remove が新しい公開を消した');
  assert.ok(t.warns.some((x) => x.m === 'cms.deliver.skip-older'));
  await t.pub.remove('sites/a/p/x/index.html', { publishSeq: 6 });
  assert.equal(t.log.sent.filter((s) => s.name === 'DeleteObjectCommand').length, 1);
  await assert.rejects(t.pub.remove('sites/a/p/x/index.html'), /publishSeq/);
});
test('F6: 許可ルートと同じ名前で始まる prefix（p/ news/ _cms/）は拒否', () => {
  for (const prefix of ['p/', 'news/', '_cms/', 'p/x/', 'news/a/']) {
    assert.throws(() => M.validateAwsTarget({ ...cfg, prefix }), /prefix/, prefix);
    assert.throws(() => new M.AwsPublisher({ pid: 'p1', cfg: { ...cfg, prefix }, getIdToken: async () => 't' }), /prefix/, prefix);
  }
  assert.doesNotThrow(() => M.validateAwsTarget({ ...cfg, prefix: 'pages/' }));
});
test('F10: region・bucket・distributionId は許可リストで検査', () => {
  for (const [k, v] of [['region', 'evil.example.com'], ['region', 'ap-northeast'], ['region', 'AP-NORTHEAST-1'], ['bucket', 'b'], ['bucket', 'a..b'], ['bucket', 'Upper'], ['bucket', 'x/y'], ['distributionId', 'D1'], ['distributionId', 'e2abcdefghijkl'], ['distributionId', 'E2ABC/DEFGHIJ']])
    assert.throws(() => M.validateAwsTarget({ ...cfg, [k]: v }), new RegExp(k), `${k}=${v}`);
  assert.doesNotThrow(() => M.validateAwsTarget({ ...cfg, region: 'us-gov-west-1' }));
});
