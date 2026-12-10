import type { Activity, Project, Stage } from '@/types';
import { daysAgo, daysFromNow, hoursAgo } from '@/services/time';
import { NEWS_ENABLED } from '@/features/cms/newsFeature';

// 8 段階（2026-11-17 会議。スケジュール・リリースを足し、品質管理を「品質管理・納品検収」にした。運用・改善は分けたまま）
// tasks: その段階でやる作業（2026-12-08 会議「納品・検品のメニュー、リリース・運用・改善の作業を項目で示す。プレゼンでは全体を見せる」）。
// 表示だけの定型文で、完了の記録は持たない（記録は各画面の承認・チェック）
export const STAGES: { id: Stage; no: number; label: string; en: string; description: string; tasks: readonly string[] }[] = [
  { id: 'hearing', no: 1, label: 'ヒアリング', en: 'Listen', description: '現状・目的・競合をお客様から聞き取り、回答をそろえる', tasks: ['現在のサイト・目的・競合の聞き取り', 'ヒアリング項目への回答', '既存サイトの読み取り（URL がある場合）'] },
  { id: 'requirements', no: 2, label: '要件定義', en: 'Discover', description: 'ヒアリングの回答を AI が分析し、要件定義書をつくってお客様の承認を得る', tasks: ['AI による回答の分析と改善提案', '要件定義書（全体像・業務スコープ・体制・各章）の作成', '未決事項の整理', 'お客様の承認'] },
  { id: 'schedule', no: 3, label: 'スケジュール', en: 'Plan', description: '要件定義のあと開発担当者が制作〜公開の日程を入れる。入れるまで制作へ進めない', tasks: ['制作〜公開の日程の入力', '納品予定日・公開予定日の確定', 'お客様との共有'] },
  { id: 'build', no: 4, label: '制作', en: 'Build', description: 'サイトマップ・デザイン案・全ページ構築を承認しながら進める', tasks: ['サイトマップの作成と承認', 'デザイン案の作成と採用', '全ページの構築', '素材（原稿・画像）の受け取り'] },
  { id: 'quality', no: 5, label: '品質管理・納品検収', en: 'Assure', description: '12項目110問をアフロと顧客の双方で確認し、お客様の完了（納品検収）を受ける', tasks: ['品質チェック 12 項目 110 問をアフロとお客様の双方で確認', '表示崩れ・リンク切れ・フォーム送信の確認（PC・スマホ）', '納品物一覧の確認', 'お客様の納品検収（完了の承認）'] },
  { id: 'release', no: 6, label: 'リリース（公開）', en: 'Release', description: '納品検収の後、開発担当者がサイトを公開する', tasks: ['ドメイン・SSL・公開先の設定', '本番環境への反映', '公開後の表示・フォームの確認', 'アクセス解析・バックアップの設定'] },
  { id: 'operation', no: 7, label: '運用', en: 'Operate', description: `ページ更新・${NEWS_ENABLED ? 'お知らせ・' : ''}公開ワークフローを回す`, tasks: ['ページの更新・お知らせの投稿', '予約公開と公開ワークフロー', '定期バックアップ・保守', 'お客様からの相談対応'] },
  { id: 'improvement', no: 8, label: '改善', en: 'Improve', description: '4か月ごとにAIがサイトを診断し、改善を提案する', tasks: ['4 か月ごとの AI サイト診断', 'アクセス解析のレポート', '改善提案とお客様への共有', '次の改修の計画'] },
];

export const stageIndex = (s: Stage) => STAGES.findIndex((x) => x.id === s);

/** 会社名の前後に付く法人の種類（担当者の表示名では外す） */
const LEGAL_ENTITY_WORDS = [
  '特定非営利活動法人', '一般社団法人', '公益社団法人', '一般財団法人', '公益財団法人', '社会福祉法人', '医療法人社団', '医療法人財団', '医療法人', '学校法人', 'NPO法人',
  '株式会社', '有限会社', '合同会社', '合資会社', '合名会社', '（株）', '(株)', '（有）', '(有)',
];

/** 会社名から前後の法人の種類を外す（例: 株式会社ミナモ珈琲 → ミナモ珈琲、ソラノ精機株式会社 → ソラノ精機） */
export function shortClientName(clientName: string): string {
  let name = clientName.trim();
  for (let changed = true; changed;) {
    changed = false;
    for (const w of LEGAL_ENTITY_WORDS) {
      if (name.startsWith(w)) { name = name.slice(w.length).trim(); changed = true; }
      if (name.endsWith(w)) { name = name.slice(0, -w.length).trim(); changed = true; }
    }
  }
  return name || clientName.trim();
}

/**
 * お客様側の操作者の表示名（案件ごと。例: ミナモ珈琲 担当者 / Lumière Atelier 担当者）。
 * 以前はどの案件でも「ミナモ珈琲 担当者」だった（0.30.2。2026-11-13 ユーザー指示）
 */
export const clientActorName = (clientName: string) => `${shortClientName(clientName)} 担当者`;

