/**
 * アフロCMS デモ — ドメイン型。
 * Firebase 移行時はこの型をそのまま Firestore ドキュメントの形として使う想定
 * （日時は ISO 文字列で保持し、Timestamp への変換は repository 層で行う）。
 */

import type { StoredProposal } from './aiDraft';

export type ISODate = string;

/* ---------- 共通 ---------- */

/**
 * 案件の段階（2026-11-17 会議で 8 段階に。要件定義の後に「スケジュール」、品質管理・納品検収の後に「リリース（公開）」を足した。
 * 運用・改善は分けたまま＝会議で未決）
 */
export type Stage = 'hearing' | 'requirements' | 'schedule' | 'build' | 'quality' | 'release' | 'operation' | 'improvement';

/** お客様が承認する 4 つの節目（features/portal/portalSteps.ts。承認の依頼の記録に使うので型をここに置く。2026-11-17） */
/**
 * お客様の承認の節目。schedule・build・release は 2026-11-17 ユーザー指示「各段階で最後に承認（ヒアリングは要らない、リリースまで）」で追加。
 * 段階の最後の承認: 要件定義=requirements / スケジュール=schedule / 制作=build（sitemap・design は制作の途中）/ 品質管理・納品検収=quality / リリース=release
 */
export type ApprovalKey = 'requirements' | 'schedule' | 'sitemap' | 'design' | 'build' | 'quality' | 'release';

/**
 * 制作〜公開の日程（2026-11-17 会議。要件定義書の承認の後に開発担当者が入れる。入れるまで制作へ進めない）。
 * 日付は yyyy-mm-dd。buildDue <= deliveryDate <= releaseDate
 */
export interface ProjectSchedule {
  /** 制作（全ページの構築）の完了予定（任意） */
  buildDue?: ISODate;
  /** 納品予定日（品質管理・納品検収の終了日） */
  deliveryDate: ISODate;
  /** 公開予定日 */
  releaseDate: ISODate;
  note?: string;
  savedAt: ISODate;
  /** 保存した人の名前 */
  savedBy: string;
  /** お客様がスケジュールを承認した日時（2026-11-17）。無くてもサイトマップの承認があれば承認済みとして扱う（それより前の保存データ） */
  approvedAt?: ISODate;
  /**
   * 制作〜公開の WBS（作業ごとの開始・終了・担当。2026-11-17 ユーザー指示「作ってみて」）。
   * 無ければ 3 つの予定日から導く（data/schedule.ts の wbsOf。移行はしない・版は上げない）
   */
  wbs?: WbsItem[];
}

/** WBS の作業（2026-11-17。順番は固定: サイトマップ → デザイン → 全ページの構築 → 制作の完了の承認 → 品質チェック・納品検収 → 公開） */
export type WbsId = 'sitemap' | 'design' | 'build' | 'buildApproval' | 'quality' | 'release';

export interface WbsItem {
  id: WbsId;
  /** yyyy-mm-dd */
  start: string;
  /** yyyy-mm-dd（start 以降） */
  end: string;
  /** 担当者の名前（任意） */
  assignee?: string;
}

export interface Member {
  id: string;
  name: string;
  role: string;
  /** アバターの背景色（トークン外の識別色） */
  color: string;
  initials: string;
  /** ログインに使うメールアドレス（架空。開発者画面の権限の照合に使う） */
  email: string;
}

/* ---------- プロジェクト ---------- */

export interface Project {
  id: string;
  clientName: string;
  siteName: string;
  siteUrl: string;
  industry: string;
  stage: Stage;
  /** 0-100 */
  progress: number;
  ownerId: string;
  updatedAt: ISODate;
  nextAction: string;
  /** プレビュー用のブランド色 */
  accent: string;
  launchDate?: ISODate;
  /**
   * live だけ: 一覧に出す公開予定日（yyyy-mm-dd。お客様に依頼したスケジュールの公開予定日、無ければ launchDate の日本時間の暦日）。
   * launchDate は上書きしない（基本情報の編集が launchDate をそのまま戻すため。LIVE_SCHEDULE_PLAN L-21）。demo は持たない
   */
  releaseYmd?: string;
  pendingApprovals: number;
  /**
   * 追加開発の元の案件（Project.id。0.31.0。2026-11-13 ユーザー決定）。改善の段階の案件の AI 改善提案から、別の案件として起こしたときだけ持つ。
   * 無い保存データは「元の案件なし」として扱う（版は上げない）
   */
  parentProjectId?: string;
  /** 追加開発で採用した改善提案の見出し（作成時の写し。0.31.0） */
  adoptedProposals?: string[];
  /** お客様の連絡先（2026-11-17 会議。管理者が案件の作成・編集で入れる。お客様は入力しない）。無い保存データは「未登録」 */
  client?: ProjectClient;
}

