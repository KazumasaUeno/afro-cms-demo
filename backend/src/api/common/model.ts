// Key builders + item shapes for the identity/admin surface. Keys only via platform/keys.ts builders (REQ-AWS-305).
import { createHash } from 'node:crypto';
import { globalPk, sk, TenantKeys } from '../../platform/keys.ts';
import type { Key } from '../../platform/ports.ts';

export const emailHash = (email: string): string => createHash('sha256').update(email.trim().toLowerCase()).digest('hex'); // == lockStore.nameHash
export const normalizeEmail = (e: string): string => e.trim().toLowerCase();
/** Cognito username of an invited person (pool: username-only, USER decision 12-22). The sign-up flow sets it; PreSignUp enforces it. Lock key = nameHash(username) = sha256(this). */
export const usernameOf = (email: string): string => normalizeEmail(email);

export const G = {
  user: (sub: string): Key => ({ PK: globalPk('USER', sub), SK: 'PROFILE' }),
  /** Global COPY of a project membership (display-only, security N2; the tenant item is authoritative). */
  userProject: (sub: string, p: string): Key => ({ PK: globalPk('USER', sub), SK: sk('MEMBER', 'P', p) }),
  userOrgPrefix: 'ORG#',
  invite: (hash: string): Key => ({ PK: globalPk('INVITE', hash), SK: 'META' }),
  org: (o: string): Key => ({ PK: globalPk('ORG', o), SK: 'META' }),
  projMap: (p: string): Key => ({ PK: globalPk('PROJ', p), SK: 'MAP' }),
  siteKey: (host: string): Key => ({ PK: globalPk('SITEKEY', host), SK: 'META' }),
};
export const T = {
  member: TenantKeys.orgMember,
  settings: TenantKeys.orgSettings,
  project: TenantKeys.project,
  /** project member (authoritative): T#o#P#p / MEMBER#uid */
  projectMember: (o: string, p: string, uid: string): Key => TenantKeys.projectItem(o, p, 'MEMBER', uid),
  projectMemberPrefix: 'MEMBER#',
};

export const MAX_MEMBERS = 20; // AFRO-side assignees per project (routes.ts projects.members.put)
export const FLAG_LIST = ['can_view', 'can_chat', 'can_approve', 'can_view_forms', 'can_edit_cms'] as const;
