// S13 / 試作 S3: AppSync Events の購読の認可と取り消し — PERM-04・AC-COM-10・PERM-05/06/07。計画 PLAN_U1 §8。合成データのみ。
// 前提: `cdk deploy afrocms-stg-spk3-events -c env=stg -c spike=spk3 --profile afro-cms-stg`。測定後に destroy。
// 使い方: node scripts/spike-s3.mjs [--quick]   （--quick は取り消し測定の待ちを TTL 0/60 のみ・短縮）
import { ADMIN, aws, ok, jfile, mustBeStg, stackOutputs, rec, summary, S, sleep, sigv4Headers, exportAdminCred, REGION } from './_spike-lib.mjs';

mustBeStg();
const QUICK = process.argv.includes('--quick');
const out = stackOutputs('afrocms-stg-spk3-events');
const HTTP = out.DnsHttp, RT = out.DnsRealtime, PERM = out.PermTable;
const cred = exportAdminCred();
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const put = (pk, attrs) => { const r = aws(ADMIN, ['dynamodb', 'put-item', '--table-name', PERM, '--item', jfile({ PK: S(pk), ...attrs })]); if (!ok(r)) throw new Error('seed: ' + r.out.slice(0, 100)); };
const user = (id, org, role, canView, ttl) => put(`USER#${id}`, { org: S(org), role: S(role), can_view: { BOOL: canView }, ...(ttl !== undefined ? { ttl: { N: String(ttl) } } : {}) });
const setCanView = (id, v) => aws(ADMIN, ['dynamodb', 'update-item', '--table-name', PERM, '--key', jfile({ PK: S(`USER#${id}`) }), '--update-expression', 'SET can_view = :v', '--expression-attribute-values', jfile({ ':v': { BOOL: v } })]);

put('PROJECT#p1', { org: S('org-a') });
put('PROJECT#p2', { org: S('org-b') });
put('CFG#ttl', { ttl: { N: '300' } });
user('staffa', 'org-a', 'staff', true, 300);
user('clienta', 'org-a', 'client', true, 300);
user('viewoff', 'org-a', 'staff', false, 300);
user('staffb', 'org-b', 'staff', true, 300);

// ---- WebSocket ヘルパー
function connect(token, { onMsg } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const ws = new WebSocket(`wss://${RT}/event/realtime`, ['aws-appsync-event-ws', `header-${b64u({ Authorization: token, host: HTTP })}`]);
    const st = { ws, events: [], closed: false, closeCode: null, ack: false, msgs: [], send: (o) => ws.send(JSON.stringify(o)) };
    ws.onopen = () => st.send({ type: 'connection_init' });
    ws.onmessage = (m) => {
      const j = JSON.parse(m.data);
      if (j.type === 'connection_ack') { st.ack = true; resolve(st); }
      else if (j.type === 'data') { st.events.push({ t: Date.now(), id: j.id, event: j.event }); }
      else if (j.type !== 'ka') st.msgs.push(j);
      onMsg?.(j, st);
    };
    ws.onclose = (e) => { st.closed = true; st.closeCode = e.code; st.closedAt = Date.now(); if (!st.ack) resolve({ ...st, failed: true, ms: Date.now() - t0 }); };
    ws.onerror = () => {};
    setTimeout(() => { if (!st.ack) resolve({ ...st, failed: true }); }, 10000);
  });
}
let sid = 0;
function subscribe(st, token, channel) {
  return new Promise((resolve) => {
    const id = `s${++sid}`;
    const h = (e) => { const j = JSON.parse(e.data); if (j.id === id && (j.type === 'subscribe_success' || j.type === 'subscribe_error')) { st.ws.removeEventListener('message', h); resolve({ ok: j.type === 'subscribe_success', id, err: j.errors?.[0]?.errorType ?? j.errors?.[0]?.message ?? '' }); } };
    st.ws.addEventListener('message', h);
    st.send({ type: 'subscribe', id, channel, authorization: { Authorization: token, host: HTTP } });
    setTimeout(() => resolve({ ok: false, id, err: 'timeout' }), 10000);
  });
}
/** 接続→購読。どこで拒否されたかを返す。 */
async function trySub(token, channel) {
  const st = await connect(token);
  if (st.failed) return { ok: false, where: 'connect', st };
  const r = await subscribe(st, token, channel);
  return { ok: r.ok, where: r.ok ? '-' : 'subscribe:' + r.err, st };
}
// ---- 発行（IAM 署名）
async function publish(channel, payload = { changed: true }) {
  const body = JSON.stringify({ channel, events: [JSON.stringify(payload)] });
  const res = await fetch(`https://${HTTP}/event`, { method: 'POST', headers: sigv4Headers({ cred, host: HTTP, path: '/event', body, service: 'appsync', region: REGION }), body });
  return { status: res.status, body: (await res.text()).slice(0, 200) };
}

