/**
 * 既知名の収集（docs/design/AI_SEND_REDACTION_POLICY.md §5 U-2。サーバーだけ）。AI へ送る文から [氏名] に置き換える名前を、
 * **同じ案件**に登録された 5 つの出所から集める（他の案件のお客様の名前は集めない＝テナント越境しない）:
 *   ① projects/{pid}.client.contactName ② accounts/{ownerUid}.name ③ accounts/{memberUids}.name（getAll。最大 50）
 *   ④ accounts の projectId == pid かつ role == 'client' の name（limit 20）⑤ 承認の記録の actorName
 * keep は案件の clientName・siteName（屋号に含まれる姓を単独で置き換えない＝nameMask の規則 ③）。
 * **名前はログに出さない**（呼び出し側は件数 knownNames だけ出す）。読めなかった出所は unreadable に数える（無音で 0 件にしない。呼び出し側が warn）
 */
import type { Firestore } from 'firebase-admin/firestore';
import { buildNameMatchers, NAME_MASK_LIMITS, type NameMatcher } from './shared/nameMask';

/** ③ の上限・④ の上限（[TARGET] 根拠なし。案件の担当者・お客様アカウントの見込み） */
export const KNOWN_NAME_SOURCES = { members: 50, clientAccounts: 20 } as const;

export interface KnownNames {
  names: string[];
  keep: string[];
  /** 読めなかった出所の数（出所の名前・値は持たない） */
  unreadable: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const UID_RE = /^[\w-]{1,128}$/;
const nameOf = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').trim() : '');

export async function collectKnownNames(db: Firestore, projectId: string, project: unknown, approval: unknown): Promise<KnownNames> {
  const p = isObj(project) ? project : {};
  const names: string[] = [];
  const push = (v: unknown) => {
    const n = nameOf(v);
    if (n && !names.includes(n)) names.push(n);
  };
  let unreadable = 0;

  // ① ご担当者名
  push(isObj(p.client) ? p.client.contactName : undefined);

  // ② ③ 担当ディレクター・担当開発者（accounts/{uid}.name）
  const uids = [p.ownerUid, ...(Array.isArray(p.memberUids) ? p.memberUids : [])]
    .filter((u): u is string => typeof u === 'string' && UID_RE.test(u));
  const uniq = [...new Set(uids)].slice(0, KNOWN_NAME_SOURCES.members);
  if (uniq.length > 0) {
    try {
      const snaps = await db.getAll(...uniq.map((u) => db.doc(`accounts/${u}`)));
      for (const s of snaps) push(s.exists ? s.data()?.name : undefined);
    } catch {
      unreadable += 1;
    }
  }

  // ④ 同じ案件のお客様アカウント
  if (UID_RE.test(projectId)) {
    try {
      const q = await db.collection('accounts').where('projectId', '==', projectId).where('role', '==', 'client').limit(KNOWN_NAME_SOURCES.clientAccounts).get();
      for (const d of q.docs) push(d.data()?.name);
    } catch {
      unreadable += 1;
    }
  }

  // ⑤ 承認の記録の actorName（要件定義書の下書きの経路では承認が無い＝null）
  push(isObj(approval) ? approval.actorName : undefined);

  const keep = [p.clientName, p.siteName].map(nameOf).filter(Boolean);
  return { names: names.slice(0, NAME_MASK_LIMITS.names), keep, unreadable };
}

/** collectKnownNames → matcher と件数（ログに出してよいのは knownNames・knownNamesUnreadable の件数だけ） */
export async function knownNameMatcher(db: Firestore, projectId: string, project: unknown, approval: unknown): Promise<{ matcher: NameMatcher; knownNames: number; unreadable: number }> {
  const k = await collectKnownNames(db, projectId, project, approval);
  const matcher = buildNameMatchers(k.names, k.keep);
  return { matcher, knownNames: k.names.length, unreadable: k.unreadable };
}
