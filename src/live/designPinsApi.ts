import { useMemo } from 'react';
import { collection, getDocs, limit, onSnapshot, orderBy, query, where, type CollectionReference } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, db, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import { useSnapshot } from './useSnapshot';
import type { PinCallInput } from '@/shared/ai/designPins';
import type { DesignPinsPort, PinLocationQuery } from '@/features/studioAi/pins/pinPort';
import { pinAuthorKeyOf, pinCtxRevision, pinReadLimit, pinStatsFromDocs, pinViewsFromDocs, previousRevisions, type PinStats } from '@/features/studioAi/pins/pinDocs';
import { BACKEND_AWS } from '@/aws/config';
import { getApiClient } from '@/aws/auth/apiHolder';
import { createAwsPinsPort, pinStatsFromAws } from '@/aws/data/pins';
import { useApiQuery } from '@/aws/data/useApiQuery';
import type { PinView } from '@/features/studioAi/pins/pinGeometry';

/**
 * ピンの live 側の入り口（IMPL_PLAN_STUDIO_IMAGES_PINS U10。DATA §6.4・§6.5）。DesignPinsPort（U9）の実体。
 * 読み取り: Q1 作業中（designPins）・Q2 版（designVersions/r{N}/designPins）・Q3 前の版（旧版ごとの Q2・新しい 10 版まで・社内だけ）＝1 回の getDocs（Listener は張らない。変更の後に画面が読み直す）／
 * Q4 designPinStats（≤60 文書を 1 本購読）。書き込みは callable designPin だけ（Rules はクライアントの書き込みを全拒否）。
 * 作成の requestId は画面部品（PinWorkspace）が下書きごとに 1 つ発行して渡す（同じ下書きの再送は同じ値＝サーバーの冪等）。ここは入力をそのまま送る（余分なキーを足さない）
 */
const CALL_TIMEOUT_MS = 60_000;

let fnsInstance: Functions | null = null;
function fns(): Functions {
  if (!fnsInstance) {
    fnsInstance = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fnsInstance, '127.0.0.1', 5001);
  }
  return fnsInstance;
}

const pinsRef = (pid: string, ctx: string): CollectionReference | null => {
  if (ctx === 'work') return collection(db, 'projects', pid, 'designPins');
  const rev = pinCtxRevision(ctx);
  return rev === null ? null : collection(db, 'projects', pid, 'designVersions', `r${rev}`, 'designPins');
};

async function readPins(pid: string, ctx: string, q: Omit<PinLocationQuery, 'ctx'>, authorKey: string | null): Promise<PinView[]> {
  const ref = pinsRef(pid, ctx);
  if (!ref) return [];
  const snap = await getDocs(query(ref, where('pageKey', '==', q.pageKey), where('variant', '==', q.variant), where('device', '==', q.device), orderBy('createdAt', 'asc'), limit(pinReadLimit(ctx))));
  const { pins, skipped } = pinViewsFromDocs(snap.docs.map((d) => ({ id: d.id, data: d.data() })), ctx, authorKey);
  // 置き場と合わない・形が壊れた文書は出さない（件数だけ。本文・座標は出さない。DATA §8 I-4）
  if (skipped > 0) console.warn('design.pin.skipped', { ctx, count: skipped });
  return pins;
}

/** previousUpTo: 「前の版のピン」を読む最新の版の番号（作業中なら今の版 summary.revision・版を見ているならその 1 つ前）。null なら前の版は無い */
export function createDesignPinsPort(a: { projectId: string; uid: string; previousUpTo: number | null }): DesignPinsPort {
  if (BACKEND_AWS) return createAwsPinsPort(getApiClient, a);
  let keyP: Promise<string> | null = null;
  const myKey = () => (keyP ??= pinAuthorKeyOf(a.projectId, a.uid));
  return {
    async list(q) {
      return readPins(a.projectId, q.ctx, q, await myKey());
    },
    async listPrevious(q) {
      const k = await myKey();
      const lists = await Promise.all(previousRevisions(a.previousUpTo).map((n) => readPins(a.projectId, `r${n}`, q, k).catch(() => [] as PinView[])));
      return lists.flat();
    },
    async call(input: PinCallInput) {
      await httpsCallable<PinCallInput, unknown>(fns(), 'designPin', { timeout: CALL_TIMEOUT_MS })(input);
    },
  };
}

/** 画面部品に渡す port（案件・人・前の版の範囲が変わったら作り直す） */
export function useDesignPinsPort(projectId: string, uid: string, previousUpTo: number | null): DesignPinsPort {
  return useMemo(() => createDesignPinsPort({ projectId, uid, previousUpTo }), [projectId, uid, previousUpTo]);
}

const NO_STATS = { total: { open: 0, openClient: 0 } as PinStats, byPage: {} as Record<string, PinStats>, bad: 0 };

/** Q4: 未解決の件数（designPinStats 全文書を 1 本購読。社内だけ読める＝お客様は enabled=false で張らない）。読めない・失敗は件数なし（ピンの画面は別に出る） */
export function usePinStats(projectId: string, enabled: boolean) {
  if (BACKEND_AWS) return useAwsPinStats(projectId, enabled); // eslint-disable-line react-hooks/rules-of-hooks
  const q = useSnapshot<typeof NO_STATS>(enabled ? `pst:${projectId}` : null, (next, fail) =>
    onSnapshot(collection(db, 'projects', projectId, 'designPinStats'), (s) => {
      const r = pinStatsFromDocs(s.docs.map((d) => ({ id: d.id, data: d.data() })));
      if (r.bad > 0) console.error('design.invariant', { what: 'designPinStats', count: r.bad });
      next(r);
    }, fail), NO_STATS);
  return useMemo(() => ({ stats: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}

function useAwsPinStats(projectId: string, enabled: boolean) {
  const q = useApiQuery<typeof NO_STATS>(enabled ? `pst:${projectId}` : null, async (a) => pinStatsFromAws(await a.listAll<Record<string, unknown>>(`/projects/${encodeURIComponent(projectId)}/pins`)), NO_STATS, [`${projectId}:pins`]);
  return useMemo(() => ({ stats: q.data, loading: q.loading, error: q.error }), [q.data, q.loading, q.error]);
}
