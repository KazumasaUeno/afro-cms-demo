/**
 * live の制作の完了（transitionBuild。LIVE_STAGES_5_8_DATA §2.1・§3.1・§5.1）の入力を作る純関数。React・Firebase の実体を import しない。
 * 権限・状態・照合の正は callable の TX（ここは送るキーを絞るだけ）。side・actorRole・proxy・actor* はサーバーが決めるので入力に入れない（X03）
 */
export type BuildAction = 'declare' | 'updateUrl' | 'submit' | 'withdraw' | 'approve' | 'proxyApprove' | 'reopen';

export interface TransitionBuildInput {
  projectId: string;
  action: BuildAction;
  revision?: number;
  stagingUrl?: string;
  note?: string;
}

/** staging URL の形（サーバーと同じ判定。正は src/shared/stage58/url.ts）。表示用の先回り（正はサーバー） */
export { isStagingUrl } from '@/shared/stage58/url';

/** 宣言・URL の変更 */
export const buildUrlInput = (projectId: string, action: 'declare' | 'updateUrl', stagingUrl: string): TransitionBuildInput => ({ projectId, action, stagingUrl });
/** 承認依頼 */
export const buildSubmitInput = (projectId: string): TransitionBuildInput => ({ projectId, action: 'submit' });
/** 取り下げ・やり直し（理由は必須） */
export const buildReasonInput = (projectId: string, action: 'withdraw' | 'reopen', note: string): TransitionBuildInput => ({ projectId, action, note });
/** 承認（お客様本人）／代理承認（admin。note 必須）。見た版（revision）と見た URL を送る */
export function buildApproveInput(projectId: string, shown: { revision: number; stagingUrl: string }, proxyNote: string | null): TransitionBuildInput {
  return {
    projectId, action: proxyNote === null ? 'approve' : 'proxyApprove', revision: shown.revision, stagingUrl: shown.stagingUrl,
    ...(proxyNote === null ? {} : { note: proxyNote }),
  };
}

/** 見出しの下の案内。開発者・管理者には操作の説明、お客様には確認・承認の説明だけ（お客様に開発者向けの手順を見せない） */
export const buildLead = (afro: boolean): string => (afro
  ? '全ページができあがったら、確認用（staging）の URL を登録してお客様に承認を依頼します。'
  : '制作が終わると、確認用のサイトでお客様に仕上がりを確かめていただき、承認をお願いします。');
