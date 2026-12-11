// デザイン ピンメモの画面文言（docs/design/DESIGN_PINS_UX.md §12。第 1 段階の designMemo.ts と同じ置き方）。
// 文言はここだけ。型の import だけ（実体の依存なし。pins/ は store・useDemo・designVariants を import しない）。
import type { DesignPinDevice, DesignPinSide } from '@/shared/ai/designPins';
import { DESIGN_PIN_LIMIT_PER_KEY, DESIGN_PIN_LIMIT_PER_REV, DESIGN_PIN_TEXT_LINES, DESIGN_PIN_TEXT_MAX } from '@/shared/ai/designPins';
import type { DesignPinReadOnlyReason } from './types';

export const PIN_DEVICE_LABEL: Record<DesignPinDevice, string> = { pc: 'PC', tablet: 'タブレット', phone: 'スマホ' };
export const PIN_SIDE_LABEL: Record<DesignPinSide, string> = { afro: 'アフロ', client: 'お客様' };
/** 案の名前（画面側の固定表示。DesignId の A/B/C） */
export const PIN_VARIANT_LABEL: Record<string, string> = { minimal: 'A案', creative: 'B案', premium: 'C案' };

export const PIN_TEXT = {
  modeButton: 'ピンを置く',
  modeBannerPointer: 'ピンを置く場所をクリックしてください（Esc でやめる）',
  modeBannerTouch: 'ピンを置く場所をタップしてください',
  modeBannerKeyboard: 'キーボードでは Enter で表示中の画面の中央に置き、矢印キーで位置を動かせます',
  modeAnnounce: 'ピンを置くモードです。矢印キーでスクロールし、Enter で表示中の画面の中央にピンを置きます。Esc でやめます',
  cancelMode: 'やめる',
  panelLead: '場所を指したメモです。新しい版を依頼すると「前の版のピン」になり、読むだけになります。',
  filter: '未解決だけ表示',
  newBadge: '新着',
  resolved: '解決済み',
  resolve: '解決済みにする',
  unresolve: '未解決に戻す',
  edit: '編集',
  del: '削除',
  close: '閉じる',
  placeholder: 'ここに気になる点を書きます',
  tooLong: `ピンのメモは ${DESIGN_PIN_TEXT_MAX} 文字までです`,
  invalid: '使えない文字（見えない制御文字）が含まれています',
  tooManyLines: `改行は ${DESIGN_PIN_TEXT_LINES} 行までです`,
  empty: 'メモを入力してください',
  save: '保存',
  saving: '保存しています…',
  saved: '保存しました',
  cancel: 'キャンセル',
  unsaved: '未保存の変更があります',
  readOnly: '閲覧のみ（変更はできません）',
  archived: 'この案件はアーカイブされているため、変更できません。',
  draftNotice: '下書きにはピンを置けません。お客様へ確認を依頼すると、その版にピンを置けます。',
  otherPlaces: 'ほかの場所の未解決',
  previous: '前の版のピン（読むだけ）',
  previousNone: '前の版のピンはありません。',
  previousLoading: '前の版のピンを読み込んでいます',
  offsetWarn: '中身の長さが変わったため、置いた位置からずれている可能性があります',
  smallScale: '中身が小さく表示されています。置いた場所を確かめてください',
  copy: '内容をコピー',
  copied: 'コピーしました',
  reload: '再読み込み',
  retry: 'もう一度保存',
  loading: 'ピンを読み込んでいます',
  loadingShort: '読み込み中',
  loadError: 'ピンを読み込めませんでした。デザインの表示には影響しません。',
  reloadPins: 'もう一度読み込む',
  showAll: 'すべて表示',
  emptyFiltered: '未解決のピンはありません。',
  tentative: '仮のピン（まだ保存されていません）',
  draftPending: '書きかけのメモがあります。保存するか、やめてから次の場所を選んでください',
  discardTitle: '書きかけのメモを破棄しますか？',
  discardBody: '入力した内容は保存されません。',
  keepWriting: '書き続ける',
  discard: '破棄する',
  deleteTitle: 'このピンを削除しますか？',
  deleteDo: '削除する',
  /** 位置の行（タッチ）の矢印 */
  moveUp: '上へ動かす',
  moveDown: '下へ動かす',
  moveLeft: '左へ動かす',
  moveRight: '右へ動かす',
  position: '位置',
  listLoadMore: '一覧を開く',
  /** 失敗（吹き出しの中。role=alert）。UX §5.5 */
  failConflict: 'ほかの人が先にこのピンを変更しました。最新の内容を下に表示しています。確かめてからもう一度保存すると、あなたの内容で置き換わります。',
  failConflictLatest: '最新の内容',
  failNotFound: 'このピンは削除されました。書いた内容をコピーして、新しいピンを置けます。',
  failNotFoundRead: 'このピンは削除されました。',
  failVersionChanged: 'デザイン案が新しい版に変わったため、保存できませんでした。書いた内容をコピーしてから再読み込みしてください。',
  failPinLimit: `この版に置けるピンの上限（${DESIGN_PIN_LIMIT_PER_REV} 件）に達しました。不要なピンを削除すると置けます。`,
  failPinLimitKey: `このページ・端末に置けるピンの上限（${DESIGN_PIN_LIMIT_PER_KEY} 件）に達しました。`,
  failRate: '操作が続いたため、少し待ってからもう一度保存してください。',
  failState: 'デザイン案の確認期間が終わったため、ピンを変更できません。',
  failOther: '保存できませんでした。通信を確かめて、もう一度保存してください。入力した内容は残っています。',
} as const;

