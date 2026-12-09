import type { QualityCheck, QualityItem } from '@/types';

export interface QualityStats {
  total: number;
  afro: number;
  client: number;
  complete: number;
  /** 0-100 */
  afroRate: number;
  clientRate: number;
  completeRate: number;
  open: number;
  /** 対象外の項目数（live だけ。両側とも済み扱いで afro・client・complete にも入る） */
  na: number;
}

/** 一括チェックの区分（demo は A / B。live の v1 は 個別・固定・選択） */
export interface BulkGroup {
  key: string;
  label: string;
  hint: string;
  match: (item: QualityItem) => boolean;
}

/** 対象外（live だけ。両側とも済みとして数える。demo の QualityCheck は na を持たない） */
export const isNa = (c: QualityCheck | undefined) => !!c?.na;
export const isAfroDone = (c: QualityCheck | undefined) => !!c?.afroAt || !!c?.na;
export const isClientDone = (c: QualityCheck | undefined) => !!c?.clientAt || !!c?.na;
export const isComplete = (c: QualityCheck | undefined) => (!!c?.afroAt && !!c?.clientAt) || !!c?.na;

export function computeStats(items: QualityItem[], checks: Record<string, QualityCheck>): QualityStats {
  let afro = 0;
  let client = 0;
  let complete = 0;
  let na = 0;
  for (const i of items) {
    const c = checks[i.id];
    if (isAfroDone(c)) afro++;
    if (isClientDone(c)) client++;
    if (isComplete(c)) complete++;
    if (isNa(c)) na++;
  }
  const total = items.length;
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  return { total, afro, client, complete, afroRate: pct(afro), clientRate: pct(client), completeRate: pct(complete), open: total - complete, na };
}

/** 「11/05 14:32」 */
export function shortStamp(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 「藤井 慎」→「藤井」 */
export const surname = (name?: string) => (name ?? '').split(/\s+/)[0] ?? '';
