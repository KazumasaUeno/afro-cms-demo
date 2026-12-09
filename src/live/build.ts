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

/** staging URL の形（サーバーと同じ判定: https・ホスト必須・2,048 字以内・制御文字と空白と認証情報なし）。表示用の先回り（正はサーバー） */
export function isStagingUrl(v: unknown): v is string {
  // eslint-disable-next-line no-control-regex
  if (typeof v !== 'string' || v.length === 0 || v.length > 2048 || /[\u0000-\u001F\u007F\s]/.test(v)) return false;
  const m = /^https:\/\/([^/?#]+)/.exec(v);
  return m !== null && !m[1].includes('@');
}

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
