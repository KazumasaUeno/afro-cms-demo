/**
 * ライブ提案の画面が使う通信口（Port）の型（PRESENT_LIVE_PLAN §3・§8 U6）。
 * 実装は 2 つ: presentApi.ts（callable + Firestore。U5 が配線を合わせる唯一の場所）と mockPresentPort.ts（画面の開発・テスト用）。
 * - 書き込みはすべて callable（presentRuns/** はクライアントから書けない。§7 Authz）
 * - 失敗は例外で返す（HttpsError の details.code が正。画面は presentErrorFrom で種別のコードにする）
 * - 時刻は epoch ミリ秒（契約と同じ。Timestamp の変換は実装の中）
 */
import type {
  DeletePresentRunInput,
  DeletePresentRunOutput,
  PresentMobileDoc,
  PresentPhotoMeta,
  PresentRunDoc,
  PresentUsageDoc,
  PresentVariantDoc,
  PresentVariantIndex,
  RetryPresentStageInput,
  RetryPresentStageOutput,
  SetPresentAvatarInput,
  SetPresentAvatarOutput,
  SetPresentPhotoInput,
  SetPresentPhotoOutput,
  StartPresentRunInput,
  StartPresentRunOutput,
  SubmitPresentHearingInput,
  SubmitPresentHearingOutput,
} from '@/shared/ai/presentContract';

/** avatar（AI アバターの紐づけ）は PresentRunDoc.avatar が正（契約側。読む側は avatarIdOf を通す） */
export interface PresentRunView extends PresentRunDoc {
  id: string;
  /** 0.66.0: 画面が読み込んだ写真の画像（slot → data URL。Firestore には無い。LivePresentPage が足す＝afterPartsOf が読む） */
  photoSrcs?: ReadonlyMap<number, string>;
}

export type Unsub = () => void;

export interface PresentLivePort {
  start(input: StartPresentRunInput): Promise<StartPresentRunOutput>;
  submitHearing(input: SubmitPresentHearingInput): Promise<SubmitPresentHearingOutput>;
  retry(input: RetryPresentStageInput): Promise<RetryPresentStageOutput>;
  remove(input: DeletePresentRunInput): Promise<DeletePresentRunOutput>;
  /** run に AI アバターを紐づける・解除する（作った管理者だけ。形式はサーバでも検査する） */
  setPresentAvatar(input: SetPresentAvatarInput): Promise<SetPresentAvatarOutput>;
  /** 0.66.0 自由設計の写真を置く・消す（data null = 削除。メタだけの更新はできない＝種類・使い方を変えたら画像ごと送り直す） */
  setPhoto(input: SetPresentPhotoInput): Promise<SetPresentPhotoOutput>;
  /** 0.66.0 run.photos の画像（slot → data URL。読めない・先頭のバイトが png/jpeg/webp でない slot は入れない） */
  loadPhotos(runId: string, photos: readonly PresentPhotoMeta[]): Promise<Map<number, string>>;
  /** run の購読（無い・読めない＝null） */
  watchRun(runId: string, next: (run: PresentRunView | null) => void, fail: (e: unknown) => void): Unsub;
  /**
   * 3 案の購読（まだ作られていない案は配列に入らない）。0.66.0: 2 つ目の引数はスマホ案（presentVariants/m{i}。brief.device が both のときだけ。番号の順）。
   * PC 案の配列にスマホ案は混ぜない（splitVariantDocs）
   */
  watchVariants(runId: string, next: (variants: PresentVariantDoc[], mobiles: PresentMobileDoc[]) => void, fail: (e: unknown) => void): Unsub;
  /** 月の使用量の購読（AC11。presentUsage/{yyyymm}。無ければ null） */
  watchMonthUsage(monthKey: string, next: (usage: PresentUsageDoc | null) => void, fail: (e: unknown) => void): Unsub;
  /** 安全化 + CSP 済みの Before HTML（塊をつないだもの。無ければ null = outline カード） */
  loadBefore(runId: string): Promise<string | null>;
  /** スクリーンショットのバイト（塊をつないだもの。無ければ null。画面が先頭のバイトを確かめてから表示する） */
  loadScreenshot(runId: string, index: PresentVariantIndex, chunks: number, device?: 'desktop' | 'mobile'): Promise<Uint8Array | null>;
  /**
   * 自分の run（新しい順 1 ページ PRESENT_RECENT_PAGE 件）。after = 前のページの最後の createdAt（無ければ先頭から）。
   * 期限なしで全部残す（0.68.0）ので件数で切らず、続きは「もっと見る」で読む。削除中の除外・並べ替えは画面の recentRuns
   */
  listRecent(uid: string, after?: number | null): Promise<PresentRunView[]>;
}