/** お客様の連絡先（2026-11-17 会議）。空の項目は持たない */
export interface ProjectClient {
  address?: string;
  phone?: string;
  /** ご担当者名 */
  contactName?: string;
  /** お客様ポータルのログイン ID（作成時にこのアドレスでお客様アカウントを作る） */
  email?: string;
}

/** 新しいプロジェクトの入力（画面・reducer・repository で使う。検査は features/projects/projectForm.ts） */
export interface ProjectDraft {
  clientName: string;
  siteName: string;
  siteUrl: string;
  industry: string;
  ownerId: string;
  accent: string;
  /** yyyy-mm-dd（空なら未定） */
  launchDate: string;
  /** 空なら DEFAULT_NEXT_ACTION */
  nextAction: string;
  /**
   * お客様の連絡先（2026-11-17 会議。任意の項目にしたのは、ぷちリニューアル・live の作成画面が持たないため。
   * 管理者画面の作成では clientEmail を必須にする＝validateClientInfo の requireEmail）
   */
  clientAddress?: string;
  clientPhone?: string;
  clientContactName?: string;
  clientEmail?: string;
  /**
   * 担当開発者（Member.id / DevUser.id。複数選べる。空なら担当なし。ユーザー管理の担当プロジェクト＝devProjects に入る）。
   * 2026-11-17 ユーザー指示「担当ディレクターがチャット対応できる、担当開発者は複数選択可」: 作成と編集の両方で使う。
   * undefined（ぷちリニューアル等の作成画面）は担当を変えない。担当ディレクター（ownerId）と同じ人を選んでもよい
   */
  devIds?: string[];
}

/* ---------- 要件定義（12項目81問） ---------- */

export type QuestionPriority = 'A' | 'B';
export type QuestionKind = 'text' | 'longtext' | 'url' | 'single' | 'multi';

export interface RequirementQuestion {
  id: string;
  categoryId: string;
  priority: QuestionPriority;
  text: string;
  kind: QuestionKind;
  options?: string[];
  placeholder?: string;
  /** AI 分析に使う主要な質問か（入力画面で「AI分析に必要」と表示） */
  featured?: boolean;
  /** 共同モードでこの質問に答える側（事業・好みはお客様、技術・分析はアフロ） */
  owner: AnswerSide;
}

export interface RequirementCategory {
  id: string;
  no: number;
  title: string;
  /** 資料上の質問数（デモで全問は持たない場合もあるため明示） */
  questionCount: number;
}

export type AnswerValue = string | string[];

/** 要件の回答を誰が入力するか。shared=質問ごとに分担（既定）/ afro=アフロが代理で全部 / client=お客様が全部 */
export type RequirementMode = 'shared' | 'afro' | 'client';
/** 操作した側 */
export type AnswerSide = 'afro' | 'client';

/** 回答の記録。担当ではない側が入力した回答（代理回答）は、担当側の確認（confirmedAt）が要る */
export interface AnswerMeta {
  by: AnswerSide;
  at: ISODate;
  confirmedAt?: ISODate;
}

export interface RequirementSession {
  projectId: string;
  answers: Record<string, AnswerValue>;
  competitors: string[];
  status: 'draft' | 'analyzed' | 'approved';
  /** 0.9.0 で追加。無い保存データは 'shared' として扱う（版は上げない） */
  mode?: RequirementMode;
  /** 0.9.0 で追加。無い回答は担当側が答えたものとして扱う */
  answerMeta?: Record<string, AnswerMeta>;
  analyzedAt?: ISODate;
  approvedAt?: ISODate;
  /** live だけ: 管理者の代理承認（2026-11-26 ADMIN_FULL_RIGHTS_PLAN L-2）。本人の承認は持たない（既存データ互換）。demo は持たない */
  approvedVia?: 'proxy';
  /** live だけ: 確認依頼（分析完了）のときに保存した要件定義書の写し（BACKEND_FIREBASE §3・§5.5）。demo は持たず回答から毎回作る。v1（Proposal）か v2（AI 下書き。isProposalV2 で分ける） */
  proposal?: StoredProposal;
}

