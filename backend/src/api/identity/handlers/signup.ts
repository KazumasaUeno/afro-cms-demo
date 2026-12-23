// Cognito PreSignUp / PostConfirmation(claimInvite) and the invite-revoked stream handler. Pure functions over injected ports.
// selfSignUp=true is accepted ONLY because PreSignUp rejects any sign-up without an active invite for that e-mail (D4). It never auto-confirms / auto-verifies.
// NEVER log the e-mail or the whole event.
import { FLAGS, SCHEMA_VERSION } from '../../../../contracts/index.ts';
import { ApiError } from '../../../platform/errors.ts';
import { bumpPermGeneration } from '../../../platform/permgen.ts';
import type { Logger } from '../../../platform/redact.ts';
import type { AttrValue, Item, TxOp } from '../../../platform/ports.ts';
import { runTx } from '../../../platform/tx.ts';
import { versionedCreate } from '../../../platform/versioned.ts';
import type { DataPorts } from '../../common/data.ts';
import { G, T, emailHash, normalizeEmail, usernameOf } from '../../common/model.ts';
import type { CognitoAdminPort } from '../adapters/cognitoAdmin.ts';
import { iso } from '../util.ts';

export interface SignupDeps { ports: DataPorts; now(): number; log: Logger; afroOrgId?: string }

interface PreSignUpEvent { triggerSource?: string; userName?: string; request: { userAttributes: Record<string, string | undefined> }; response: { autoConfirmUser?: boolean; autoVerifyEmail?: boolean; autoVerifyPhone?: boolean } }
export class SignupRejected extends Error { constructor() { super('Sign-up is not available for this address.'); this.name = 'SignupRejected'; } } // one fixed text for every reason

export async function preSignUp(d: SignupDeps, e: PreSignUpEvent): Promise<PreSignUpEvent> {
  const email = normalizeEmail(e.request.userAttributes.email ?? '');
  let reason = 'ok';
  if (e.triggerSource !== 'PreSignUp_SignUp') reason = 'trigger_source';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reason = 'no_email';
  else {
    const inv = await d.ports.global().get('main', G.invite(emailHash(email))); // errors propagate: fail closed (sign-up fails)
    if (!inv || inv.status !== 'invited' || normalizeEmail(String(inv.email ?? '')) !== email) reason = 'no_active_invite';
    else if (e.userName !== usernameOf(String(inv.email))) reason = 'username_mismatch'; // exact: the username IS the lowercase invite e-mail (also rejects mixed case, so the lock key is one value)
  }
  if (reason !== 'ok') { d.log.warn('signup rejected', { reason }); throw new SignupRejected(); }
  e.response.autoConfirmUser = false; e.response.autoVerifyEmail = false; e.response.autoVerifyPhone = false; // explicit: the e-mail code confirms
  d.log.info('signup allowed');
  return e;
}

interface PostConfirmationEvent { triggerSource?: string; userName?: string; request: { userAttributes: Record<string, string | undefined> } }

const copyIf = (src: Item, keys: string[]): Record<string, AttrValue> => Object.fromEntries(keys.filter((k) => typeof src[k] === 'string').map((k) => [k, src[k] as string]));

