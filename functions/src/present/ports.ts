/**
 * ライブ営業プレゼンの出口（Port）の型（PRESENT_LIVE_PLAN §3・§5・§8 U1）。実装は U2（site）・U3（claude / stitch）・U4（cost）・U5（tasks・mock）。
 * worker（U5 task.ts）はこの型だけに依存し、本物と mock（PRESENT_AI_MODE=mock）を差し替える。
 * 共通の約束:
 * - 例外を外へ投げない。失敗は種別のコード（PresentErrorCode）と HTTP 状態だけで返す（外部のエラー文・本文・キーを返さない・ログに出さない。§7 SEC-M6）
 * - AI の呼び出しは必ず Ledger.reserve が ok を返してから（AC10）。sent は「外部へ送ったか」: true の失敗は最悪値で計上、false は予約を戻す
 * - 時刻・ID は注入する（テストで固定するため）
 */
import type {
  PresentAnswers,
  PresentArtVariant,
  PresentBeforeImage,
  PresentBrief,
  PresentCheck,
  PresentDesignPickDoc,
  PresentErrorCode,
  PresentFontKind,
  PresentImageMime,
  PresentImageSummary,
  PresentOutline,
  PresentPersona,
  PresentSiteStyle,
  PresentTaskPayload,
  PresentVariantIndex,
  PresentSiteType,
} from '../ai/shared/presentContract';
import type { SiteStyleStatus } from './siteStyle';
import type { TailwindConfigData } from './afterHtml';

// ---------------------------------------------------------------------------
// U2 サイト取得（SSRF 対策は functions/src/ai/site/* をそのまま使う。§7）
// ---------------------------------------------------------------------------

/** 0.66.0 自由設計（prompts.ts の PresentClientRequest と同じ形。ports は prompts を import しないのでここに置き、prompts が再利用する） */
export interface PresentClientRequest {
  freeDesign: string | null;
  photos: readonly { kind: unknown; usage: unknown }[];
}

export interface SiteSnapshot {
  /** リダイレクト後の最終ホスト（表示用。AI へは送らない） */
  finalHost: string;
  /** redactText 済みの outline（Claude へ送るのはこれだけ） */
  outline: PresentOutline;
  /** 安全化 + CSP meta 済みの Before HTML（1.5 MB を超えたら null = outline カード） */
  beforeHtml: string | null;
  /** 0.58.0: Before の画像の目録（beforeHtml の <img data-pid> と同じ ID。beforeHtml が null なら null） */
  beforeImages?: PresentBeforeImage[] | null;
  /** 0.59.0: 今のサイトの色と書体の種類（siteStyle.ts の extractSiteStyle。取れなければ null。値だけで CSS の断片は持たない） */
  siteStyle?: PresentSiteStyle | null;
  /** 0.59.0: siteStyle の抽出の状態（ok / partial / empty / error。ログ用。色の値は持たない。無ければ request.ts のログは none） */
  siteStyleStatus?: SiteStyleStatus;
  /** 取得したバイト数（ページ + CSS）と所要時間 */
  bytes: number;
  cssFiles: number;
  elapsedMs: number;
}

export type SiteSnapshotResult = { ok: true; snapshot: SiteSnapshot } | { ok: false; code: Extract<PresentErrorCode, `url-${string}`>; elapsedMs: number };

/** 0.63.0: snapshot の任意の指定（images: false = 画像を取らない。既定 true） */
export interface SiteSnapshotOptions {
  images?: boolean;
  /** 方式C（angles）だけ true: バッジ・図版は写真にしない・ロゴの明るさを測る。既定 false = main と同じ画像の役割 */
  strictImages?: boolean;
}

export interface SiteFetcher {
  /** URL を取得して Before と outline を作る。全体の締め切りは PRESENT_TIMEOUTS.siteFetchMs（ページ + CSS ≤cssFiles（別ホスト・@import 1 段を含む）+ 画像を並行。Before は外部を読まない自己完結の HTML） */
  snapshot(url: string, opts?: SiteSnapshotOptions): Promise<SiteSnapshotResult>;
}

