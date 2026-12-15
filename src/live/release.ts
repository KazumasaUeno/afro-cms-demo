// live のリリース画面（読み取り専用）の表示用の判定。純粋な関数（画面は live/pages/LiveReleasePage.tsx → features/release/ReleaseView.tsx。demo と同じ部品）。
// live はリリース段（公開の承認）を飛ばす（releaseSkipped。納品検収の完了で運用の段階へ進む）ので、公開の操作・承認の依頼は持たない。

export interface LiveReleaseInput {
  /** 案件の段階（build・quality・operation・improvement ほか） */
  stage: string;
  buildStatus: 'declared' | 'requested' | 'approved' | null;
  stagingUrl?: string;
  qualityStatus: 'draft' | 'requested' | 'completed' | null;
  qualityCompletedAt?: string;
}

export interface LiveReleaseCondition { label: string; done: boolean; at?: string; todo: string }

export interface LiveReleaseView {
  status: { tone: 'success' | 'primary' | 'neutral' | 'warning'; text: string };
  launched: boolean;
  /** リリースの段階の前（制作より前）。demo と同じ段階前の説明文を出す */
  notYet: boolean;
  conditions: LiveReleaseCondition[];
  stagingUrl: string | null;
}

export const LIVE_RELEASE_NOTE = '公開の承認はありません（納品検収のあと運用へ）';
/** live の段階前の説明（live は納品検収の完了で運用へ進む。demo の「公開の準備に進みます」は使わない） */
export const LIVE_RELEASE_NOT_YET_TEXT = 'この案件はまだ制作の段階ではありません。制作の完了とお客様の納品検収が終わると運用へ進みます。';
export const LIVE_RELEASE_DESCRIPTION = '公開までの条件と進み具合を確認します（この画面は見るだけです）。';

export function liveReleaseView(i: LiveReleaseInput): LiveReleaseView {
  const launched = i.stage === 'operation' || i.stage === 'improvement';
  const conditions: LiveReleaseCondition[] = [
    { label: '制作の完了（お客様の承認）', done: i.buildStatus === 'approved' || launched, todo: '制作の完了をお客様が承認する' },
    { label: 'お客様の納品検収（品質チェックの完了）', done: i.qualityStatus === 'completed' || launched, at: i.qualityCompletedAt, todo: 'お客様がポータルの品質確認で「完了する」を押す' },
  ];
  const allDone = conditions.every((c) => c.done);
  const notYet = !launched && !allDone && i.stage !== 'build' && i.stage !== 'quality';
  const status: LiveReleaseView['status'] = launched
    ? { tone: 'success', text: i.stage === 'improvement' ? '公開済み（改善の段階）' : '公開済み（運用中）' }
    : allDone ? { tone: 'primary', text: '運用へ進めます' }
    : notYet ? { tone: 'neutral', text: 'リリースの段階の前' }
    : { tone: 'warning', text: '公開の準備中' };
  return { status, launched, notYet, conditions, stagingUrl: i.stagingUrl ?? null };
}