export interface ProposalPoint {
  id: string;
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
  impact: string;
  area: string;
}

/** 要件定義書（改善提案）。buildProposal() の結果。live は分析完了時の写しを保存する */
export interface Proposal {
  hostname: string;
  issue: string;
  purposes: string[];
  improves: string[];
  competitors: string[];
  /** 現状スコア（0-100、デモ用の決定的な値） */
  currentScore: number;
  /** 改善後の見込みスコア */
  projectedScore: number;
  points: ProposalPoint[];
}

/* ---------- サイトマップ ---------- */

export type SitemapVariant = 'before' | 'after';

export interface SitemapNodeData {
  label: string;
  path: string;
  kind: 'home' | 'section' | 'page' | 'cta' | 'new';
  reason?: string;
  [key: string]: unknown;
}

export interface SitemapNode {
  id: string;
  position: { x: number; y: number };
  data: SitemapNodeData;
}

export interface SitemapEdge {
  id: string;
  source: string;
  target: string;
}

export interface SitemapState {
  before: { nodes: SitemapNode[]; edges: SitemapEdge[] };
  after: { nodes: SitemapNode[]; edges: SitemapEdge[] };
  approvedAt?: ISODate;
  /**
   * 開発担当者からのコメント（2026-11-17 会議: AI の改善理由に加えて、開発者の意図をお客様へ伝える）。
   * 書けるのは開発者画面だけ（setSitemapDevComment。devBy が無ければ何もしない）。お客様ポータルでは読むだけ。案件ごと（ProjectWork の sitemap と一緒に持ち運ぶ）
   */
  devComment?: { text: string; at: ISODate; by: string };
}

/* ---------- デザイン ---------- */

export type DesignId = 'minimal' | 'creative' | 'premium';

export interface DesignVariant {
  id: DesignId;
  label: string;
  name: string;
  tagline: string;
  description: string;
  palette: string[];
  fonts: string;
  score: { brand: number; conversion: number; readability: number };
}

export interface DesignState {
  selected: DesignId | null;
  /** デザイン要件定義の回答（0.28.0。src/data/designRequirements.ts）。無い保存データは未回答として扱う（版は上げない） */
  answers?: Record<string, AnswerValue>;
  /** デザイン要件定義の回答の記録（入力した時刻。ヒアリングの answerMeta と同じ形） */
  answerMeta?: Record<string, AnswerMeta>;
  /** 案ごとのメモ（スタッフが書き、お客様ポータルにも出る。無い保存データは「メモなし」。STATE_VERSION は上げない） */
  memos?: Partial<Record<DesignId, string>>;
  approvedAt?: ISODate;
  buildStartedAt?: ISODate;
  buildCompletedAt?: ISODate;
  /** お客様が品質チェックの「完了」を押した日時（0.39.7）。以後お客様側のチェックは変えられない。制作の進み具合と一緒に案件ごとに入れ替わるので design に置く */
  qualityApprovedAt?: ISODate;
  /** お客様が制作（全ページの構築）の完了を承認した日時（2026-11-17）。無くても品質チェックを依頼済みなら承認済みとして扱う（それより前の保存データ） */
  buildApprovedAt?: ISODate;
  /** お客様が公開（リリース）を承認した日時（2026-11-17）。公開済み（運用・改善）の案件は無くても承認済みとして扱う */
  releaseApprovedAt?: ISODate;
}

/* ---------- 品質管理（12項目110問） ---------- */

export interface QualityCategory {
  id: string;
  no: number;
  title: string;
  questionCount: number;
}

export interface QualityItem {
  id: string;
  categoryId: string;
  /** A: 定量的・機械的に確認できる / B: 判断・目視が必要 */
  priority: QuestionPriority;
  text: string;
  /** live の v1（161 項目）だけ。demo（110 問）は持たない（QUALITY_CHECKLIST_V1 §3） */
  kind?: '個別' | '固定' | '選択';
  target?: string;
  method?: string;
  criterion?: string;
  timing?: '公開前' | '公開後';
  /** 「NN 追加品質確認」の行 */
  extra?: boolean;
}