// ---------------------------------------------------------------------------
// U3 Claude（要件整理・気づき・チェック）
// ---------------------------------------------------------------------------

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Claude 呼び出しの結果。value は schema 検査済み（検査で落ちたら ok:false・sent:true） */
export type ClaudeResult<T> =
  | { ok: true; value: T; usage: AiUsage; costMicroUsd: number; durationMs: number }
  | { ok: false; code: 'brief-failed' | 'check-failed' | 'art-failed' | 'art-too-large' | 'ai-timeout'; sent: boolean; httpStatus: number | null; durationMs: number };

/**
 * 0.61.0: アートディレクションへ渡す今のサイトの生の値（T が run から組む。整形・字数の切りは P の adapter の siteSummaryForArt）。
 * 色の hex・画像・URL・outline の本文は持たない（AC-7）
 */
export interface PresentArtSite {
  fontKind: PresentFontKind | null;
  /** run.siteStyle に色が 1 つでもあるか（hex は送らない） */
  hasSiteColors: boolean;
  /** redact 済みの outline.headings（adapter が 10 件 × 24 字に切る） */
  headings: string[];
  /** 画像の件数だけ（presentImageSummary） */
  images: PresentImageSummary | null;
}

/** 0.61.0: artDirection の入力 */
export interface PresentArtInput {
  brief: PresentBrief;
  persona: PresentPersona;
  site: PresentArtSite;
  /** selectDesignKnowledge の text（≤ PRESENT_ART_LIMITS.knowledgeChars） */
  knowledge: string;
  /** system ＋ message の字数の上限（予約の入力の上限。超えたら送らずに art-too-large・sent:false） */
  maxInputChars: number;
  /** 0.66.0: 自由設計（無い・null＝ART-001@1.2.0 と同じ文） */
  client?: PresentClientRequest | null;
}

/** 0.63.0: 新設の brief の入力（run.newSite の種類と redact 済みの追加情報だけ。参考サイトの情報は持たない） */
export interface PresentNewSiteBriefInput {
  siteType: PresentSiteType;
  info: string;
}

export interface ClaudeAdapter {
  /** ヒアリング回答（検査済み）と outline から要件整理 */
  /** 0.66.0 client: 自由設計（run.freeDesign・run.photos の種類と使い方）。無い・null＝今の文（BRF-001@1.1.0・BRF-NEW-001@1.0.0 と同じ） */
  brief(input: { outline: PresentOutline | null; answers: PresentAnswers; newSite?: PresentNewSiteBriefInput | null; client?: PresentClientRequest | null }): Promise<ClaudeResult<PresentBrief>>;
  /** 1 案の見える文字（≤ PRESENT_TEXT_LIMITS.checkVisibleChars）を brief と照らす */
  check(input: { brief: PresentBrief; visibleText: string; knownText: string }): Promise<ClaudeResult<PresentCheck>>;
  /** 予約の最悪値（円）を出すための上限（入力文字・出力トークン）。cost.ts が pricing.json で円にする */
  worstCase(call: 'brief' | 'check'): { inputTokens: number; outputTokens: number; model: string };
  /**
   * 0.61.0: 3 案分のアートディレクション（PRM-PRES-ART-001。ルール層で検査・補正済みの 3 件）。失敗コードは art-failed / art-too-large / ai-timeout。
   * 任意（無いアダプタでは呼ばない＝予約もしない。PLAN_0.61.0 §5.1 DECISION）
   */
  artDirection?(input: PresentArtInput): Promise<ClaudeResult<PresentArtVariant[]>>;
  /** 0.61.0: artDirection の予約の最悪値（artDirection と組で持つ） */
  artWorstCase?(): { inputTokens: number; outputTokens: number; model: string };
}

// ---------------------------------------------------------------------------
// U3 Stitch（1 案 = generate + poll + get_screen + 取得。予算 PRESENT_TIMEOUTS.stitchPerVariantMs）
// ---------------------------------------------------------------------------

