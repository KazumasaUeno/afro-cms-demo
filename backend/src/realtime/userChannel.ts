// Per-user channel namespace `user` (contract amend-3, lead decision 2). Channel = /user/{id}; NO generation (content-free signals; every re-read is API-authorized).
// id = the subscriber's own Cognito sub, or the reserved id `admins` (admin-wide feeds: accounts / invites / project list; only a verified active admin may subscribe).
import { USER_CHANNEL_ADMINS } from '../../contracts/index.ts';

export const USER_NAMESPACE = 'user';
const ID = /^[A-Za-z0-9-]{1,64}$/; // AppSync Events channel segment: alphanumeric + '-' only

export const USER_SIGNAL_KINDS = ['account', 'projects', 'accounts', 'invites'] as const;
export type UserSignalKind = (typeof USER_SIGNAL_KINDS)[number];
export interface UserSignal { kind: UserSignalKind; ver?: number }

export const isUserChannelId = (id: string): boolean => ID.test(id);
export function userChannelName(id: string): string {
  if (!ID.test(id)) throw new Error('bad user channel id');
  return `/${USER_NAMESPACE}/${id}`;
}
/** Strict: exactly /user/{id}; wildcards, extra segments, trailing slash => null. */
export function parseUserChannel(ch: string): { id: string } | null {
  const m = /^\/user\/([A-Za-z0-9-]{1,64})$/.exec(ch);
  return m ? { id: m[1] as string } : null;
}
export const isAdminsChannel = (id: string): boolean => id === USER_CHANNEL_ADMINS;

/** Only {kind, ver?} can leave the server. */
export function encodeUserSignal(s: UserSignal): string {
  if (!(USER_SIGNAL_KINDS as readonly string[]).includes(s.kind)) throw new Error('unknown user signal kind');
  if (s.ver !== undefined && !(Number.isSafeInteger(s.ver) && s.ver >= 0)) throw new Error('bad ver');
  return JSON.stringify({ kind: s.kind, ...(s.ver !== undefined ? { ver: s.ver } : {}) });
}

export interface UserRoute { channelId: string; kind: UserSignalKind }
/**
 * (table, PK, SK) of a GLOBAL-shaped item -> which user channel(s) get a content-free signal. Fail closed: unknown => [].
 *   USER#{uid}/PROFILE            -> account (own channel), accounts (admins)      [auth.tsx:108, repositories.tsx:1544]
 *   USER#{uid}/MEMBER#P#{p}       -> projects (own channel)                        [repositories.tsx:106 non-admin]
 *   INVITE#{hash}/META            -> invites (admins)                              [repositories.tsx:1546]
 *   PROJ#{p}/MAP                  -> projects (admins)                             [repositories.tsx:106 admin: new / archived project]
 */
export function classifyUser(table: string, pk: string, sk: string): UserRoute[] {
  if (table !== 'main') return [];
  const u = /^USER#([A-Za-z0-9-]{1,64})$/.exec(pk);
  if (u) {
    const uid = u[1] as string;
    if (uid === USER_CHANNEL_ADMINS) return [];
    if (sk === 'PROFILE') return [{ channelId: uid, kind: 'account' }, { channelId: USER_CHANNEL_ADMINS, kind: 'accounts' }];
    if (/^MEMBER#P#[a-z0-9]{1,50}$/.test(sk)) return [{ channelId: uid, kind: 'projects' }];
    return [];
  }
  if (/^INVITE#[0-9a-f]{64}$/.test(pk) && sk === 'META') return [{ channelId: USER_CHANNEL_ADMINS, kind: 'invites' }];
  if (/^PROJ#[a-z0-9]{1,50}$/.test(pk) && sk === 'MAP') return [{ channelId: USER_CHANNEL_ADMINS, kind: 'projects' }];
  return [];
}
