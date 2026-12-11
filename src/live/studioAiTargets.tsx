import { useCallback, useRef, useState, type ReactNode } from 'react';
import type { SitemapVariant } from '@/types';
import { useToast } from '@/hooks/useToast';
import { isStudioAiPageKey, studioDefaultOn, studioTargetOn } from '@/shared/ai/studioAiPage';
import { StudioAiTargetToggle } from '@/features/studioAi/StudioAiTargetToggle';
import { saveTargetsInput, studioAiCallError, studioAiTargetAccess, studioAiTargetChange } from '@/features/studioAi/studioAiUi';
import { saveStudioAiTargets, useStudioAiStatus, useStudioAiTargets } from './studioAiApi';

/**
 * サイトマップの編集画面（live）の「デザインを作る」の印（U6。A1: サイトマップの承認の外）。
 * 書き込みは saveStudioAiTargets だけ。サイトマップの保存（setSitemap・sitemapSig・saveSitemapEdits・useLiveSitemapActions）を **通さない**
 * ＝印を切り替えてもサイトマップの版・contentHash・承認の状態は変わらない（H3。tests/unit/studioAiUi.test.mjs が import を検査する）。
 * 出す・編集できるかは getStudioAiStatus の応答（フラグ・許可リスト・権限）と役割で決める（表示の出し分けだけ。正はサーバー）
 */
export function useStudioAiTargetToggle(args: {
  projectId: string; role: string; affiliation?: 'internal' | 'partner'; archived: boolean;
}): ((variant: SitemapVariant, nodeId: string, kind: string) => ReactNode) | undefined {
  const { projectId, role, affiliation, archived } = args;
  const toast = useToast();
  const wanted = role === 'admin' || role === 'developer';
  const { status } = useStudioAiStatus(projectId, wanted);
  const targets = useStudioAiTargets(projectId, wanted && status.enabled);
  const access = studioAiTargetAccess({ role, ...(affiliation ? { affiliation } : {}), archived, enabled: status.enabled, canEditTargets: status.canEditTargets });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seq = targets.data.seq;
  const overrides = targets.data.overrides;
  const loading = targets.loading;
  const failed = !!targets.error;

  const change = useCallback(async (kind: string, nodeId: string, next: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await saveStudioAiTargets(saveTargetsInput(projectId, seq, [studioAiTargetChange(kind, nodeId, next)]));
      toast(next ? 'このページのデザインを作る対象にしました' : 'このページをデザインを作る対象から外しました');
    } catch (e) {
      toast(studioAiCallError(e), 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [projectId, seq, toast]);

  if (access === 'hidden' || failed) return undefined;
  return (variant, nodeId, kind) => {
    // 印は改善後（After）のページだけ（ページの鍵は改善後ノードの id）
    if (variant !== 'after' || !isStudioAiPageKey(nodeId)) return null;
    const on = studioTargetOn(kind, nodeId, overrides);
    return (
      <StudioAiTargetToggle
        access={access} on={on} isDefault={on === studioDefaultOn(kind)} busy={busy || loading} archived={archived}
        onChange={(next) => { void change(kind, nodeId, next); }}
      />
    );
  };
}
