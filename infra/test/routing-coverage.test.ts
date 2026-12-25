// Every backend contract route must (1) land, through the real infra HTTP API routes, on a Lambda that (2) has the handler AND the services the handler needs.
// A prior bug: routes declared in the contract but unreachable / answering 503 FEATURE_OFF because they fell to the generic /v1/{proxy+} (api-identity).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_BASE, ROUTES } from '../../backend/contracts/index.ts';
import { HANDLERS } from '../../backend/src/api/handlers.ts';
import { NOT_YET } from '../../backend/src/api/notDeployed.ts';
import { cmsHandlers } from '../../backend/src/api/cms/handlers.ts';
import { cmsOpsHandlers } from '../../backend/src/api/cms/ops.ts';
import { refineHandlers } from '../../backend/src/api/project/refine.ts';
import { refineApprovalHandlers } from '../../backend/src/api/project/refineApproval.ts';
import { inviteHandlers } from '../../backend/src/api/identity/handlers/invites.ts';
import { passwordResetHandlers } from '../../backend/src/api/identity/handlers/passwordReset.ts';
import { draftHandlers } from '../../backend/src/jobs/ai/index.ts';
import { diagnosisHandlers } from '../../backend/src/jobs/diagnosis/index.ts';
import { studioHandlers } from '../../backend/src/jobs/studio/index.ts';
import { presentHandlers } from '../../backend/src/jobs/present/index.ts';
import { CMS_ROUTES, PUBLIC_ROUTES, ADMIN_ROUTE_PREFIX } from '../lib/names.ts';

type Fn = 'cms' | 'admin' | 'identity';
const PARAM = /^\{[a-zA-Z]+\}$/;
const PROXY = /^\{[a-zA-Z]+\+\}$/;
const seg = (p: string): string[] => p.split('/').filter(Boolean);

/** infra routes in the same shape api-stack.ts registers them (specificity is resolved like API Gateway: literal > {param} > {proxy+}). */
const INFRA: Array<{ tpl: string; fn: Fn; methods: 'ANY' | 'POST' }> = [
  ...CMS_ROUTES.map((tpl) => ({ tpl: tpl as string, fn: 'cms' as Fn, methods: 'ANY' as const })),
  ...PUBLIC_ROUTES.map((tpl) => ({ tpl: tpl as string, fn: 'identity' as Fn, methods: 'POST' as const })),
  { tpl: `${ADMIN_ROUTE_PREFIX}/{proxy+}`, fn: 'admin', methods: 'ANY' },
  { tpl: `${API_BASE}/users/{seg}`, fn: 'admin', methods: 'POST' },
  { tpl: `${API_BASE}/{proxy+}`, fn: 'identity', methods: 'ANY' },
];

/** A contract path segment is a pure param, a literal, or MIXED ("{pin}:resolve": not declarable in HTTP API => only a {param} / {proxy+} infra segment can carry it). */
function matches(infraTpl: string, contractPath: string): { rank: number[] } | null {
  const t = seg(infraTpl), s = seg(contractPath);
  const rank: number[] = [];
  for (let i = 0; i < t.length; i++) {
    const ts = t[i]!;
    if (PROXY.test(ts)) { if (s.length <= i) return null; rank.push(0); return { rank }; }
    const cs = s[i];
    if (cs === undefined) return null;
    const cParam = PARAM.test(cs), cMixed = !cParam && /\{[a-zA-Z]+\}/.test(cs);
    if (PARAM.test(ts)) { rank.push(1); continue; }
    if (cParam || cMixed || ts !== cs) return null; // a literal infra segment only carries the same literal
    rank.push(2);
  }
  return t.length === s.length ? { rank } : null;
}
const cmp = (a: number[], b: number[]): number => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? -1) - (b[i] ?? -1); if (d) return d; } return 0; };
export function landing(method: string, path: string): Fn | undefined {
  const full = `${API_BASE}${path}`;
  let best: { fn: Fn; rank: number[] } | undefined;
  for (const r of INFRA) {
    if (r.methods === 'POST' && method !== 'POST') continue;
    const m = matches(r.tpl, full);
    if (m && (!best || cmp(m.rank, best.rank) > 0)) best = { fn: r.fn, rank: m.rank };
  }
  return best?.fn;
}

const keys = (...hs: Array<Record<string, unknown>>): Set<string> => new Set(hs.flatMap((h) => Object.keys(h)));
/** Handlers that read Services.cms / Services.refine (wired ONLY in api-cms: cms-wiring.ts). design:submit reads refine.flags() (legacy-flow guard; unwired = guard silently off). */
const NEEDS_CMS = keys(cmsHandlers, cmsOpsHandlers, refineHandlers, refineApprovalHandlers);
NEEDS_CMS.add('projects.design.submit');
/** Handlers that need what only api-identity wires (Cognito/mailer, AI + diagnosis + studio + present runtimes). */
const NEEDS_IDENTITY = keys(inviteHandlers, passwordResetHandlers, draftHandlers, diagnosisHandlers, studioHandlers, presentHandlers);

test('every deployable contract route lands on a Lambda that has its handler and services', () => {
  const bad: string[] = [];
  let checked = 0;
  for (const r of ROUTES) {
    if (r.id in NOT_YET) continue;
    checked++;
    if (!HANDLERS[r.id]) { bad.push(`${r.id}: no handler`); continue; }
    const fn = landing(r.method, r.path);
    if (!fn) { bad.push(`${r.id} ${r.method} ${r.path}: no infra route`); continue; }
    const want: Fn | undefined = NEEDS_CMS.has(r.id) ? 'cms' : NEEDS_IDENTITY.has(r.id) ? 'identity' : undefined;
    if (want && fn !== want) bad.push(`${r.id} ${r.method} ${r.path}: lands on api-${fn}, needs api-${want}`);
    if (!want && fn === 'cms') bad.push(`${r.id}: lands on api-cms but is not a cms/refine handler`);
  }
  assert.ok(checked > 100, `checked ${checked}`);
  assert.deepEqual(bad, []);
});

test('the matcher itself: literal beats param beats proxy; mixed segments fall to the proxy', () => {
  assert.equal(landing('POST', '/projects/{p}/design/refine:export'), 'cms');
  assert.equal(landing('POST', '/projects/{p}/pins/{pin}:resolve'), 'identity');
  assert.equal(landing('GET', '/admin/orgs'), 'admin');
  assert.equal(landing('GET', '/projects/{p}/cms/pages'), 'cms');
  assert.equal(landing('GET', '/nope'), 'identity');
  assert.equal(landing('POST', '/users/{uid}:unlock'), 'admin'); // writes the auth counter table: only api-admin has that IAM
  for (const m of ['GET', 'PATCH', 'DELETE', 'PUT']) assert.equal(landing(m, '/users/{uid}'), 'identity', m);
  assert.equal(landing('GET', '/users'), 'identity');
  assert.deepEqual(ROUTES.filter((r) => r.method === 'POST' && /^\/users\/[^/]+$/.test(r.path)).map((r) => r.id), ['users.unlock']); // the only POST /users/{x}
});