export interface StitchInput {
  index: PresentVariantIndex;
  brief: PresentBrief;
  /** redact 済みの outline の一部（≤ PRESENT_TEXT_LIMITS.stitchOutlineChars） */
  outlineText: string;
  /** 0.58.0: 今のサイトの画像の件数だけ（S6。画像・alt・URL・寸法は持たない） */
  images?: PresentImageSummary;
  /** 0.59.0: run.siteStyle を isPresentSiteStyle で検査したもの（案1・案2 の色の行。案3 には使わない） */
  siteStyle?: PresentSiteStyle | null;
  /** 0.59.0: redact 済みの outline.headings（案1 の <current_sections>。prompts.ts が cleanText で 10 件 × 24 字に切る） */
  currentSections?: string[];
  /** 0.61.0: この案のアートディレクション（STC-001@1.4.0 の Art direction 節）。無い・null なら 1.3.0 と同じ指示文 */
  art?: PresentArtVariant | null;
  /** 0.63.0: 新設の run だけ（サイトの種類だけ。追加情報の原文は持たない）。無い・null＝リニューアルの指示文。siteStyle は参考サイトの色・書体の種類 */
  newSite?: { siteType: PresentSiteType } | null;
  /**
   * 1208 U4: run.designPick を isPresentDesignPickDoc で検査したもの（担当者が選んだ主の色・redact 済みのスタイルの補足）。
   * 無い・null＝選んでいない（P は brief.brandColor → siteStyle.primary の順。prompts.ts stitchVariantPalette）。styleNote は案1 だけ
   */
  design?: PresentDesignPickDoc | null;
  /**
   * 1208 回答の反映（STC-001@1.7.0）: run.answers を validateAnswers で検査し直したもの（チップの id だけを使う。自由記述は Stitch へ送らない）。
   * 無い・null＝1.6.0 の指示文（STC_ANSWER_DIRECTIVES=false のときも使わない）
   */
  answers?: PresentAnswers | null;
  /** スタジオ: 案件の型（style 文書）に固定した案3 の性格。あれば Mood の行はページの brief でなくこれで決める（AC-35）。無ければ brief から */
  persona?: PresentPersona | null;
  /** 0.66.0: generate の deviceType を固定する（スマホ案は 'MOBILE'）。無い＝brief.device から（stitchDeviceType） */
  deviceType?: 'MOBILE' | 'DESKTOP';
  /** 0.66.0: 自由設計（自由記述は <client_request>・写真は種類と使い方だけ <client_images>）。無い・null＝STC-001@1.7.0 と同じ文 */
  client?: PresentClientRequest | null;
  /**
   * 0.69.0: お客様の写真の画像そのもの（setPresentPhoto で presentParts/photo-{slot} に保存したもの。slot 順・最大 5 枚）。
   * 外部へ送るのは出口が image2html のときだけ（task.ts が StitchGenerator.sendsPhotoImages を見て読む。法務 AI-SCOPE: present-image2html）。Before の画像は含めない
   */
  photoImages?: PresentPhotoImage[];
  /**
   * 0.70.0: 今のサイトのロゴ・主な写真の画像そのもの（リニューアルだけ。run の Before HTML の data:image から取り出した最大 7 枚）。
   * image2html だけが読み、画像 AI・HTML AI の両方へ添付する（法務 AI-SCOPE: present-image2html。ユーザー決定 2026-12-16）。新設・他の出口には渡さない
   */
  siteImages?: PresentSiteImage[];
}

/** 今のサイトの画像 1 枚（id は Before の data-pid。HTML では data-i2h-photo="s{id}"） */
export interface PresentSiteImage {
  id: number;
  role: 'logo' | 'photo';
  w: number;
  h: number;
  mime: PresentImageMime;
  bytes: Uint8Array;
}

/** お客様の写真 1 枚（画像は検査済みの WebP。slot は presentPhotoImages / data-pimg の 9000+slot と同じ番号） */
export interface PresentPhotoImage {
  slot: number;
  kind: 'photo' | 'logo';
  usage: string;
  mime: 'image/webp';
  bytes: Uint8Array;
}

export interface StitchScreen {
  /** 安全化 + CSP meta 済み（300 KB 超なら null） */
  html: string | null;
  /** magic byte で確認済みの画像（取れなければ null） */
  screenshot: { mime: PresentImageMime; bytes: Uint8Array } | null;
  /** 見える文字（Claude チェックへ。≤4,000 字・redact 済み） */
  visibleText: string;
  /** 0.58.0: 生の HTML から sanitize の前に取った tailwind.config（検査済みのデータ。L1）。無ければ null */
  tailwindConfig?: TailwindConfigData | null;
}

