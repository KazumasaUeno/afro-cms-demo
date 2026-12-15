import { Button } from '@mui/material';
import { Rocket } from 'lucide-react';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useQualityDevBy } from '@/features/quality/useQualityDevBy';
import { SitePreviewButton } from '@/features/quality/SitePreviewButton';
import { RequestApprovalButton } from '@/features/portal/RequestApprovalButton';
import { workView } from '@/store/projectWork';
import { releaseState } from './releaseState';
import { ReleaseView } from './ReleaseView';

/**
 * リリース（公開）の画面（2026-11-18 ユーザー指示「リリース（公開）はリリース画面を表示」。以前はリリースの段階も品質チェックの画面を開いていた）。
 * 管理者画面 /release（見るだけ）・開発者画面 /dev/release（公開の承認の依頼・公開）。
 * 公開の予定日、公開までの条件（誰が何をするか）、制作中のサイトの確認、公開の操作を 1 画面にまとめる。判定は releaseState（品質チェックの画面と共通）。
 * 見た目は ReleaseView（live の LiveReleasePage と共通）
 */
export default function ReleasePage() {
  const { state, dispatch } = useDemo();
  const toast = useToast();
  const devBy = useQualityDevBy();
  const routes = useProjectRoutes();
  const project = currentProject(state);
  // 表示中の案件の制作データで判定する（制作データの案件とずれても別案件の値を出さない）
  const view = workView(state, project.id);
  const r = releaseState(view);
  const schedule = view.schedule;
  // reducer（launchSite）と同じ条件の canLaunch で先に確かめ、公開できなかったときに「公開しました」と出さない（0.46.1）
  const launch = () => {
    if (!r.canLaunch) {
      toast('公開の条件がそろっていないため、公開できませんでした', 'info');
      return;
    }
    dispatch({ type: 'launchSite', devBy });
    toast('サイトを公開しました。運用の段階へ進みます', 'success');
  };
  const notYet = r.ownerStage !== 'release' && !r.launched;

  const status = r.launched
    ? { tone: 'success' as const, text: '公開済み（運用の段階）' }
    : r.canLaunch ? { tone: 'primary' as const, text: '公開できます' }
    : notYet ? { tone: 'neutral' as const, text: 'リリースの段階の前' }
    : { tone: 'warning' as const, text: '公開の準備中' };

  return (
    <ReleaseView
      siteName={project.siteName}
      status={status}
      description={devBy
        ? '公開までの条件を確かめ、お客様に公開の承認を依頼して、承認されたらサイトを公開します。'
        : '公開までの条件と進み具合を確認します（管理者画面は見るだけ。公開の操作は開発者画面で行います）。'}
      actions={
        <>
          <SitePreviewButton />
          {/* 納品検収の後、お客様へ公開の承認を依頼する（2026-11-17。品質チェックの画面から移した） */}
          {r.clientCompleted && <RequestApprovalButton approvalKey="release" />}
          {devBy && r.canLaunch && (
            <Button variant="contained" startIcon={<Rocket size={16} />} onClick={launch}>サイトを公開して運用へ進む</Button>
          )}
        </>
      }
      deliveryDate={schedule?.deliveryDate ?? null}
      releaseDate={schedule?.releaseDate ?? null}
      conditions={r.conditions}
      detailTo={routes.detail(project.id)}
      qualityTo={routes.quality}
      notYet={notYet}
    />
  );
}