/** デモ用の架空の顧客・サイト（実在の企業ではない） */
export const seedProjects = (): Project[] => [
  {
    id: 'p1', clientName: '株式会社ミナモ珈琲', siteName: 'MINAMO COFFEE', siteUrl: 'https://minamo-coffee.example.jp',
    industry: '飲食・EC', stage: 'hearing', progress: 2, ownerId: 'm1', updatedAt: hoursAgo(1.5),
    // 段階・進捗・次の作業・承認待ちの数は、読み込み時と操作のたびにデモのデータから導き直す（store/demoProject.ts）
    nextAction: 'ヒアリングを入力する', accent: '#B45309', launchDate: daysFromNow(38), pendingApprovals: 0,
  },
  // ほかの案件は 1 段階ずつ先の作業にそろえる（要件定義 → 制作 → 品質管理 → 運用 → 改善。2026-11-12 ユーザー指示）
  {
    id: 'p2', clientName: '北条建設株式会社', siteName: 'HOJO Construction', siteUrl: 'https://hojo-kensetsu.example.jp',
    industry: '建設・不動産', stage: 'requirements', progress: 18, ownerId: 'm1', updatedAt: hoursAgo(3),
    nextAction: 'お客様の要件定義書の承認を待つ', accent: '#1D4ED8', launchDate: daysFromNow(80), pendingApprovals: 1,
  },
  {
    id: 'p3', clientName: 'ひだまり歯科クリニック', siteName: 'Hidamari Dental', siteUrl: 'https://hidamari-dental.example.jp',
    industry: '医療', stage: 'build', progress: 38, ownerId: 'm2', updatedAt: hoursAgo(5),
    nextAction: 'お客様のデザイン案の採用を待つ', accent: '#0D9488', launchDate: daysFromNow(50), pendingApprovals: 1,
  },
  {
    id: 'p4', clientName: 'Lumière Atelier', siteName: 'Lumière Bridal', siteUrl: 'https://lumiere-bridal.example.jp',
    industry: 'ブライダル', stage: 'quality', progress: 72, ownerId: 'm5', updatedAt: hoursAgo(8),
    nextAction: '品質チェック（顧客側）の承認待ち', accent: '#BE185D', launchDate: daysFromNow(12), pendingApprovals: 4,
  },
  {
    id: 'p5', clientName: 'ソラノ精機株式会社', siteName: 'SORANO Precision', siteUrl: 'https://sorano-seiki.example.jp',
    industry: '製造業', stage: 'operation', progress: 88, ownerId: 'm4', updatedAt: daysAgo(2),
    nextAction: '新製品のお知らせを予約公開', accent: '#475569', pendingApprovals: 1,
  },
  {
    id: 'p6', clientName: '一般社団法人まちの学び舎', siteName: 'Machi no Manabiya', siteUrl: 'https://manabiya.example.org',
    industry: '教育・NPO', stage: 'improvement', progress: 100, ownerId: 'm3', updatedAt: daysAgo(4),
    nextAction: '第1回 AI改善診断のレポート送付', accent: '#7C3AED', pendingApprovals: 0,
  },
  // 何も設定していない案件（登録しただけ。ヒアリング・サイトマップ・担当の開発者・お客様アカウント・公開予定日なし。2026-11-12 ユーザー指示）
  {
    id: 'p7', clientName: '有限会社あおば工務店', siteName: 'Aoba Koumuten', siteUrl: 'https://aoba-koumuten.example.jp',
    industry: '建設・リフォーム', stage: 'hearing', progress: 0, ownerId: 'm1', updatedAt: hoursAgo(0.5),
    nextAction: 'ヒアリングを入力する', accent: '#15803D', pendingApprovals: 0,
  },
  // すべての工程を終えた案件（進捗 100%。ヒアリング〜品質チェックまで完了し、公開済み。2026-11-12 ユーザー指示）
  {
    id: 'p8', clientName: '株式会社はなみ旅館', siteName: 'Hanami Ryokan', siteUrl: 'https://hanami-ryokan.example.jp',
    industry: '宿泊・観光', stage: 'improvement', progress: 100, ownerId: 'm4', updatedAt: daysAgo(6),
    nextAction: 'すべての工程が完了しました', accent: '#B91C1C', pendingApprovals: 0,
  },
];

// 各案件の段階に合う履歴だけを置く（ミナモ珈琲はヒアリング前なので、案件の登録だけ）
export const seedActivities = (): Activity[] => [
  { id: 'a1', at: hoursAgo(1.5), actor: '上野 航', text: 'MINAMO COFFEE の案件を登録しました（ヒアリングはこれから）', kind: 'edit', projectId: 'p1' },
  { id: 'a2', at: hoursAgo(3), actor: 'AI', text: 'HOJO Construction の要件定義書（改善提案）を作成しました', kind: 'ai', projectId: 'p2' },
  { id: 'a3', at: hoursAgo(5), actor: 'AI', text: 'Hidamari Dental のデザイン案を2パターン生成しました', kind: 'ai', projectId: 'p3' },
  { id: 'a4', at: hoursAgo(8), actor: 'Lumière Atelier 担当者', text: '品質チェック「デザイン・ブランド」を承認', kind: 'approve', projectId: 'p4' },
  { id: 'a5', at: daysAgo(1), actor: '藤井 慎', text: 'A区分 24項目を一括チェック', kind: 'check', projectId: 'p4' },
  { id: 'a6', at: daysAgo(2), actor: '森 あかり', text: '「新製品のお知らせ」を予約公開に設定', kind: 'publish', projectId: 'p5' },
  { id: 'a7', at: daysAgo(4), actor: 'AI', text: 'Machi no Manabiya の第1回改善診断を作成（スコア 74）', kind: 'ai', projectId: 'p6' },
];