export type StitchResult =
  | { ok: true; screen: StitchScreen; units: number; durationMs: number }
  | { ok: false; code: 'stitch-failed' | 'ai-timeout' | 'cap-stitch-month' | 'cap-run' | 'cap-month' | 'deleting' | 'not-found' | 'bad-state'; sent: boolean; httpStatus: number | null; units: number; durationMs: number };

export interface StitchGenerator {
  /**
   * 1 案を作る。Stitch へ 1 回呼ぶたび（generate・poll・list）に先に reserveUnit を呼び、ok でなければ呼ばずにそのコードで終える（AC10 の Stitch 単位）。
   * キー（STITCH_API_KEY）は https の stitch.googleapis.com にだけ付ける（§7 SEC-H2）
   */
  generate(input: StitchInput, hooks: { reserveUnit: (call: number) => Promise<ReserveResult> }): Promise<StitchResult>;
  /** 1 回の Stitch 呼び出しの最悪値（円。params PRESENT_STITCH_JPY_PER_SCREEN から） */
  worstJpyPerCall(): number;
  /** 0.69.0: true の出口だけ、task.ts がお客様の写真の画像（photoImages）を読んで渡す（image2html）。無い・false の出口には画像を渡さない */
  readonly sendsPhotoImages?: boolean;
}

// ---------------------------------------------------------------------------
// U4 費用の台帳（presentReservations・presentUsage。transaction で）
// ---------------------------------------------------------------------------

export interface ReserveRequest {
  runId: string;
  /** presentCallKey(taskKey, call)。同じ鍵の予約は二重にしない（使い回して reused:true） */
  callKey: string;
  worstJpy: number;
  stitchUnits: number;
  /** 予約の時刻（月の鍵 presentMonthKey をここで決め、予約に保存する） */
  nowMs: number;
}

/** bad-state = 同じ callKey の予約が既に閉じている（settled / charged。もう一度呼ぶと二重の支出） */
export type ReserveRefusal = 'cap-run' | 'cap-month' | 'cap-stitch-month' | 'not-found' | 'deleting' | 'bad-state';
export type ReserveResult = { ok: true; reused: boolean } | { ok: false; code: ReserveRefusal };

export interface Ledger {
  /**
   * 呼ぶ前の予約。run が無い（not-found）・state が deleting（deleting）なら必ず拒否し何も書かない（Plan Review R2 LOW (a)）。
   * 今回（spent + reserved + worst > PRESENT_CAPS.runJpy）→ cap-run、月の円 → cap-month、月の Stitch 単位 → cap-stitch-month
   */
  reserve(req: ReserveRequest): Promise<ReserveResult>;
  /** 実費で精算（予約の monthKey の月へ）。予約が無い・既に charged / settled なら何もしない（削除後に返金しない） */
  settle(req: { runId: string; callKey: string; actualJpy: number }): Promise<void>;
  /** 送信後の失敗・タイムアウト: 最悪値で計上 */
  chargeWorst(req: { runId: string; callKey: string }): Promise<void>;
  /** 送信前の失敗: 予約を戻す（文書を消す） */
  release(req: { runId: string; callKey: string }): Promise<void>;
  /** run の open の予約を全部最悪値で計上（削除・lease 切れ・sweep）。変えた件数を返す */
  chargeOpen(runId: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// U5 タスクの投入（Cloud Tasks。id は presentTaskKey の sha256）
// ---------------------------------------------------------------------------

export interface PresentTaskQueue {
  /** 'exists' = 同じ鍵のタスクが既にある（ALREADY_EXISTS。呼ぶ側が warn で鍵を出す。無音で握り潰さない） */
  enqueue(payload: PresentTaskPayload): Promise<'enqueued' | 'exists'>;
}

/** worker と callable が受け取る出口の束（本物と mock を差し替える） */
export interface PresentPorts {
  site: SiteFetcher;
  claude: ClaudeAdapter;
  stitch: StitchGenerator;
  ledger: Ledger;
  tasks: PresentTaskQueue;
  now: () => number;
  newToken: () => string;
}
