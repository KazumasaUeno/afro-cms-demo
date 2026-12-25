import { useCallback, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import type { QualityCheck } from '@/types';
import { resolveChecklist } from '@/shared/quality/registry';
import { designRefineOf } from '@/shared/ai/studioRefine';
import { completeHashFor, proxyMarkLabel } from '../quality';
import { app, db, EMULATOR } from '../firebase';
import { FUNCTIONS_REGION } from '../functionsRegion';
import { useSnapshot } from '../useSnapshot';
import { BACKEND_AWS } from '@/aws/config';
import { awsStageCall } from '@/aws/data/quality';
import { useApiQuery } from '@/aws/data/useApiQuery';

/**
 * 段階 5・6（制作の完了・品質）の live 画面が共用する読み書き。書き込みはすべて callable（transitionBuild・checkQuality・transitionQuality。クライアントは Rules で全拒否）。
 * 入力は src/live/build.ts・quality.ts が作る（送るキーを絞る）。権限・状態・照合の正はサーバー（ここは表示の先回りだけ）
 */

/** チェックリストの版（登録簿 src/shared/quality/registry.ts。版が無ければサーバーが checklist-missing で拒否する） */
export const CHECKLIST_VERSION = 1;

const CALL_TIMEOUT_MS = 60_000;
let fns: Functions | null = null;
function functions(): Functions {
  if (!fns) {
    fns = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  }
  return fns;
}

const REASONS: Record<string, string> = {
  'design-refine-pending': 'デザインの変更をお客様が確認中です',
  'build-not-approved': '制作の完了がお客様に承認されてから行えます',
  'checklist-missing': '品質チェック項目が未登録です',
  'quality-started': '品質チェックが始まっているため、制作の完了はやり直せません',
  'design-not-approved': 'トップデザインがお客様に承認されてから行えます',
  'revision-limit': '変更できる回数の上限に達しました。アフロの担当者へご相談ください',
  'checklist-mismatch': '品質チェックの項目の版が一致しません。画面を読み直してください',
  'not-requested': 'アフロからの品質チェックの依頼を待っています',
  incomplete: 'まだ両側のチェックが済んでいない項目があります',
  completed: '品質チェックは完了済みです',
  state: '今の状態ではこの操作はできません',
};

/** callable の失敗を、画面に出せる文にする（aborted＝画面の版が古い → 読み直しの案内） */
export function stageErrorText(e: unknown): string {
  const code = String((e as { code?: string })?.code ?? '').replace(/^functions\//, '');
  const details = (e as { details?: unknown })?.details;
  if (code === 'aborted') return '画面を開いたあとに内容が変わりました。最新の内容を読み直しました。もう一度確認してください';
  if (code === 'permission-denied') return '権限がありません（担当が変わった・アーカイブされた可能性があります）';
  if (code === 'invalid-argument') return '入力内容を確認してください';
  if (code === 'failed-precondition') {
    const reason = typeof details === 'string' ? details : String((details as { reason?: unknown } | null)?.reason ?? (e as { reason?: unknown })?.reason ?? '');
    return REASONS[reason] ?? REASONS.state;
  }
  if (['unavailable', 'deadline-exceeded', 'internal', 'cancelled'].includes(code)) return '通信に失敗しました。接続を確かめて、もう一度お試しください';
  return e instanceof Error ? e.message : '操作できませんでした';
}

export async function stageCall<O>(name: 'transitionBuild' | 'checkQuality' | 'setQualityNa' | 'transitionQuality', input: object): Promise<O> {
  try {
    if (BACKEND_AWS) return await awsStageCall<O>(name, input as Record<string, unknown>);
    const { data } = await httpsCallable<object, O>(functions(), name, { timeout: CALL_TIMEOUT_MS })(input);
    return data;
  } catch (e) {
    throw new Error(stageErrorText(e), { cause: e });
  }
}

/** 品質チェック項目の登録簿に、その版が無いか。無いとき live では demo の見本の項目を出さず、この文を出す（サーバーも checklist-missing で拒否する） */
export const checklistMissing = (version: number): boolean => !resolveChecklist(version).ok;
export const CHECKLIST_MISSING_TITLE = '品質チェック項目が未登録のため、品質チェックを開始できません';

/** 拒否が「最新を読み直す」べきものか（aborted の文言） */
export const isStaleError = (e: unknown): boolean => e instanceof Error && e.message.startsWith('画面を開いたあとに');

const iso = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate().toISOString();
  return undefined;
};
const nat = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);

