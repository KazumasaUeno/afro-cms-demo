import type { PageType } from '@/types';

/** お客様向けの画面説明。公開の説明は、デモは「状態変更のみ」、live は実際の公開の流れを書く（live でデモの文を出さない） */
const DEMO: Record<PageType, string> = {
  page: 'サイトの固定ページを編集し、承認を経て公開します。公開はデモ上の状態変更のみで、実際のサーバーには反映されません。',
  news: 'お知らせを書いて、すぐ公開するか日時を決めて予約公開します。公開はデモ上の状態変更のみで、実際のサーバーには反映されません。',
};
const LIVE: Record<PageType, string> = {
  page: 'サイトの固定ページを編集し、承認を経て公開します。',
  news: 'お知らせを書いて、すぐ公開するか日時を決めて予約公開します。',
};
export const portalCopyOf = (kind: PageType, live: boolean): string => (live ? LIVE : DEMO)[kind];
