/** live の画面で、段階に応じて操作を出し分ける判定（表示の出し分け。権限・前提条件の実体はサーバー）。demo では使わない */

/** 診断を実行できる段階か（運用・改善）。それ以前の案件は公開前なので診断の対象がない */
export const canRunDiagnosisAt = (stage: string | undefined): boolean => stage === 'operation' || stage === 'improvement';

export const DIAGNOSIS_NOT_YET = '運用の段階に入ってから実行できます。';

/** 制作の完了を宣言できるか。サーバー（functions/src/build/transition.ts の declare）と同じく、デザインが承認済みのときだけ */
export const canDeclareBuild = (designStatus: unknown): boolean => designStatus === 'approved';

export const BUILD_DECLARE_NOT_YET = 'デザインの承認後に宣言できます。';

/** 診断の結果に AI の分析が含まれるか（AI のバッジを出す条件） */
export const hasAiAnalysis = (r: { ai?: unknown } | null | undefined): boolean => !!r?.ai;
