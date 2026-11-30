/**
 * 既知名の収集（docs/design/AI_SEND_REDACTION_POLICY.md §5 U-2。サーバーだけ）。AI へ送る文から [氏名] に置き換える名前を、
 * **同じ案件**に登録された 5 つの出所から集める（他の案件のお客様の名前は集めない＝テナント越境しない）:
 *   ① projects/{pid}.client.contactName ② accounts/{ownerUid}.name ③ accounts/{memberUids}.name（getAll。最大 50）
 *   ④ accounts の projectId == pid かつ role == 'client' の name（limit 20）⑤ 承認の記録の actorName
 * 集める順はお客様側（① → ④ → ⑤）→ 社内（② → ③）。上限で切るときにお客様側の名前を先に残す（sec MEDIUM）。
 * keep は案件の clientName・siteName（屋号に含まれる姓を単独で置き換えない＝nameMask の規則 ③）。
 * **名前はログに出さない**（呼び出し側は件数だけ出す）。読めなかった出所は unreadable に数える（無音で 0 件にしない）。
 * unreadable が 1 以上なら呼び出し側は AI を呼ばない（fail-closed。lead-architect 2026-11-30。AI_SEND_REDACTION_POLICY.md §8）
 */
import type { Firestore } from 'firebase-admin/firestore';
import { buildNameMatchers, NAME_MASK_LIMITS, type NameMatcher } from './shared/nameMask';

/** ③ の上限・④ の上限（[TARGET] 根拠なし。案件の担当者・お客様アカウントの見込み） */
export const KNOWN_NAME_SOURCES = { members: 50, clientAccounts: 20 } as const;

/** 読めなかった出所があるときの lastError.code（worker は AI を呼ばずに返金して止める。callable は積まない） */
export const NAMES_UNAVAILABLE = 'ai-names-unavailable';

export interface KnownNames {
  names: string[];
  keep: string[];
  /** 読めなかった出所の数（出所の名前・値は持たない） */
  unreadable: number;
  /** 使わなかった名前の件数（tooLong＝nameChars 超・overLimit＝names 超）。名前そのものは持たない */
  dropped: { tooLong: number; overLimit: number };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const UID_RE = /^[\w-]{1,128}$/;
const nameOf = (v: unknown) => (typeof v === 'string' ? v.normalize('NFKC').trim() : '');

export async function collectKnownNames(db: Firestore, projectId: string, project: unknown, approval: unknown): Promise<KnownNames> {
  const p = isObj(project) ? project : {};
  const names: string[] = [];
  let tooLong = 0;
  const push = (v: unknown) => {
    const n = nameOf(v);
    if (!n || names.includes(n)) return;
    // nameMask の ⑩ と同じ数え方（空白をそろえた後のコードポイント数）。超える分は照合に使えないので件数だけ数える
    if ([...n.replace(/\s+/g, ' ')].length > NAME_MASK_LIMITS.nameChars) {
      tooLong += 1;
      return;
    }
    names.push(n);
  };
  let unreadable = 0;

  // ① ご担当者名
  push(isObj(p.client) ? p.client.contactName : undefined);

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

  const keep = [p.clientName, p.siteName].map(nameOf).filter(Boolean);
  const overLimit = Math.max(0, names.length - NAME_MASK_LIMITS.names);
  return { names: names.slice(0, NAME_MASK_LIMITS.names), keep, unreadable, dropped: { tooLong, overLimit } };
}

export interface KnownNameMatch {
  matcher: NameMatcher;
  knownNames: number;
  unreadable: number;
  droppedTooLong: number;
  droppedOverLimit: number;
}

/** collectKnownNames → matcher と件数（ログに出してよいのは件数だけ） */
export async function knownNameMatcher(db: Firestore, projectId: string, project: unknown, approval: unknown): Promise<KnownNameMatch> {
  const k = await collectKnownNames(db, projectId, project, approval);
  const matcher = buildNameMatchers(k.names, k.keep);
  return { matcher, knownNames: k.names.length, unreadable: k.unreadable, droppedTooLong: k.dropped.tooLong, droppedOverLimit: k.dropped.overLimit };
}

/**
 * 件数のログ（名前は出さない）。使わなかった名前があれば warn 'known_names_dropped'、読めなかった出所があれば warn 'known_names_unreadable'。
 * 戻り値 true＝読めなかった出所がある（呼び出し側は AI を呼ばない・積まない＝fail-closed）
 */
export function reportKnownNames(known: KnownNameMatch, log: (level: 'warn', status: string, extra: Record<string, unknown>) => void): boolean {
  if (known.droppedTooLong > 0 || known.droppedOverLimit > 0) {
    log('warn', 'known_names_dropped', { knownNames: known.knownNames, knownNamesDroppedTooLong: known.droppedTooLong, knownNamesDroppedOverLimit: known.droppedOverLimit });
  }
  if (known.unreadable > 0) {
    log('warn', 'known_names_unreadable', { knownNames: known.knownNames, knownNamesUnreadable: known.unreadable, errorCode: NAMES_UNAVAILABLE });
    return true;
  }
  return false;
}
