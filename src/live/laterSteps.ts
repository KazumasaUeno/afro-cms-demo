import { CMS_ITEMS_LABEL } from '@/features/cms/newsFeature';
/** 制作の完了・品質チェック・公開の承認への入口（AC-Q15。demo と同じく確認・承認の中から開く。各画面が準備中・空の状態を出す） */
export const LATER_STEP_ENTRIES = [
  { to: '/portal/build', title: '制作の完了', body: 'できあがったサイトの仕上がりを確認して承認します' },
  { to: '/portal/quality', title: '品質チェック', body: '公開前の確認項目をチェックして、納品検収を完了します' },
  { to: '/portal/publish', title: '公開の承認', body: `公開してよい${CMS_ITEMS_LABEL}を承認します` },
] as const;