export interface QualityCheck {
  afroAt?: ISODate;
  afroBy?: string;
  clientAt?: ISODate;
  clientBy?: string;
  /** live だけ: 対象外（両側とも済み扱い）。at は ISO 文字列（canon が ISO 以外を拒否する）。demo は使わない */
  na?: { reason: string; by: string; at: ISODate };
}

export interface ApprovalLog {
  id: string;
  at: ISODate;
  actor: string;
  side: 'afro' | 'client';
  action: string;
  target: string;
  /** どの案件の承認か（0.20.0 から。無い古い記録はデモのデータを持つ案件のもの） */
  projectId?: string;
  /**
   * live だけ: 管理者の代理承認（approvals の proxy:true。2026-11-26 ADMIN_FULL_RIGHTS_PLAN L-2・L-4・§7-5）。demo の記録は持たない。
   * note は代理の理由。sameAsRequester は同じ版の確認の依頼（submit）と同じ人が代理で承認したとき true（依頼が履歴に無ければ false）
   */
  proxy?: { note: string; sameAsRequester: boolean };
  /**
   * live だけ: 何の承認の記録か（approvals の kind。LIVE_SCHEDULE_PLAN U2-0・C-04・LIVE_SITEMAP_IMPL_PLAN U2-0・LIVE_DESIGN_IMPL_PLAN U2-0）。kind の無い古い記録は 'requirements'。
   * 知らない kind は 'unknown'（要件定義に数えない）。demo の記録は持たない（無い＝従来どおり）
   */
  kind?: 'requirements' | 'schedule' | 'sitemap' | 'design' | 'build' | 'quality' | 'unknown';
  /** live だけ: スケジュールの取り下げ（withdraw）・再計画（reopen）の理由（お客様にも見える。OQ-D1・L-8） */
  note?: string;
  /** live の quality の approve だけ: 対象外の項目数と ID（版の並び順。理由の本文は写さない。正は quality/current）。代理完了（proxy）でも残る */
  naCount?: number;
  naIds?: string[];
}

/* ---------- CMS ---------- */

export type PageStatus = 'draft' | 'review' | 'scheduled' | 'published';
export type PageType = 'page' | 'news';

export interface CmsPage {
  id: string;
  type: PageType;
  title: string;
  slug: string;
  /** Tiptap の HTML */
  content: string;
  /** 最後に公開された内容（Before/After 比較用） */
  publishedContent?: string;
  coverImage?: string;
  seoTitle: string;
  seoDescription: string;
  status: PageStatus;
  updatedAt: ISODate;
  publishedAt?: ISODate;
  scheduledAt?: ISODate;
  authorId: string;
  /**
   * 最後に保存・状態の変更をした人の表示名（0.30.2 から。2026-11-13 ユーザー指示）。
   * エディタの「保存済み・○○」が作成者（authorId）のままで、ポータルから保存しても「上野 航」と出ていたため。無い古い記録は authorId の人を出す
   */
  updatedBy?: string;
  parentPath?: string;
  /**
   * お知らせのカテゴリー（type が news のときだけ。2026-11-17 会議: お知らせを「お知らせ・キャンペーン・イベント」などで分けたい）。
   * 無い古い記録は未分類。選択肢は既定のカテゴリーと、その案件のお知らせで使っているカテゴリー（features/cms/newsCategories.ts）
   */
  newsCategory?: string;
}

/* ---------- インサイト ---------- */

export interface MonthlyMetric {
  month: string;
  sessions: number;
  inquiries: number;
  cvr: number;
}

export interface DiagnosisReport {
  id: string;
  at: ISODate;
  /** リニューアルからの経過（4か月単位） */
  cycle: number;
  score: number;
  categories: { name: string; score: number }[];
  findings: { title: string; detail: string; priority: 'high' | 'medium' | 'low' }[];
  /** 見本のデータか（live の実データは false） */
  isDemo: boolean;
  /** live のみ: AI の分析が無い（基本チェックだけの診断）。true なら「AI」と表示しない。デモ・AI あり は未設定 */
  basicOnly?: boolean;
}