/** onCreate などが返す reason（画面文言のキー。pinCallableError の出力）→ 画面の文。キー以外（すでに文）はそのまま出す */
const REASON_TEXT: Record<string, string> = {
  conflict: PIN_TEXT.failConflict,
  aborted: PIN_TEXT.failConflict,
  'not-found': PIN_TEXT.failNotFound,
  'version-changed': PIN_TEXT.failVersionChanged,
  'pin-limit': PIN_TEXT.failPinLimit,
  'pin-limit-key': PIN_TEXT.failPinLimitKey,
  rate: PIN_TEXT.failRate,
  state: PIN_TEXT.failState,
  archived: PIN_TEXT.archived,
  'not-found-read': PIN_TEXT.failNotFoundRead,
  'draft-pending': PIN_TEXT.draftPending,
  other: PIN_TEXT.failOther,
};
export function pinFailText(reason: string): string {
  return REASON_TEXT[reason] ?? (reason.trim() ? reason : PIN_TEXT.failOther);
}
/** 入力を残したまま「内容をコピー」を出す失敗 */
export const pinFailKeepsCopy = (reason: string): boolean => reason === 'not-found' || reason === 'version-changed';
/** 同時編集（最新の内容の箱を出す） */
export const pinFailIsConflict = (reason: string): boolean => reason === 'conflict' || reason === 'aborted';

export const pinPanelTitle = (revision: number) => `ピン（第 ${revision} 版へのメモ）`;
export const pinListButtonLabel = (n: number) => `ピン ${n}`;
export const pinNewTitle = (device: DesignPinDevice, pageLabel: string) => `新しいピン（${PIN_DEVICE_LABEL[device]}・${pageLabel || 'トップ'}）`;
export const pinEditTitle = (no: number) => `ピン ${no} を編集`;
export const pinVisibleTo = (mySide: DesignPinSide) => (mySide === 'client' ? 'アフロにも表示されます' : 'お客様にも表示されます');
export const pinEditedBy = (side: DesignPinSide) => `編集済み（${PIN_SIDE_LABEL[side]}）`;
export const pinSavedAnnounce = (no: number) => `ピン ${no} を保存しました`;
export const pinDeletedAnnounce = (no: number) => `ピン ${no} を削除しました`;
export const pinDeleteBody = (no: number) => `ピン ${no} と書かれたメモを削除します。相手の画面からも消え、元に戻せません。`;
export const pinDeletedCount = (n: number, byClient?: number) => `削除されたピン ${n} 件${byClient ? `（うちお客様 ${byClient} 件）` : ''}`;
export const pinCountsText = (device: DesignPinDevice, here: number, all: number) => `未解決: このページ・${PIN_DEVICE_LABEL[device]} ${here} 件 ／ この版の全体 ${all} 件`;
export const pinEmptyHere = (device: DesignPinDevice, canWrite: boolean) =>
  `このページ（${PIN_DEVICE_LABEL[device]}）にはまだピンがありません。${canWrite ? '「ピンを置く」を押して、気になる場所をクリックしてください。' : ''}`;
export const pinCharCount = (n: number) => `${n}/${DESIGN_PIN_TEXT_MAX}`;
export const pinStudioBadge = (m: number) => `お客様の新しいメモ ${m} 件`;
export const pinStudioUnresolved = (n: number, revision: number) => `未解決 ${n} 件（第 ${revision} 版）`;
export const pinCardBadge = (n: number) => `ピン ${n}`;
export const pinOtherMore = (n: number) => `ほか ${n} か所`;
export const pinRevHeading = (revision: number, count: number) => `第 ${revision} 版 · ${count} 件`;
export const pinMarkerLabel = (no: number, side: DesignPinSide, resolved: boolean, text: string) =>
  `ピン ${no}、${PIN_SIDE_LABEL[side]}、${resolved ? '解決済み' : '未解決'}: ${Array.from(text).slice(0, 40).join('')}`;
export const pinPositionSpeech = (x: number, y: number) => `上から約 ${Math.round(y).toLocaleString('ja-JP')} px・左から約 ${Math.round(x).toLocaleString('ja-JP')} px`;
export const pinNewArrived = (n: number) => `新しいピンが ${n} 件あります`;

/** ポータルの区画の caption の末尾の 1 文（UX §9・OP-2）。0 件は「置ける」の案内 */
export function pinPortalLine(s: { unresolved: number; fresh: number }): string {
  return s.unresolved > 0
    ? `未解決のピンが ${s.unresolved} 件あります（新着 ${s.fresh} 件）。全画面表示で確認・追加できます。`
    : '全画面表示で、気になる場所にピンを置いてメモを残せます。';
}

/** 置けない理由 → 一覧の上の 1 行（無ければ null） */
export function pinReadOnlyText(reason: DesignPinReadOnlyReason | undefined): string | null {
  switch (reason) {
    case 'archived': return PIN_TEXT.archived;
    case 'draft': return PIN_TEXT.draftNotice;
    case 'adjusting': return PIN_TEXT.failState;
    case 'version-changed': return PIN_TEXT.failVersionChanged;
    case 'not-assigned': return PIN_TEXT.readOnly;
    case 'unavailable': return PIN_TEXT.loadError;
    default: return null;
  }
}
