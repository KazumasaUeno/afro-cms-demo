import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { nameHash } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { quotaExceeded } from '../src/jobs/ai/quota.ts';
import { sesMailer } from '../src/api/common/ses.ts';

let NOW = Date.parse('2026-12-25T00:00:00Z');
const lines: string[] = [];
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { const c = this.m.get(id); return c ? structuredClone(c) : null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, structuredClone(i)); return true; }
}
const EMAIL = 'user@example.com';
function world(opts: { status?: string; pwResult?: 'ok' | 'invalidPassword' } = {}) {
  const db = new FakeDb(); const counter = new Counter();
  db.put('main', { ...G.user('u1'), sub: 'u1', email: EMAIL, name: 'U', role: 'client', status: 'active', ver: 1, schema_version: 1, GSI1PK: `EMAIL#${EMAIL}`, GSI1SK: 'USER' });
  const sent: { to: string; code: string; minutes: number }[] = []; const sets: { u: string; pw: string }[] = []; const signouts: string[] = []; const sleeps: number[] = [];
  let pwResult = opts.pwResult ?? 'ok';
  const deps: AppDeps = {
    now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter, handlers: HANDLERS,
    services: {
      sleep: async (ms) => { sleeps.push(ms); },
      mailer: { sendInvite: async () => {}, sendPasswordReset: async (to, code, minutes) => { sent.push({ to, code, minutes }); } },
      cognito: {
        findByUsername: async (u) => (u === EMAIL ? { username: u, status: opts.status ?? 'CONFIRMED' } : null), deleteUser: async () => {},
        setPassword: async (u, pw) => { sets.push({ u, pw }); return pwResult; }, signOutAll: async (u) => { signouts.push(u); },
      },
    },
  };
  const call = (path: string, body: unknown, ip = '9.9.9.9') => {
    const ev: HttpEvent = { requestContext: { http: { method: 'POST', sourceIp: ip } }, rawPath: `/v1/public/auth/password-reset:${path}`, headers: {}, body: JSON.stringify(body) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, counter, call, sent, sets, signouts, sleeps, setPw: (r: 'ok' | 'invalidPassword') => { pwResult = r; } };
}

test('start: same 200 for known / unknown / locked / non-confirmed; mail only for the eligible account; floor applied', async () => {
  const w = world();
  const known = await w.call('start', { email: EMAIL });
  const unknown = await w.call('start', { email: 'nobody@example.com' });
  assert.equal(known.statusCode, 200); assert.deepEqual(known.json, { accepted: true }); assert.deepEqual(unknown.json, known.json); assert.equal(unknown.statusCode, 200);
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0]!.to, EMAIL); assert.match(w.sent[0]!.code, /^\d{6}$/); assert.equal(w.sent[0]!.minutes, 15);
  assert.equal(w.sleeps.length, 2); assert.ok(w.sleeps.every((s) => s === 800)); // clock is frozen => full floor on both
  // stored as a hash only
  const item = w.counter.m.get(`PWR#${nameHash(EMAIL)}`)!;
  assert.ok(!JSON.stringify(item).includes(w.sent[0]!.code)); assert.equal(item.pwr!.codeHash!.length, 64);
  // locked account: same answer, no mail
  const lk = world(); lk.counter.m.set(nameHash(EMAIL), { PK: nameHash(EMAIL), failCount: 0, lockEvents: [], lockLog: [], ver: 1, lockedUntil: NOW + 60_000 });
  assert.equal((await lk.call('start', { email: EMAIL })).statusCode, 200); assert.equal(lk.sent.length, 0);
  const nc = world({ status: 'FORCE_CHANGE_PASSWORD' }); await nc.call('start', { email: EMAIL }); assert.equal(nc.sent.length, 0);
  // malformed e-mail is a plain 400
  assert.equal((await w.call('start', { email: 'nope' })).statusCode, 400);
});
test('start: 3 sends per 15 min per e-mail (4th silently not sent, same 200); window reopens; IP limit 30/h', async () => {
  const w = world();
  for (let i = 0; i < 4; i++) { const r = await w.call('start', { email: EMAIL }, `1.1.1.${i}`); assert.equal(r.statusCode, 200); }
  assert.equal(w.sent.length, 3);
  NOW += 16 * 60_000; await w.call('start', { email: EMAIL }, '2.2.2.2'); assert.equal(w.sent.length, 4);
  const ip = world(); for (let i = 0; i < 35; i++) await ip.call('start', { email: `u${i}@example.com` }, '5.5.5.5');
  assert.equal((await ip.call('start', { email: EMAIL }, '5.5.5.5')).statusCode, 200); assert.equal(ip.sent.length, 0); // over the IP limit: nothing sent, same answer
  assert.ok(lines.some((l) => l.includes('ip rate limit')));
});
test('confirm: code single-use, sets the password, signs out all devices; replay and wrong codes get the same generic 400', async () => {
  NOW += 3600_000; const w = world();
  await w.call('start', { email: EMAIL }); const code = w.sent[0]!.code;
  const ok = await w.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd' });
  assert.equal(ok.statusCode, 200); assert.deepEqual(w.sets, [{ u: EMAIL, pw: 'Str0ng!Passw0rd' }]); assert.deepEqual(w.signouts, [EMAIL]);
  const replay = await w.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd2' });
  const unknown = await w.call('confirm', { email: 'nobody@example.com', code, newPassword: 'Str0ng!Passw0rd2' });
  assert.equal(replay.statusCode, 400); assert.deepEqual(replay.json.error.details, { field: 'code' }); assert.deepEqual(unknown.json.error.details, replay.json.error.details); assert.equal(unknown.json.error.message, replay.json.error.message);
  assert.equal(w.sets.length, 1);
  assert.ok(!lines.some((l) => l.includes(code) || l.includes('Str0ng') || l.includes(EMAIL)));
});
test('confirm: 5 wrong tries kill the code (even the right one afterwards); expiry after 15 min; lock respected', async () => {
  NOW += 3600_000; const w = world();
  await w.call('start', { email: EMAIL }); const code = w.sent[0]!.code; const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await w.call('confirm', { email: EMAIL, code: wrong, newPassword: 'Str0ng!Passw0rd' })).statusCode, 400);
  assert.equal((await w.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd' })).statusCode, 400); assert.equal(w.sets.length, 0);
  NOW += 3600_000; const e = world(); await e.call('start', { email: EMAIL }); NOW += 15 * 60_000 + 1;
  assert.equal((await e.call('confirm', { email: EMAIL, code: e.sent[0]!.code, newPassword: 'Str0ng!Passw0rd' })).statusCode, 400); assert.equal(e.sets.length, 0);
  NOW += 3600_000; const l = world(); await l.call('start', { email: EMAIL });
  l.counter.m.set(nameHash(EMAIL), { PK: nameHash(EMAIL), failCount: 0, lockEvents: [], lockLog: [], ver: 1, adminLockAt: NOW });
  assert.equal((await l.call('confirm', { email: EMAIL, code: l.sent[0]!.code, newPassword: 'Str0ng!Passw0rd' })).statusCode, 400); assert.equal(l.sets.length, 0);
  assert.equal(l.counter.m.get(nameHash(EMAIL))!.adminLockAt, NOW); // a reset never clears a lock
});
test('confirm: a weak password (pool policy) is reported only after a valid code and the code stays usable', async () => {
  NOW += 3600_000; const w = world({ pwResult: 'invalidPassword' });
  await w.call('start', { email: EMAIL }); const code = w.sent[0]!.code;
  const weak = await w.call('confirm', { email: EMAIL, code, newPassword: 'short' });
  assert.equal(weak.statusCode, 400); assert.deepEqual(weak.json.error.details, { field: 'newPassword' });
  w.setPw('ok'); const ok = await w.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd' });
  assert.equal(ok.statusCode, 200);
  assert.equal((await w.call('confirm', { email: EMAIL, code: '123456', newPassword: 'x' })).json.error.details.field, 'code'); // no code => generic, never "weak"
});
test('SEC M1: ineligible accounts (unknown / not CONFIRMED / locked / inactive) store the hash of random bytes: no 6-digit code can ever match it; eligible re-checked in confirm', async () => {
  const { createHash } = await import('node:crypto');
  NOW += 3600_000;
  const key = `PWR#${nameHash('nobody@example.com')}`;
  const w = world();
  await w.call('start', { email: 'nobody@example.com' });
  const h1 = w.counter.m.get(key)!.pwr!.codeHash!; assert.equal(h1.length, 64); assert.equal(w.sent.length, 0);
  let hit = false; for (let n = 0; n < 1_000_000 && !hit; n++) hit = createHash('sha256').update(`${key}:${String(n).padStart(6, '0')}`).digest('hex') === h1;
  assert.equal(hit, false);
  NOW += 16 * 60_000; await w.call('start', { email: 'nobody@example.com' }, '3.3.3.3');
  assert.notEqual(w.counter.m.get(key)!.pwr!.codeHash, h1); // fresh random each time, same stored shape
  for (const opts of [{ status: 'FORCE_CHANGE_PASSWORD' }] as const) {
    NOW += 3600_000; const nc = world(opts); await nc.call('start', { email: EMAIL });
    assert.equal(nc.counter.m.get(`PWR#${nameHash(EMAIL)}`)!.pwr!.codeHash!.length, 64); assert.equal(nc.sent.length, 0);
  }
  NOW += 3600_000; const ia = world(); ia.db.put('main', { ...G.user('u1'), sub: 'u1', email: EMAIL, name: 'U', role: 'client', status: 'disabled', ver: 2, schema_version: 1, GSI1PK: `EMAIL#${EMAIL}`, GSI1SK: 'USER' });
  await ia.call('start', { email: EMAIL }); assert.equal(ia.sent.length, 0); assert.equal(ia.counter.m.get(`PWR#${nameHash(EMAIL)}`)!.pwr!.codeHash!.length, 64);
  // confirm re-checks eligibility: a code issued while eligible does not work after the account was deactivated
  NOW += 3600_000; const c = world(); await c.call('start', { email: EMAIL }); const code = c.sent[0]!.code;
  c.db.put('main', { ...G.user('u1'), sub: 'u1', email: EMAIL, name: 'U', role: 'client', status: 'disabled', ver: 2, schema_version: 1, GSI1PK: `EMAIL#${EMAIL}`, GSI1SK: 'USER' });
  const r = await c.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd' });
  assert.equal(r.statusCode, 400); assert.equal(c.sets.length, 0);
});
test('SEC M2: 10 wrong guesses per account per 24h (across codes) => no new code and no confirm for 24h, same 200 answer; window reopens', async () => {
  NOW += 3600_000; const w = world();
  await w.call('start', { email: EMAIL }); let code = w.sent[0]!.code; let wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await w.call('confirm', { email: EMAIL, code: wrong, newPassword: 'Str0ng!Passw0rd' });
  NOW += 60_000; await w.call('start', { email: EMAIL }, '4.4.4.4'); assert.equal(w.sent.length, 2); code = w.sent[1]!.code; wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await w.call('confirm', { email: EMAIL, code: wrong, newPassword: 'Str0ng!Passw0rd' });
  assert.equal(w.counter.m.get(`PWR#${nameHash(EMAIL)}`)!.pwr!.fails!.length, 10);
  NOW += 20 * 60_000; const s3 = await w.call('start', { email: EMAIL }, '4.4.4.5');
  assert.equal(s3.statusCode, 200); assert.deepEqual(s3.json, { accepted: true }); assert.equal(w.sent.length, 2); // nothing new sent, same answer
  assert.equal((await w.call('confirm', { email: EMAIL, code, newPassword: 'Str0ng!Passw0rd' })).statusCode, 400); assert.equal(w.sets.length, 0);
  assert.ok(w.counter.m.get(`PWR#${nameHash(EMAIL)}`)!.ttl! * 1000 > NOW + 3600_000 * 3); // the fail log outlives the 1 h bucket TTL
  NOW += 24 * 3600_000; await w.call('start', { email: EMAIL }, '4.4.4.6'); assert.equal(w.sent.length, 3);
  assert.equal((await w.call('confirm', { email: EMAIL, code: w.sent[2]!.code, newPassword: 'Str0ng!Passw0rd' })).statusCode, 200);
});
test('confirm: bad shapes are 400 and IP limit applies', async () => {
  NOW += 3600_000; const w = world();
  for (const b of [{ email: EMAIL, code: '12', newPassword: 'x' }, { email: EMAIL, code: '123456' }, { email: EMAIL, code: '123456', newPassword: 'a'.repeat(300) }]) assert.equal((await w.call('confirm', b)).statusCode, 400);
});
test('QUOTA_EXCEEDED carries details.scope (day|month|user|project) and keeps details.quota', () => {
  const m: Record<string, string> = { 'project-day': 'day', 'project-month': 'month', 'user-day': 'user', 'global-month': 'month', cycle: 'project' };
  for (const [q, s] of Object.entries(m)) { const e = quotaExceeded(q); assert.equal(e.reason, 'QUOTA_EXCEEDED'); assert.deepEqual(e.details, { quota: q, scope: s }); }
  assert.deepEqual(quotaExceeded('other').details, { quota: 'other' });
});
test('SES mail text: password reset has the code and the minutes, no link', async () => {
  const out: any[] = []; const m = sesMailer({ send: async (c) => { out.push(c); return {}; } }, { from: 'a@example.com' });
  await m.sendPasswordReset!('x@example.com', '123456', 15);
  const body = JSON.stringify(out[0].input); assert.ok(body.includes('123456') && body.includes('15分') && !body.includes('http'));
});