/**
 * 改善レポートの自動送信（0.34.0。2026-11-13 ユーザー指示）。案件ごと。デモのため実際のメールは送らず、送信の記録だけ残す。
 * 無い保存データ・初期データは reportSendOf() で「オン・履歴なし」とみなす（以前の画面のスイッチの初期値がオンだったため）
 */
export interface ReportSendState {
  enabled: boolean;
  /** 新しい順。診断の後の自動送信（diagnosis）と、画面からのテスト送信（test） */
  history: ReportSendEntry[];
  updatedAt?: ISODate;
  updatedBy?: string;
}

export interface ReportSendEntry {
  id: string;
  at: ISODate;
  kind: 'diagnosis' | 'test';
  /** 送ったレポートの回（テスト送信は最新の回。診断が無ければ無し） */
  cycle?: number;
  /** 送った時点の宛先（お客様アカウント。未登録の案件は案件のお客様の担当者名だけ） */
  recipients: { name: string; email?: string }[];
  /** 操作した人（自動送信は「自動」） */
  by: string;
}

/* ---------- ページの履歴（0.35.0） ---------- */

/** 版に残すページの内容。アップロードした画像は画像データを持たず「asset:<id>」で残す（data/pageHistory.ts） */
export interface PageSnapshot {
  title: string;
  content: string;
  seoTitle: string;
  seoDescription: string;
  coverImage?: string;
}

export type PageVersionKind = 'create' | 'save' | 'restore' | 'review' | 'schedule' | 'publish' | 'unpublish';

/**
 * ページの履歴の 1 件（新しい順。案件ごと・ページごと。0.35.0）。
 * snap は内容が直前の版と同じときは持たない（状態だけ変えた記録）。比較・復元はそれより古い一番近い snap を使う
 */
export interface PageVersion {
  id: string;
  at: ISODate;
  by: string;
  kind: PageVersionKind;
  snap?: PageSnapshot;
}

/* ---------- 素材ドライブ（0.36.0） ---------- */

/**
 * 素材ドライブの 1 件（案件ごと）。
 * - preset: 見本の画像（data/cms の DEMO_IMAGES の id）。画像データは保存せず表示のときに作る
 * - アップロードした画像: ブラウザで縮小した JPEG（24KB 以下）を src に持つ。ページの本文はこれを埋め込む（履歴には asset:<id> で残す）
 * - 資料（PDF など）: 名前・種類・大きさだけ（デモのため中身は保存しない）
 * - 動画（2026-11-18）: kind は 'doc'。名前・種類・大きさだけ（デモの保存領域が小さいため中身は保存しない）
 */
export interface Asset {
  id: string;
  name: string;
  kind: 'image' | 'doc';
  /** フォルダ名（空文字 = フォルダなし）。2026-11-18 からは分け方の主はページ（page）。保存データの互換のため残す */
  folder: string;
  /**
   * どのページの素材か（サイトマップ（after）のページの path。2026-11-18 ユーザー指示「素材ドライブは、ページ別で画像、PDF、テキスト、動画で分ける」）。
   * 無い（0.43 までの保存データ・未設定）は「ページ未設定」。画像・PDF・テキスト・動画の分類は mime から求める（data/assets.ts の assetType。保存しない）
   */
  page?: string;
  mime: string;
  /** 元のファイルの大きさ（バイト） */
  size: number;
  preset?: string;
  src?: string;
  createdAt: ISODate;
  createdBy: string;
}

export interface AssetState {
  items: Asset[];
  /**
   * 作ったカテゴリー（フォルダ）の一覧（2026-11-17 会議: お客様の素材をまとめて入れるので、空のカテゴリーを先に作って分けたい）。
   * 素材が 0 件のカテゴリーも残すために持つ。無い保存データは素材の folder から求める（data/assetFolders.ts の assetFolderList。版は上げない）
   */
  folders?: string[];
}

/* ---------- フォーム管理（0.37.0） ---------- */

export type FormFieldType = 'text' | 'email' | 'tel' | 'textarea' | 'select' | 'checkbox';

export interface FormField {
  id: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  /** select のときだけ（1〜10 件） */
  options?: string[];
}