/** claimInvite (§28.2 claimOk). Everything is copied from the INVITE# item, never from the event. Steps: global (USER# + invite claimed) -> tenant (membership) -> global (copies); every step is safe to re-run. */
export async function claimInvite(d: SignupDeps, e: PostConfirmationEvent): Promise<PostConfirmationEvent> {
  const a = e.request.userAttributes;
  const sub = a.sub ?? '';
  const email = normalizeEmail(a.email ?? '');
  if (e.triggerSource !== 'PostConfirmation_ConfirmSignUp' || !sub || !email || a.email_verified !== 'true' || e.userName !== usernameOf(email)) { d.log.error('claim rejected: bad event'); throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); }
  const g = d.ports.global();
  const id = emailHash(email);
  const inv = await g.get('main', G.invite(id));
  const retry = inv?.status === 'claimed' && inv.claimedBy === sub; // a re-run of our own earlier attempt
  if (!inv || (inv.status !== 'invited' && !retry)) { d.log.error('claim rejected: no active invite'); throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); } // no USER# is written: P0 denies this account everywhere
  const role = inv.role === 'developer' ? 'developer' : 'client';
  const ctx = { credential: 'global' as const, actorSub: sub, now: d.now() };
  const userAttrs: Record<string, AttrValue> = { sub, email, name: String(inv.name ?? ''), role, status: 'active', ...copyIf(inv, ['affiliation', 'partnerCompany', 'devRole']), activatedAt: iso(d.now()) };

  if (!retry) {
    await runTx(g, [
      versionedCreate(ctx, { table: 'main', key: G.user(sub), attrs: userAttrs, index: { entity: 'USER', ctx: { email, uid: sub } }, what: 'user' }),
      { op: 'Update', table: 'main', key: G.invite(id), set: { status: 'claimed', claimedBy: sub, claimedAt: iso(d.now()), updatedAt: iso(d.now()), updatedBy: sub }, cond: { kind: 'attrEquals', attr: 'status', value: 'invited' }, label: 'state:invite-claim' }, // C2
    ]);
  }
  if (role !== 'client') { d.log.info('claim done', { role }); return e; }

  const org = String(inv.orgId ?? '');
  const orgRole = inv.orgRole === 'owner' && org !== d.afroOrgId ? 'owner' : 'member'; // REQ-AWS-317: never an owner in the AFRO org
  const flags = Object.fromEntries(FLAGS.map((f) => [f, (inv.flags as Record<string, boolean> | undefined)?.[f] === true]));
  const projectIds = Array.isArray(inv.projectIds) ? (inv.projectIds as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  // keep only projects that the server-side map says belong to the invite's org
  const valid: string[] = [];
  for (const p of projectIds) { const m = await g.get('main', G.projMap(p)); if (m?.orgId === org) valid.push(p); else d.log.warn('claim: project skipped (not in the invite org)', { projectId: p }); }

  // step 2 (tenant): membership + project memberships. N2: this is the ONLY place an org membership is created (apart from the owner-managed project members).
  const t = d.ports.tenant(org);
  if (!(await t.get('main', T.member(org, sub)))) {
    const stamp = { schema_version: SCHEMA_VERSION, createdAt: iso(d.now()), createdBy: sub, updatedAt: iso(d.now()), updatedBy: sub, ver: 1 };
    const ops: TxOp[] = [
      { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:org-member', item: { ...T.member(org, sub), entity: 'ORG_MEMBER', orgRole, status: 'active', name: String(inv.name ?? ''), email, ...stamp } },
      ...valid.map((p): TxOp => ({ op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:project-member', item: { ...T.projectMember(org, p, sub), entity: 'PROJECT_MEMBER', uid: sub, memberRole: 'client', flags, ...stamp } })),
    ];
    await runTx(t, ops);
  }
  // step 3 (global): display copies + permission generation (idempotent)
  const stamp = { schema_version: SCHEMA_VERSION, createdAt: iso(d.now()), createdBy: sub, updatedAt: iso(d.now()), updatedBy: sub, ver: 1 };
  if (valid.length) {
    await runTx(g, valid.map((p): TxOp => ({ op: 'Put', table: 'main', item: { ...G.userProject(sub, p), entity: 'USER_PROJECT_COPY', orgId: org, projectId: p, memberRole: 'client', ...stamp }, label: 'copy' })));
    await bumpPermGeneration((o) => d.ports.tenant(o), valid.map((projectId) => ({ orgId: org, projectId })), d.now());
  }
  d.log.info('claim done', { role });
  return e;
}

// ---- invite revoked (DynamoDB Streams) -----------------------------------

type DdbAttr = { S?: string; N?: string; BOOL?: boolean; NULL?: boolean; L?: DdbAttr[]; M?: Record<string, DdbAttr> };
export function unmarshall(m: Record<string, DdbAttr> | undefined): Item {
  const conv = (a: DdbAttr): AttrValue => (a.S !== undefined ? a.S : a.N !== undefined ? Number(a.N) : a.BOOL !== undefined ? a.BOOL : a.L ? a.L.map(conv) : a.M ? Object.fromEntries(Object.entries(a.M).map(([k, v]) => [k, conv(v)])) : null);
  return Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, conv(v)]));
}
export interface StreamEvent { Records: { eventName?: string; dynamodb?: { NewImage?: Record<string, DdbAttr>; OldImage?: Record<string, DdbAttr> } }[] }
export interface RevokeDeps { ports: DataPorts; cognito: CognitoAdminPort; log: Logger }

/** invited -> revoked: delete the Cognito user this invite let sign up (parity: onInviteRevoked). A claimed account (USER# exists) is kept. Failures throw => the stream retries. */
export async function inviteRevoked(d: RevokeDeps, ev: StreamEvent): Promise<{ deleted: number; kept: number; skipped: number }> {
  let deleted = 0, kept = 0, skipped = 0;
  for (const r of ev.Records) {
    const o = unmarshall(r.dynamodb?.OldImage), n = unmarshall(r.dynamodb?.NewImage);
    if (r.eventName !== 'MODIFY' || !String(n.PK ?? '').startsWith('INVITE#') || o.status !== 'invited' || n.status !== 'revoked' || typeof n.email !== 'string') { skipped++; continue; }
    const hit = await d.ports.global().query({ table: 'main', index: 'GSI1', pk: `EMAIL#${normalizeEmail(n.email)}`, limit: 1 });
    if (hit.items.length) { kept++; d.log.warn('invite revoked: account exists, Cognito user kept'); continue; }
    const u = await d.cognito.findByUsername(usernameOf(n.email));
    if (!u) { skipped++; d.log.info('invite revoked: no Cognito user'); continue; }
    await d.cognito.deleteUser(u.username);
    deleted++; d.log.info('invite revoked: Cognito user deleted');
  }
  return { deleted, kept, skipped };
}