// ===== ① 許可された人の購読・受信・遅延
const a = await trySub('tok-staffa', '/internal/p1');
rec('S3-1a', '許可された人(staff・同社)が /internal/p1 を購読', 'subscribe_success', a.ok ? 'success' : a.where, a.ok);
const lat = [];
if (a.ok) {
  for (let i = 0; i < 30; i++) {
    const before = a.st.events.length;
    const t = Date.now();
    await publish('/internal/p1', { changed: true, i });
    for (let w = 0; w < 100 && a.st.events.length === before; w++) await sleep(50);
    if (a.st.events.length > before) lat.push(a.st.events[before].t - t);
    await sleep(200);
  }
  lat.sort((x, y) => x - y);
  const p = (q) => lat[Math.min(lat.length - 1, Math.ceil(q * lat.length) - 1)];
  rec('S3-1b', '発行→受信の遅延 30 回 [TARGET p95 < 3000ms]', '受信 30/30・p95 < 3000ms', `n=${lat.length}; p50=${p(0.5)}ms p95=${p(0.95)}ms max=${lat[lat.length - 1]}ms (発行 HTTPS 往復を含む)`, lat.length === 30 && p(0.95) < 3000);
  const payloads = a.st.events.map((e) => Object.keys(JSON.parse(e.event)).sort().join(','));
  rec('S3-5', '合図の中身（送った項目だけが届く＝サーバーが入れた以外の情報は無い）', '受信は {changed,i} のみ', `keys=${[...new Set(payloads)].join('|')}`, null, '設計: 合図に業務データを入れない（「変わった」だけ）。受信側で必ず読み直す');
}
a.st?.ws?.close();

// ===== ② 拒否
const cases = [
  ['存在しないユーザーの token', 'tok-nouser', '/internal/p1'],
  ['can_view=false（PERM-06）', 'tok-viewoff', '/internal/p1'],
  ['他社(staffb)が自社外の案件 p1（PERM-05）', 'tok-staffb', '/internal/p1'],
  ['自社(staffa)が他社案件 p2', 'tok-staffa', '/internal/p2'],
  ['client が /internal（PERM-07）', 'tok-clienta', '/internal/p1'],
  ['存在しない案件', 'tok-staffa', '/internal/p9'],
  ['不正な形式の token（検証式で拒否）', 'bad token!', '/internal/p1'],
];
for (const [name, tok, ch] of cases) {
  const r = await trySub(tok, ch);
  rec('S3-2:' + name, name, '拒否', r.ok ? '許可された' : r.where, !r.ok);
  r.st?.ws?.close();
}
const ctl = await trySub('tok-clienta', '/client/p1');
rec('S3-2c', '対照: client が /client/p1 は許可', '許可', ctl.ok ? '許可' : ctl.where, ctl.ok);
ctl.st?.ws?.close();

// ===== ④ クライアントからの発行
{
  const body = JSON.stringify({ channel: '/internal/p1', events: [JSON.stringify({ x: 1 })] });
  const res = await fetch(`https://${HTTP}/event`, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'tok-staffa' }, body });
  rec('S3-4a', 'クライアント(Lambda 認可 token)の HTTP 発行', '拒否(401/403)', `status=${res.status}`, res.status === 401 || res.status === 403);
  const r4 = await trySub('tok-staffa', '/internal/p1');
  let pubErr = 'none';
  if (r4.ok) {
    r4.st.ws.addEventListener('message', (e) => { const j = JSON.parse(e.data); if (j.type === 'publish_error' || j.type === 'publish_success') pubErr = j.type + ':' + (j.errors?.[0]?.errorType ?? ''); });
    r4.st.send({ type: 'publish', id: 'p1', channel: '/internal/p1', events: [JSON.stringify({ x: 2 })], authorization: { Authorization: 'tok-staffa', host: HTTP } });
    await sleep(3000);
  }
  rec('S3-4b', 'クライアント(Lambda 認可)の WebSocket 発行', 'publish_error（または未達）', `${pubErr}; 受信=${r4.st.events.length}`, pubErr.startsWith('publish_error') || r4.st.events.length === 0);
  r4.st.ws.close();
}

