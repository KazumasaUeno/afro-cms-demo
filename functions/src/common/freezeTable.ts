/**
 * 移行の書き込み停止（F-2）の分類表。functions の export（デプロイされる関数名）をすべてここに書く。
 * 正: docs/apps/afro-cms/aws-migration/PLAN_FIREBASE_PREP.md §9.4・migration-runbook.md §9。
 *
 * - callable:read  … 何も書かない（停止中も通す。D-26 読み取り専用の表示を壊さない）
 * - callable:write … データ・Auth・Storage・Queue のどれかへ書く（停止中は HttpsError 'unavailable'・details.reason 'migration'）
 * - task           … onTaskDispatched の worker。停止中は新しい作業を始めず例外にする（freeze.ts の説明）
 * - schedule       … onSchedule。停止中は何もしない（ログだけ。次の周期で拾う）
 * - trigger        … Firestore のイベント。停止中は例外にして再試行させる（freeze.ts の説明）
 *
 * 新しい関数を足したら、この表に 1 行足す（足さないとモジュールの読み込みで落ち、tests/unit/migrationFreeze.test.mjs も落ちる）。
 * 迷ったら write（読むだけだと確かめられるときだけ read）。
 */
export type FreezeClass = 'callable:read' | 'callable:write' | 'task' | 'schedule' | 'trigger';

export const FREEZE_CLASSES: Readonly<Record<string, FreezeClass>> = Object.freeze({
  // --- index.ts（招待）
  provisionInvitee: 'callable:write', // Auth ユーザーを作り invites を更新する
  onInviteRevoked: 'trigger', // Auth ユーザーを消す
  // --- ai/（要件定義・サイトマップ・デザイン文言の AI 下書き）
  requestRequirementsDraft: 'callable:write', // 上限の加算・lease・Queue 投入
  saveAiDraftEdits: 'callable:write',
  generateRequirementsDraftTask: 'task',
  requestSitemapDraft: 'callable:write',
  generateSitemapDraftTask: 'task',
  requestDesignCopy: 'callable:write',
  generateDesignCopyTask: 'task',
  purgeAiDraftOutputs: 'schedule', // 生出力の期限削除＋スタジオ run の片付け（どちらも書く）
  // --- build/・quality/
  transitionBuild: 'callable:write',
  checkQuality: 'callable:write', // 検査結果を保存する
  setQualityNa: 'callable:write',
  transitionQuality: 'callable:write',
  // --- cms/
  saveCmsPage: 'callable:write',
  transitionCmsPage: 'callable:write',
  finalizeCmsAsset: 'callable:write',
  deleteCmsAsset: 'callable:write',
  setPublishTarget: 'callable:write',
  retryPublish: 'callable:write',
  runCmsTickNow: 'callable:write',
  deliverCmsPublishTask: 'task',
  cmsTick: 'schedule',
  // --- design/
  saveDesignAnswers: 'callable:write',
  saveDesignMemo: 'callable:write', // 今は全入力を拒否するだけ（memo-readonly）。再び書く実装に戻っても漏れないよう write にしておく
  designPin: 'callable:write',
  submitDesign: 'callable:write',
  submitStudioDesign: 'callable:write',
  transitionDesign: 'callable:write',
  designRefine: 'callable:write',
  submitDesignRefine: 'callable:write',
  transitionDesignRefine: 'callable:write',
  // --- sitemap/
  saveSitemapEdits: 'callable:write',
  submitSitemap: 'callable:write',
  // --- diagnosis/
  requestDiagnosis: 'callable:write',
  shareDiagnosis: 'callable:write',
  createFollowUpProject: 'callable:write',
  diagnoseSiteTask: 'task',
  // --- present/
  startPresentRun: 'callable:write',
  submitPresentHearing: 'callable:write',
  retryPresentStage: 'callable:write',
  deletePresentRun: 'callable:write',
  setPresentAvatar: 'callable:write',
  setPresentPhoto: 'callable:write',
  presentRunTask: 'task',
  // --- studioAi/
  getStudioAiStatus: 'callable:read', // 読むだけ（transaction は読み取りのみ。handlers.ts handleGetStatus）
  saveStudioAiTargets: 'callable:write',
  startStudioAiRun: 'callable:write',
  deleteStudioAiPage: 'callable:write',
  resetStudioAiStyle: 'callable:write',
  purgeStudioAiProject: 'callable:write',
  studioAiTask: 'task',
});