export interface FormDef {
  id: string;
  name: string;
  fields: FormField[];
  /** 受信の通知先（メールアドレス。デモのため実際のメールは送らない） */
  recipients: string[];
  enabled: boolean;
  updatedAt: ISODate;
  updatedBy: string;
}

export interface FormSubmission {
  id: string;
  formId: string;
  at: ISODate;
  /** 項目の id → 値（削除した項目の値も残す） */
  values: Record<string, string>;
  status: 'open' | 'done';
  handledBy?: string;
  handledAt?: ISODate;
}

export interface FormsState {
  forms: FormDef[];
  /** 新しい順 */
  submissions: FormSubmission[];
}

/* ---------- 担当者への相談チャット（0.38.0） ---------- */

export interface ChatMessage {
  id: string;
  at: ISODate;
  /** client = お客様（ポータル）、afro = アフロ（管理者画面・開発者画面） */
  side: 'client' | 'afro';
  /** 送った人の表示名（送った時点の名前で残す） */
  author: string;
  text: string;
}

/* ---------- アクティビティ ---------- */

export interface Activity {
  id: string;
  at: ISODate;
  actor: string;
  text: string;
  kind: 'approve' | 'publish' | 'ai' | 'edit' | 'check' | 'comment';
  projectId?: string;
  /**
   * お客様側の操作の印（0.30.3。2026-11-13 ユーザー指示）。お客様の操作かを名前ではなくこの印で見分ける（会社名を後から直しても数えられるように）。
   * 0.30.2 までの記録には無い（clientStatus.ts は名前で見分ける）
   */
  side?: 'client';
}

/* ---------- 開発者画面（アフロ制作エンジニア） ---------- */

export type DevTaskStatus = 'todo' | 'doing' | 'review' | 'done';

/** 構築タスク（1 ページ = 1 タスク） */
export interface DevTask {
  id: string;
  /** 対象ページ名（BUILD_PAGES のいずれか） */
  page: string;
  title: string;
  /** 主担当（assigneeIds の先頭と同じ。assigneeIds が無い以前のデータはこれだけ） */
  assigneeId: string;
  /** 担当全員（2026-11-19 ユーザー指示「担当は複数選択可」）。読むときは taskAssignees() を使う */
  assigneeIds?: string[];
  status: DevTaskStatus;
  updatedAt: ISODate;
}

export type DeployEnv = 'development' | 'staging' | 'production';

/** デプロイ履歴（シミュレーション。実際のサーバーへは公開しない） */
export interface Deploy {
  id: string;
  env: DeployEnv;
  /** semver（例: 1.4.2） */
  version: string;
  at: ISODate;
  by: string;
  status: 'success' | 'failed';
  note: string;
}

export interface DevState {
  /** 持ち主の案件（2026-11-17 から案件ごと）。無いのは 0.39 までの保存データで、中身は MINAMO COFFEE（p1）の分 */
  projectId?: string;
  tasks: DevTask[];
  /** 新しい順 */
  deploys: Deploy[];
  checksRunAt?: ISODate;
}

/* ---------- デジタルサイネージ（お客様ポータル。デモのため実際の端末とは接続しない） ---------- */

export type SignageOrientation = 'landscape' | 'portrait';
export type SlideTemplate = 'promo' | 'menu' | 'news';
/** スライドの差し色（data/signage の SLIDE_ACCENTS のいずれか） */
export type SlideAccent = 'roast' | 'leaf' | 'night' | 'berry';

export interface SlideMenuItem {
  name: string;
  /** 税込の円（整数） */
  price: number;
}

/** 店頭の画面に流すコンテンツ 1 枚 */
export interface Slide {
  id: string;
  template: SlideTemplate;
  title: string;
  body?: string;
  /** menu のときだけ使う（1〜6 品） */
  items?: SlideMenuItem[];
  accent: SlideAccent;
  /** デモ画像の id（data/cms の DEMO_IMAGES） */
  image?: string;
  /** 1 枚を表示する秒数（5〜30） */
  durationSec: number;
  /** 掲載期間（YYYY-MM-DD・その日を含む）。無ければ常に表示 */
  startAt?: string;
  endAt?: string;
  /** お知らせから作ったときの元ページ */
  sourcePageId?: string;
  updatedAt: ISODate;
}

