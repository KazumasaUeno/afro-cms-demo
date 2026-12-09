// 品質チェックリストの登録簿（NC-3）。版は空で始める＝どの版も checklist-missing（項目の中身はユーザー確認後に登録する）
/// <reference types="node" />
import { createHash } from 'node:crypto';

export interface Checklist { version: number; hash: string; itemIds: readonly string[] }

/** 登録簿。空（NC-3）。項目の確定後に版ごとに足す */
export const CHECKLISTS: Record<number, Checklist> = {};

export type ResolveChecklist = { ok: true; checklist: Checklist } | { ok: false; code: 'checklist-missing' };
export function resolveChecklist(version: number): ResolveChecklist {
  const c = Object.prototype.hasOwnProperty.call(CHECKLISTS, version) ? CHECKLISTS[version] : undefined;
  return c ? { ok: true, checklist: c } : { ok: false, code: 'checklist-missing' };
}

/** AC-Q14: 版に無い項目 ID は拒否（空も拒否） */
export function validateItemIds(cl: Pick<Checklist, 'itemIds'>, ids: readonly string[]): { ok: true } | { ok: false; unknown: string[] } {
  const known = new Set(cl.itemIds);
  const unknown = ids.filter((i) => !known.has(i));
  return unknown.length === 0 && ids.length > 0 ? { ok: true } : { ok: false, unknown };
}

export interface ChecksHashInput { projectId: string; revision: number; checklistVersion: number; checklistHash: string; items: Record<string, unknown> }

const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v);

/** ST-14: sha256(canonicalJSON({projectId, revision, checklistVersion, checklistHash, items}))。キー順に依存しない */
export function checksHash(i: ChecksHashInput): string {
  const { projectId, revision, checklistVersion, checklistHash, items } = i;
  return createHash('sha256').update(canon({ projectId, revision, checklistVersion, checklistHash, items })).digest('hex');
}