// ===== ⑥ 切断中の取りこぼし（EX-13）
{
  const st = await trySub('tok-staffa', '/internal/p1');
  await publish('/internal/p1', { phase: 'before' }); await sleep(1500);
  const got1 = st.st.events.length; st.st.ws.close(); await sleep(500);
  for (let i = 0; i < 3; i++) await publish('/internal/p1', { phase: 'offline', i });
  const st2 = await trySub('tok-staffa', '/internal/p1');
  await sleep(2000);
  rec('S3-6', '切断中に発行された 3 件は再接続後に届くか（EX-13）', '届かない（再生なし）= 取りこぼしが起きる条件を再現', `before=${got1}; after-reconnect=${st2.st.events.length}`, st2.st.events.length === 0, '再接続時は必ず REST で読み直す設計が必要');
  st2.st.ws.close();
}

// ===== ③ 取り消し（TTL 0/60/300 × 3）
const groups = QUICK ? [0, 60] : [0, 60, 300];
const WINDOW = { 0: 40, 60: 100, 300: 340 };
const trials = [];
for (const ttl of groups) for (const c of ['a', 'b', 'c']) trials.push({ ttl, id: `rv${ttl}${c}` });
for (const t of trials) user(t.id, 'org-a', 'staff', true, t.ttl);
for (const t of trials) {
  const r = await trySub('tok-' + t.id, '/internal/p1');
  if (!r.ok) throw new Error('trial subscribe 失敗 ' + t.id + ' ' + r.where);
  t.st = r.st;
}
await sleep(1000);
const t0 = Date.now();
for (const t of trials) setCanView(t.id, false);
const tRevoked = Date.now();
const windowS = Math.max(...groups.map((g) => WINDOW[g]));
let n = 0;
const pending = new Map(trials.map((t) => [t.id, { ...t, newSubDeniedAt: null }]));
while ((Date.now() - tRevoked) / 1000 < windowS) {
  n++;
  publish('/internal/p1', { n }).catch(() => {});
  const el = (Date.now() - tRevoked) / 1000;
  for (const t of pending.values()) {
    if (t.newSubDeniedAt === null && el < WINDOW[t.ttl]) {
      const r = await trySub('tok-' + t.id, '/internal/p1');
      if (!r.ok) t.newSubDeniedAt = (Date.now() - tRevoked) / 1000;
      r.st?.ws?.close();
    }
  }
  await sleep(4000);
}
for (const ttl of groups) {
  const ts = trials.filter((t) => t.ttl === ttl);
  const lastRecv = ts.map((t) => (t.st.events.length ? (t.st.events[t.st.events.length - 1].t - tRevoked) / 1000 : 0));
  const closed = ts.map((t) => (t.st.closed ? (t.st.closedAt - tRevoked) / 1000 : null));
  const newDeny = ts.map((t) => pending.get(t.id).newSubDeniedAt);
  const f = (a) => a.map((x) => (x === null ? 'none' : x.toFixed(0) + 's')).join('/');
  rec(`S3-3:ttl${ttl}`, `取り消し後 TTL=${ttl}s（3 回）`, '新規購読の拒否まで ≤ TTL＋数秒・既存購読の受信停止は要確認', `既存購読の最終受信=${f(lastRecv)}（窓 ${WINDOW[ttl]}s）; 既存接続の切断=${f(closed)}; 新規購読の拒否=${f(newDeny)}`, null);
}
const worstNew = Math.max(...[...pending.values()].map((t) => t.newSubDeniedAt ?? 9999));
const lastAny = Math.max(...trials.map((t) => (t.st.events.length ? (t.st.events[t.st.events.length - 1].t - tRevoked) / 1000 : 0)));
rec('S3-3', '取り消しの最大（新規購読の拒否）≤ 5 分となる設定が存在', 'TTL 0/60 で新規購読は ≤ 数十秒・既存購読の受信が止まる時間を実測', `新規購読拒否の最大=${worstNew === 9999 ? 'none' : worstNew.toFixed(0) + 's'}; 既存購読の最終受信の最大=${lastAny.toFixed(0)}s（観測窓内）`, worstNew < 300);
for (const t of trials) t.st.ws.close();
const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