export interface StageBuild { status: 'declared' | 'requested' | 'approved' | null; revision: number; stagingUrl?: string }
export interface StageQuality { status: 'draft' | 'requested' | 'completed' | null; revision: number; completedAt?: string }
/** 手直しの再承認の依頼中（design.refine が requested。制作の宣言・依頼・承認を止める理由と、取り下げに使う版の目印。THREAT P-17・P-21） */
export interface StageDesignRefine { revision: number; contentHash: string }
export interface StageDoc { build: StageBuild; quality: StageQuality; /** デザインが承認済みか（制作の完了を宣言できる前提。サーバーの declare と同じ） */ designApproved: boolean; designRefine: StageDesignRefine | null }

/** 案件文書の build・quality（要約に無い stagingUrl・completedAt を含む。案件文書は役割どおりに読める） */
export function stageDocFrom(d: Record<string, unknown>): StageDoc {
  const b = (d.build ?? {}) as Record<string, unknown>;
  const k = (d.quality ?? {}) as Record<string, unknown>;
  const rf = designRefineOf((d.design as { refine?: unknown } | undefined)?.refine);
  return {
    designApproved: (d.design as { status?: unknown } | undefined)?.status === 'approved',
    designRefine: rf && rf.status === 'requested' ? { revision: rf.revision, contentHash: rf.contentHash } : null,
    build: {
      status: b.status === 'declared' || b.status === 'requested' || b.status === 'approved' ? b.status : null,
      revision: nat(b.revision) ?? 0,
      ...(typeof b.stagingUrl === 'string' ? { stagingUrl: b.stagingUrl } : {}),
    },
    quality: {
      status: k.status === 'draft' || k.status === 'requested' || k.status === 'completed' ? k.status : null,
      revision: nat(k.revision) ?? 0,
      ...(iso(k.completedAt) ? { completedAt: iso(k.completedAt) } : {}),
    },
  };
}
export function useLiveStageDoc(pid: string | null): { data: StageDoc | null; loading: boolean; error: Error | null } {
  if (BACKEND_AWS) { // eslint-disable-next-line react-hooks/rules-of-hooks
    const a = useApiQuery<StageDoc | null>(pid ? `stg:${pid}` : null, async (api) => stageDocFrom((await api.get<Record<string, unknown>>(`/projects/${encodeURIComponent(pid!)}`)).body), null, [`${pid}:project`, `${pid}:build`, `${pid}:quality`, `${pid}:design`]);
    return { data: a.data, loading: a.loading, error: a.error };
  }
  const q = useSnapshot<StageDoc | null>(pid ? `stg:${pid}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', pid!), (s) => {
      if (!s.exists()) return next(null);
      next(stageDocFrom(s.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>));
    }, fail), null);
  return q;
}

export interface QualityMark { uid?: string; at?: string; name?: string; proxy?: boolean }
/** 対象外（アフロ側が理由つきで付ける。at は ISO 文字列。両側とも済み扱い） */
export interface QualityNaMark { reason: string; uid?: string; at?: string; name?: string }
export type QualityItems = Record<string, { afro?: QualityMark; client?: QualityMark; na?: QualityNaMark }>;
export interface QualityCurrent { checklistVersion: number; editSeq: number; items: QualityItems }

const markOf = (v: unknown): QualityMark | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const m = v as Record<string, unknown>;
  const at = iso(m.at);
  return { ...(typeof m.uid === 'string' ? { uid: m.uid } : {}), ...(at ? { at } : {}), ...(typeof m.name === 'string' ? { name: m.name } : {}), ...(m.proxy === true ? { proxy: true } : {}) };
};

const naOf = (v: unknown): QualityNaMark | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const m = v as Record<string, unknown>;
  if (typeof m.reason !== 'string' || m.reason.length === 0) return undefined;
  const at = iso(m.at);
  return { reason: m.reason, ...(typeof m.uid === 'string' ? { uid: m.uid } : {}), ...(at ? { at } : {}), ...(typeof m.name === 'string' ? { name: m.name } : {}) };
};

export interface LiveQualityQuery { current: QualityCurrent | null; loading: boolean; error: Error | null; refetch: () => void }

/**
 * quality/current（チェックの付き方）。enabled のときだけ購読する（お客様は依頼後だけ読める＝Rules。読めない間は購読しない）。
 * refetch: 購読し直して最新を取り直す（拒否のあとの読み直し。AC-Q09）
 */
export function qualityCurrentFrom(d: Record<string, unknown>): QualityCurrent {
  const raw = (d.items && typeof d.items === 'object' ? d.items : {}) as Record<string, Record<string, unknown>>;
  const items: QualityItems = {};
  for (const [k, v] of Object.entries(raw)) items[k] = { afro: markOf(v?.afro), client: markOf(v?.client), ...(naOf(v?.na) ? { na: naOf(v?.na) } : {}) };
  return { checklistVersion: nat(d.checklistVersion) ?? CHECKLIST_VERSION, editSeq: nat(d.editSeq) ?? 0, items };
}
export function useLiveQualityCurrent(pid: string | null, enabled: boolean): LiveQualityQuery {
  const [nonce, setNonce] = useState(0);
  const on = !!pid && enabled;
  const refetch = useCallback(() => setNonce((n) => n + 1), []);
  if (BACKEND_AWS) { // eslint-disable-next-line react-hooks/rules-of-hooks
    const a = useApiQuery<QualityCurrent | null>(on ? `qc:${pid}:${nonce}` : null, async (api) => {
      const cur = ((await api.get<{ current?: Record<string, unknown> | null }>(`/projects/${encodeURIComponent(pid!)}/quality`)).body.current) ?? null;
      return cur ? qualityCurrentFrom(cur) : null;
    }, null, [`${pid}:quality`]);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useMemo(() => ({ current: a.data, loading: a.loading, error: a.error, refetch }), [a.data, a.loading, a.error, refetch]);
  }
  const q = useSnapshot<QualityCurrent | null>(on ? `qc:${pid}:${nonce}` : null, (next, fail) =>
    onSnapshot(doc(db, 'projects', pid!, 'quality', 'current'), (s) => {
      if (!s.exists()) return next(null);
      next(qualityCurrentFrom(s.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>));
    }, fail), null);
  return useMemo(() => ({ current: q.data, loading: q.loading, error: q.error, refetch }), [q.data, q.loading, q.error, refetch]);
}

/** View が読む形（項目 id → QualityCheck）にする */
export function checksOf(items: QualityItems | undefined): Record<string, QualityCheck> {
  const out: Record<string, QualityCheck> = {};
  for (const [id, m] of Object.entries(items ?? {})) {
    out[id] = {
      afroAt: m.afro?.at, afroBy: m.afro?.name, clientAt: m.client?.at, clientBy: m.client?.proxy ? proxyMarkLabel(m.client.name) : m.client?.name,
      ...(m.na ? { na: { reason: m.na.reason, by: m.na.name ?? '', at: m.na.at ?? '' } } : {}),
    };
  }
  return out;
}

/**
 * 完了の確認用ハッシュ（ST-14。サーバーと同じ式で、今見ているチェックから作る。計算の本体は ../quality の completeHashFor＝単体テストで固定）。
 * 版が登録簿に無い・全項目が（対象外か両側済み）でない・時刻が読めない → null（完了を押せない。サーバーも拒否する）
 */
export function completeHashOf(pid: string, revision: number, cur: QualityCurrent | null): string | null {
  return completeHashFor(pid, revision, cur);
}
