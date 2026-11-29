import { useNavigate } from 'react-router-dom';
import { BuildFlowNav } from '@/components/layout/BuildFlowNav';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { DesignRequirementsView } from './DesignRequirementsView';

/**
 * デザイン要件定義（demo の入れ物。画面は DesignRequirementsView。LIVE_DESIGN U3a）。
 * 管理者画面 /ai-studio/design/requirements・開発者画面 /dev/design/requirements。0.28.0。2026-11-12 ユーザー決定。
 * サイトマップの承認の後、デザイン案（3 案 × 2 画面。2026-11-19 ユーザー指示）を作る前に、デザイン・ブランドの 6 問を聞く。必須（A）の質問がそろうとデザインスタジオで 3 案を出す。
 * 入力は自動で保存される（store が localStorage へ書く）。デザインの採用・承認の後は閲覧だけ（reducer も受け付けない）
 */
export default function DesignRequirementsPage() {
  const { state, dispatch, flush } = useDemo();
  const { design: designRoute, detail: detailRoute } = useProjectRoutes();
  const navigate = useNavigate();
  const answers = state.design.answers ?? {};
  const meta = state.design.answerMeta ?? {};

  return (
    <DesignRequirementsView
      answers={answers}
      meta={meta}
      editable={!state.design.approvedAt}
      sitemapApproved={!!state.sitemap.approvedAt}
      backTo={detailRoute(currentProject(state).id)}
      nav={<BuildFlowNav />}
      onChange={(id, v) => dispatch({ type: 'setDesignAnswer', questionId: id, value: v })}
      save={{ snapshot: JSON.stringify(answers), meta, saveNow: () => Promise.resolve(flush()) }}
      onOpenStudio={() => navigate(designRoute)}
    />
  );
}
