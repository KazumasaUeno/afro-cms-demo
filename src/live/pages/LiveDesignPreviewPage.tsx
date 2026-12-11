import { Box } from '@mui/material';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { DesignPreviewView } from '@/features/design/DesignPreviewView';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { clientDesignView } from '../design';
import { livePreviewModel, livePreviewTexts, previewProjectToRead, PREVIEW_NOT_FOUND } from '../portalDesign';
import { useLiveDesign, useLiveDesignPinBinding } from '../repositories';
import { useLiveSession } from '../session';
import { EmptyState, LoadError } from './shared';

/**
 * デザイン案の全画面プレビュー（live。LIVE_DESIGN_IMPL_PLAN U4・PLAN §15 P-4・AC-04・DS-9）。ログインが要る（ルートは LiveShell の中＝INT）。
 * 描くのは版文書（designVersions/r{N}）だけ（useLiveDesign の version。demo の useDesignContext・sitemapFor・P1_PRESET を通らない）。
 * お客様は自分の案件の依頼中・承認済み（調整中は前回承認）の版だけ。?project= が他案件・不正・権限なし・版なしは、どれも同じ「見つからない」（案件名を出さない＝DT-04）。
 * 表示だけで、選択・承認は記録しない（承認は元の画面で）。mode=site は live の対象外（読まない）
 */
export default function LiveDesignPreviewPage() {
  const [params, setParams] = useSearchParams();
  const { account } = useLiveSession();
  const pid = previewProjectToRead(account.role, account.projectId, params.get('project'));
  const q = useLiveDesign(pid);
  const cv = useMemo(() => clientDesignView(q.summary, q.version), [q.summary, q.version]);
  const reducedMotion = useReducedMotion();
  const [designParam, screenParam, deviceParam] = [params.get('design'), params.get('screen'), params.get('device')];
  // ctx・meta の参照を保つ（Preview は props の同一性で描き直しを決める。ピンの購読で毎回作り直すと見本が点滅する）
  const model = useMemo(() => livePreviewModel({
    projectId: pid, params: { design: designParam, screen: screenParam, device: deviceParam },
    cv, loading: q.loading, error: q.error,
  }), [pid, designParam, screenParam, deviceParam, cv, q.loading, q.error]);
  // ピンメモ。購読する案件は previewProjectToRead の pid だけ（URL の値を直接使わない＝MUST-V1）。権限なしはピン区画を出さない。
  // 新しい版が依頼されると summary が変わり、版（見本）もピンも自動で切り替わる。書きかけは PinLayer が持ち、「版が変わりました」を出す（OP-7）
  const pinQ = useLiveDesignPinBinding(pid, { summary: q.summary, shownRevision: q.version?.revision ?? null, archived: false });

  if (model.kind === 'loading') return <RouteLoader label="デザイン案" />;
  if (model.kind === 'error') return <Box sx={{ p: 2 }}><LoadError what="デザイン案" /></Box>;
  if (model.kind === 'notFound') return <Box sx={{ p: 2 }}><EmptyState title={PREVIEW_NOT_FOUND.title} body={PREVIEW_NOT_FOUND.body} /></Box>;

  const t = livePreviewTexts(model);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };
  return (
    <DesignPreviewView
      variant={model.variant}
      ctx={model.ctx}
      meta={model.meta}
      reducedMotion={reducedMotion}
      screen={model.screen}
      device={model.device}
      siteName={t.siteName}
      subject={t.subject}
      note={t.note}
      title={t.title}
      frameLabel={t.frameLabel}
      onScreen={(n) => set('screen', String(n))}
      onDevice={(d) => set('device', d)}
      pins={pinQ.binding}
      pinsSeenKey={pinQ.seenKey}
      onPinsRetry={pinQ.retry}
      onPinsReload={pinQ.reload}
    />
  );
}