/** 店舗に置いた画面（端末） */
export interface Display {
  id: string;
  name: string;
  location: string;
  orientation: SignageOrientation;
  online: boolean;
  lastSeenAt: ISODate;
  /** 編集中の再生順（配信するまで端末には届かない） */
  slideIds: string[];
  /** 端末へ配信した再生順 */
  deliveredSlideIds: string[];
  /**
   * 配信した時点のスライドの写し。配信後にスライドを編集・削除しても、再配信するまで端末は配信時の内容を流し続ける。
   * 無い場合（古い保存データ）は現在のスライドで代用する
   */
  deliveredSlides?: Record<string, Slide>;
  deliveredAt?: ISODate;
}

export interface SignageState {
  displays: Display[];
  slides: Slide[];
}

/* ---------- ユーザー管理（管理者画面。デモのため実際の招待メール・認証は行わない） ---------- */

/** お客様アカウントの状態。invited=招待済み・未ログイン / active=ログイン済み / disabled=管理者が無効にした */
export type ClientAccountStatus = 'invited' | 'active' | 'disabled';

/** お客様ポータルにログインできるお客様（担当者 1 人 = 1 アカウント） */
export interface ClientAccount {
  id: string;
  company: string;
  /** 担当者名 */
  name: string;
  /** 小文字・前後の空白なしで保持する（重複の判定とログインの照合に使う） */
  email: string;
  /** 担当案件（Project.id） */
  projectId: string;
  status: ClientAccountStatus;
  createdAt: ISODate;
  /** 初めてお客様ポータルにログインした日時 */
  activatedAt?: ISODate;
  disabledAt?: ISODate;
  /** 管理者によるロック中（AWS 版のみ。解除は管理者の操作。2026-12-24 U5 UI/UX P1） */
  locked?: boolean;
}

/** 開発者の所属。internal=アフロの社員 / partner=外部の協力会社 */
export type DevAffiliation = 'internal' | 'partner';

/**
 * 管理者がユーザー管理で登録した開発者（固定のメンバー MEMBERS とは別に持つ）。
 * 頭文字・アバターの色は名前と id から作る（保存しない）
 */
export interface DevUser {
  id: string;
  name: string;
  /** 役割（例: フロントエンドエンジニア） */
  role: string;
  /** 小文字・前後の空白なしで保持する（重複の判定とログインの照合に使う） */
  email: string;
  affiliation: DevAffiliation;
  /** 外部パートナーの会社名（affiliation が partner のときだけ必須） */
  partnerCompany?: string;
  /** disabled=管理者が無効にした（開発者画面にログインできない） */
  status: 'active' | 'disabled';
  createdAt: ISODate;
  disabledAt?: ISODate;
  /** 管理者によるロック中（AWS 版のみ） */
  locked?: boolean;
}

/* ---------- ストア全体 ---------- */

/** 1 案件分の公開後のデータ（ページ・お知らせ、AI 診断、サイネージ。0.30.0 から案件ごと。2026-11-13 ユーザー指示） */
export interface ProjectContent {
  pages: CmsPage[];
  diagnoses: DiagnosisReport[];
  signage: SignageState;
}

/**
 * 1 案件分の制作データ（ヒアリング・要件定義・サイトマップ・デザイン・品質チェック）と公開後のデータ。
 * 公開後のデータは 0.30.0 で足したので、0.29 までの保存データには無い（読み込み時に補う。store/DemoStore.tsx。版は上げない）
 */
export interface ProjectWork extends Partial<ProjectContent> {
  /** 改善レポートの自動送信（0.34.0。無ければオン・履歴なし） */
  reportSend?: ReportSendState;
  /** ページの履歴（0.35.0。ページ id → 新しい順。無ければ履歴なし） */
  pageHistory?: Record<string, PageVersion[]>;
  /** 素材ドライブ（0.36.0。無ければ見本の画像 4 点） */
  assets?: AssetState;
  /** フォーム管理（0.37.0。無ければ公開中の案件は「お問い合わせ」の見本） */
  forms?: FormsState;
  /** 開発者画面の開発データ（構築タスク・デプロイ。2026-11-17 から案件ごと。無ければその案件の段階に合う初期データ） */
  dev?: DevState;
  /** 制作〜公開の日程（2026-11-17 会議。無ければ未入力） */
  schedule?: ProjectSchedule;
  /** アフロがお客様へ承認を依頼した日時（節目ごと。2026-11-17 会議。依頼するまでお客様の画面では「準備中」） */
  approvalRequests?: Partial<Record<ApprovalKey, ISODate>>;
  requirements: RequirementSession;
  sitemap: SitemapState;
  design: DesignState;
  qualityChecks: Record<string, QualityCheck>;
}

