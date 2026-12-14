import { Box } from '@mui/material';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { DesignPreviewView } from '@/features/design/DesignPreviewView';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { PORTAL_AI_TEXT } from '@/features/portal/PortalAiDesignSection';
import { clientDesignView } from '../design';
import { livePreviewModel, livePreviewTexts, previewProjectToRead, PREVIEW_NOT_FOUND } from '../portalDesign';
import { useLiveDesign } from '../repositories';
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
  const model = livePreviewModel({
    projectId: pid, params: { design: params.get('design'), screen: params.get('screen'), device: params.get('device') },
    cv, loading: q.loading, error: q.error,
  });

  // U-R0: 社内確認用の版（お客様の版の読み取りが拒否された）は「権限なし」ではなく「社内で確認中」
  if (q.versionDenied) return <Box sx={{ p: 2 }}><EmptyState title={PORTAL_AI_TEXT.internalReview} /></Box>;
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
    />
  );
}
