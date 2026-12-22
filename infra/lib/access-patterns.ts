// アクセスパターン（設計書 #keys・SP 表 §3）。すべてキー条件（Scan なし）。合成テストが「全パターンに表・索引・権限が対応する」ことを確かめる。
// pk は「Query/GetItem のパーティションキーの値」の形。{org} は会社 ID。scope: tenant＝会社用ロール／global＝全社共通ロール。
import type { TableKey } from './names.ts';

export interface AccessPattern {
  name: string;
  table: TableKey;
  index: 'GSI1' | 'GSI2' | null;
  pk: string;
  scope: 'tenant' | 'global';
}

export const ACCESS_PATTERNS: AccessPattern[] = [
  { name: '利用者を ID で引く', table: 'main', index: null, pk: 'USER#u1', scope: 'global' },
  { name: '利用者をメールで引く', table: 'main', index: 'GSI1', pk: 'EMAIL#a', scope: 'global' },
  { name: '人の所属する会社の一覧', table: 'main', index: 'GSI1', pk: 'USER#u1', scope: 'global' },
  { name: '会社の所属者の一覧', table: 'main', index: null, pk: 'T#{org}#MEMBERS', scope: 'tenant' },
  { name: '会社の情報', table: 'main', index: null, pk: 'ORG#{org}', scope: 'global' },
  { name: '会社の案件一覧', table: 'main', index: 'GSI1', pk: 'T#{org}#PROJECTS', scope: 'tenant' },
  { name: '管理者の全案件一覧（更新日時順）', table: 'main', index: 'GSI2', pk: 'PROJECTS', scope: 'global' },
  { name: '利用者の担当案件', table: 'main', index: null, pk: 'USER#u1', scope: 'global' },
  { name: '招待', table: 'main', index: null, pk: 'INVITE#a', scope: 'global' },
  { name: 'URL の重複防止', table: 'main', index: null, pk: 'SITEKEY#h', scope: 'global' },
  { name: '案件の中の項目（案件・担当者・要件・日程・版・タスク・診断・ページ・画像）', table: 'main', index: null, pk: 'T#{org}#P#p1', scope: 'tenant' },
  { name: 'お知らせの一覧（公開日時順）', table: 'main', index: 'GSI1', pk: 'T#{org}#P#p1#NEWS', scope: 'tenant' },
  { name: '案件のドメイン一覧', table: 'main', index: 'GSI1', pk: 'T#{org}#P#p1#DOMAINS', scope: 'tenant' },
  { name: 'ドメイン（期限の近い順）', table: 'main', index: 'GSI2', pk: 'EXPIRY', scope: 'global' },
  { name: 'ドメイン本体', table: 'main', index: null, pk: 'DOMAIN#d', scope: 'global' },
  { name: '会社の設定・利用量', table: 'main', index: null, pk: 'T#{org}#SETTINGS', scope: 'tenant' },
  { name: '承認の証跡・相談・CMS の操作記録（案件ごと）', table: 'audit', index: null, pk: 'T#{org}#P#p1', scope: 'tenant' },
  { name: '管理者ホームの最近の動き', table: 'audit', index: 'GSI2', pk: 'APPROVALS', scope: 'global' },
  { name: 'フォームの閲覧・出力・削除の記録', table: 'formAccess', index: null, pk: 'ORG#{org}#SUB#s1', scope: 'global' },
];

/** IAM の StringLike（* のみ）の簡易照合。テスト用。 */
export function globMatch(pattern: string, value: string): boolean {
  const re = new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\#]/g, '\\$&')).join('.*') + '$');
  return re.test(value);
}