export interface DemoState {
  version: number;
  userName: string;
  currentProjectId: string;
  projects: Project[];
  requirements: RequirementSession;
  sitemap: SitemapState;
  design: DesignState;
  qualityChecks: Record<string, QualityCheck>;
  /**
   * 選んでいない案件の制作データ（ヒアリング〜品質チェック。0.29.0）。選んでいる案件の分は上の requirements・sitemap・design・qualityChecks
   * （持ち主は requirements.projectId）。案件を切り替えるときに入れ替える（store/projectWork.ts）。無い保存データは初期データで補う（版は上げない）
   */
  projectWork?: Record<string, ProjectWork>;
  /** 制作〜公開の日程と承認の依頼（選んでいる案件の分。ほかの案件の分は projectWork。2026-11-17 会議） */
  schedule?: ProjectSchedule;
  approvalRequests?: Partial<Record<ApprovalKey, ISODate>>;
  approvalLogs: ApprovalLog[];
  /** ページ・お知らせと AI 診断（選んでいる案件の分。持ち主は requirements.projectId。ほかの案件の分は projectWork。0.30.0） */
  pages: CmsPage[];
  diagnoses: DiagnosisReport[];
  /** 改善レポートの自動送信（選んでいる案件の分。ほかの案件の分は projectWork。0.34.0 で追加。無ければオン・履歴なし） */
  reportSend?: ReportSendState;
  /** ページの履歴・素材ドライブ・フォーム（選んでいる案件の分。ほかの案件の分は projectWork。0.35.0〜0.37.0。無ければ既定値） */
  pageHistory?: Record<string, PageVersion[]>;
  assets?: AssetState;
  forms?: FormsState;
  /** 担当者への相談チャット（案件 id → 古い順。0.38.0。無い案件は見本のあいさつ。data/chat.ts） */
  chats?: Record<string, ChatMessage[]>;
  activities: Activity[];
  settings: { reducedMotion: 'system' | 'on' | 'off'; companyName: string };
  /**
   * 開発者画面のデータ（選んでいる案件の分。ほかの案件の分は projectWork。2026-11-17 から案件ごと）。
   * 0.5.0 で追加したため、それ以前の保存データには無い（devState() で補う）
   */
  dev?: DevState;
  /**
   * デジタルサイネージ（選んでいる案件の分。0.30.0 から案件ごと）。0.11.0 で追加したため、それ以前の保存データには無い
   * （読み込み時に補う。store/DemoStore.tsx）
   */
  signage?: SignageState;
  /** お客様アカウント。0.13.0 で追加したため、それ以前の保存データには無い（clientAccountsState() で補う） */
  clientAccounts?: ClientAccount[];
  /** 開発者画面を開けるメンバー（Member.id → 可否）。0.13.0 で追加（devAccessState() で補う） */
  devAccess?: Record<string, boolean>;
  /** 開発者が担当するプロジェクト（Member.id → Project.id の一覧）。0.14.0 で追加（devProjectsState() で補う） */
  devProjects?: Record<string, string[]>;
  /** 開発者の権限・担当の初期データの版（2 = 全員に権限と担当。0.39.6）。古い保存データに 1 回だけ新しい初期データを当てる印 */
  devSeed?: number;
  /** 日程・承認の依頼・承認履歴を古い保存データへ補った印（0.41.0。2026-11-17 会議）。1 回だけ補う（毎回補うと日程の入力・承認の依頼を飛ばせてしまう） */
  scheduleMigrated?: boolean;
  /** 初期データを作った日（日本時間 yyyy-mm-dd。2026-11-24）。読み込みのたびに今日との差だけ日付をずらし、今日に置き直す（store/seedAnchor.ts） */
  seedAnchor?: string;
  /** 管理者が登録した開発者。0.15.0 で追加（devUsersState() で補う） */
  devUsers?: DevUser[];
}
