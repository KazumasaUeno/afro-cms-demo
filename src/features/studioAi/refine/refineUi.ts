/**
 * 採用デザインの手直しの画面の文言と純関数（IMPL_PLAN_STUDIO_HTML_IO U9。REQ §5.1・§7.2・§7.5・§12・§12.1）。React・Firebase を import しない（単体テストが直接読む）。
 * ここの判定は表示の出し分けだけ。権限・状態・検査の正は callable（TX の値）と共有の純関数（normalizeRefineImport 等）。
 * 文言はお客様に出さない（お客様向けは「デザインの変更」。A-HIO-15）。社内の画面なので「手直し」を使う
 */
import { REFINE_LIMITS, REFINE_REASONS, type RefineReason } from '@/shared/ai/studioRefine';
import type { StudioSavedCode } from '@/shared/ai/studioAiSaved';
import type { RefineFixed } from '@/shared/ai/studioRefineHtml';

/* ---------- 役割（表示の出し分け。権限の実体はサーバー） ---------- */

/** write＝書き出し・取り込み・戻す・依頼ができる（admin・社内の担当開発者）／ view＝見るだけ（協力会社の担当開発者。D-1）／ none＝区画を出さない */
export type RefineViewer = 'write' | 'view' | 'none';

export function refineViewerOf(role: string, affiliation: unknown): RefineViewer {
  if (role === 'admin') return 'write';
  if (role === 'developer') return affiliation === 'internal' ? 'write' : 'view';
  return 'none';
}

/** 区画を出すか: 役割がある・承認済みの AI 版・状態が取れた・mode が off でない（状態の取得に失敗・形が違えば出さない＝承認の区画は今どおり出る） */
export function refineAreaOn(i: { viewer: RefineViewer; approved: boolean; aiVersion: boolean; mode: string | null | undefined }): boolean {
  return i.viewer !== 'none' && i.approved && i.aiVersion && (i.mode === 'internal' || i.mode === 'on');
}

export interface RefineButtons { export: boolean; import: boolean; revert: boolean; request: boolean; withdraw: boolean; proxy: boolean }

/** ボタンを出すか（出したうえで押せるかは usable）。協力会社（view）には 1 つも出さない */
export function refineButtons(i: { viewer: RefineViewer; admin: boolean; pending: boolean }): RefineButtons {
  const w = i.viewer === 'write';
  return { export: w, import: w && !i.pending, revert: w && !i.pending, request: w && !i.pending, withdraw: w && i.pending, proxy: w && i.admin && i.pending };
}

/* ---------- 文言 ---------- */

export const REFINE_TEXT = {
  title: '採用したデザインの手直し',
  lead: 'お客様が承認したデザインのページを、HTML ファイルで書き出して手直しし、取り込めます。手直しした内容は、再承認を依頼するまでお客様には見えません。',
  viewOnly: '協力会社の担当者は見るだけです（書き出し・取り込み・再承認の依頼は、アフロの管理者と社内の担当者が行います）。',
  secretNote: '書き出したファイルには、お客様のサイトの文章が含まれます。社外の AI サービスに貼り付けないでください。',
  tailwindNote: '手直しで使えるのは、ファイルの中の <style> と style 属性の CSS だけです。Tailwind の class を新しく書いても、見た目は作られません。',
  pagesLabel: '手直しするページ',
  noPages: '手直しできるページがありません',
  loading: '読み込んでいます…',
  statusFailed: '手直しの状態を読み込めませんでした。',
  unchanged: '承認のまま',
  changed: (k: number) => `手直し ${k} 版`,
  changedPill: '変更あり',
  current: '今の手直し',
  approvedVersion: '承認版',
  compare: '承認版と並べて比べる',
  compareOff: '比べるのをやめる',
  deviceLabel: '表示する幅',
  readFailed: 'このページの手直しを表示できません（保存された内容の確認に通りませんでした）。',
  readMissing: 'このページの手直しが見つかりません。',
  readFetchFailed: '読み込めませんでした。接続を確かめて、再読み込みしてください。',
  exportBtn: 'HTML を書き出す',
  exportDone: (name: string) => `${name} を書き出しました`,
  exportImagesMissing: (n: number) => `読めなかった画像が ${n} 枚あります（その枠は空のまま書き出しました）`,
  exportFailed: '書き出せませんでした。このページの保存内容を確認できません。',
  importBtn: 'HTML を取り込む',
  historyTitle: '手直しの履歴',
  historyBad: (n: number) => `履歴の一部（${n} 件）を表示できません`,
  historyFailed: '履歴を読み込めませんでした。再読み込みしてください',
  historyEmpty: 'まだ手直しはありません（承認のままです）',
  historyBase: '承認のまま（第 0 版）',
  /** 手直しを（代理で）承認した後は、第 0 版はもう「今の承認」ではない（12-15 QA） */
  historyFirstApproved: '最初の承認版（第 0 版）',
  approvedTag: '今の承認版',
  historyImport: '取り込み',
  historyRevert: (to: number) => (to === 0 ? '承認版へ戻した' : `${to} 版へ戻した`),
  nowTag: '今',
  revertBtn: 'この版に戻す',
  revertTitle: 'この版に戻しますか？',
  revertBody: '選んだ版と同じ内容の新しい版を積みます。履歴は消えません。',
  revertGo: '戻す',
  revertDone: '戻しました（新しい版を積みました）',
  revisionsLeft: (n: number) => (n <= 0 ? '新しい版を作れる上限に達しています' : `再承認の依頼は、あと ${n} 回までです`),
  /** 取り込みのダイアログ */
  importTitle: (label: string) => `「${label}」の HTML を取り込む`,
  importPick: 'HTML ファイルを選ぶ',
  importPickHint: 'この手直しのページを書き出した .html ファイル（10MB まで）を選びます。',
  importDrop: 'または、ここへ .html ファイルをドラッグ＆ドロップ',
  importDropOne: 'ファイルは 1 つだけドロップしてください',
  importChecking: '内容を確認しています…',
  importPreviewTitle: '取り込む内容（確認に通った HTML だけをここに表示します）',
  importBefore: '今の手直し',
  importAfter: '取り込む内容',
  importFixed: '自動で直した点',
  importNoAi: 'AI の点検はありません。内容は取り込む人が確認してください。',
  importContacts: (n: number) => `連絡先の形の文字が ${n} 件あります。取り込みでは置き換えませんが、再承認の確認画面では伏せて表示されます。`,
  importSame: '今の手直しと同じ内容です。取り込んでも新しい版は増えません。',
  importMarkOld: '書き出した後に別の手直しが取り込まれています。上書きしてよいことを確認しました',
  importConfirm: '取り込む内容を確認しました',
  importGo: '取り込む',
  importBusy: '取り込んでいます…',
  importDone: (k: number) => `取り込みました（手直し ${k} 版）`,
  importDoneSame: '今の手直しと同じ内容でした（新しい版は増えていません）',
  importFailedFallback: '取り込めませんでした。今の手直しは変わっていません。',
  importNetwork: '取り込めませんでした。今の手直しは変わっていません。接続を確かめて、もう一度お試しください。',
  cancel: 'キャンセル',
  close: '閉じる',
  /** 再承認の依頼 */
  requestTitle: '手直しの確認を依頼',
  requestLead: '変わったページを、お客様に「デザインの変更」として確認してもらいます。依頼の前に、変わったページを 1 つずつ確認してください。',
  requestNoChanges: '承認済みのデザインから変わったページがありません。',
  requestChangedTitle: '変わったページ',
  requestAck: (label: string) => `「${label}」の手直しの内容を確認しました`,
  requestContacts: (n: number) => `連絡先の形の文字が ${n} 件あります。確認画面では伏せて表示されます。`,
  requestBtn: '手直しの確認を依頼する',
  requestBusy: '依頼しています…',
  requestDone: '手直しの確認をお客様へ依頼しました',
  requestDoneSame: 'すでに同じ内容で依頼済みです',
  requestBlocksTitle: 'いまは依頼できません',
  requestUnreadable: (label: string) => `表示できないページがあります: ${label}`,
  requestAckNeeded: '変わったページをすべて確認すると依頼できます',
  pendingTitle: 'お客様の確認待ち',
  pendingCustomer: 'お客様のポータルに「デザインの変更」として出ています。',
  pendingDemo: 'デモのため保存していません（本番では、お客様のポータルに「デザインの変更」として出ます）。',
  pendingInternal: 'お客様には見えません（社内の確認用です）。代理で承認すると、承認済みのデザインが更新されます。',
  pendingChanged: (n: number) => `変更のあるページ: ${n} ページ`,
  withdrawBtn: '依頼を取り下げる',
  withdrawTitle: '手直しの確認の依頼を取り下げますか？',
  withdrawBody: '取り下げると、承認済みのデザインは今のまま・手直しの続きができます。理由はお客様にも表示されます。',
  withdrawLabel: '取り下げる理由',
  withdrawGo: '取り下げる',
  withdrawDone: '手直しの確認の依頼を取り下げました',
  proxyBtn: '代理で承認',
  proxyTitle: 'お客様の代わりに手直しを承認しますか？',
  proxyBody: '承認済みのデザインが、手直しした内容に更新されます。代理で承認した記録（あなたの名前・理由・日時）が残ります。',
  proxyLabel: '代理で承認する理由',
  proxyGo: '代理で承認する',
  proxyDone: '手直しを代理で承認しました',
  /** 制作パネル（U10） */
  buildPending: 'デザインの変更をお客様が確認中です',
  buildPendingBody: 'お客様の確認が終わるまで、制作の完了の宣言・承認の依頼・承認はできません。取り下げると制作を進められます。',
  buildWithdrawBtn: '手直しの依頼を取り下げる',
} as const;

/** 失敗の reason → 文言（REQ §5.1・§7.5・§9A.3・§12.1。全語彙に 1 つずつ。画面が reason を出す唯一の表） */
export const REFINE_REASON_TEXT: Record<RefineReason, string> = {
  'not-approved': 'デザインが承認されると使えます',
  'legacy-version': '旧方式のデザインです。手直しはできません',
  'base-not-approved': 'この手直しの元の承認は外れています',
  'refine-pending': 'お客様の確認待ちです。取り下げてから手直ししてください',
  archived: 'アーカイブ中の案件は見るだけです',
  'build-locked': '制作の確認を依頼中・承認済みです。制作を戻してから手直ししてください',
  'permission-denied': 'この操作ができるのは、アフロの管理者と社内の担当者だけです',
  'state-moved': '別の操作で変わりました。読み込み直してください',
  disabled: '手直しの機能は今は使えません',
  'rate-limited': '短い間に操作が続きました。少し待ってからもう一度お試しください',
  shape: 'HTML として読めません。ファイルを確かめてください',
  'too-large': '大きすぎます（画像を除いて 300KB まで）',
  'too-complex': '内容が複雑すぎて確認できません。分けて手直ししてください',
  'not-confirmed': '「取り込む内容を確認しました」にチェックを入れてください',
  'unsafe-html': '使えない書き方が含まれています',
  'no-csp': '安全のための設定を入れられませんでした。ファイルの <head> を確かめてください',
  'image-new': '新しい画像は取り込めません。承認されたデザインの画像だけ使えます',
  'image-missing': '使えない画像が含まれています',
  'no-changes': '承認済みのデザインから変わったページがありません',
  'pages-not-ready': '表示できないページがあります',
  'checks-unacknowledged': '変わったページをすべて確認してください',
  'sitemap-changed': 'サイトマップが変わっています。3 案からやり直してください',
  state: '今の状態ではこの操作はできません。読み込み直してください',
  'revision-limit': '新しい版を作れる上限に達しました',
  'design-refine-pending': REFINE_TEXT.buildPending,
  'not-customer-visible': 'この版はお客様に見えない設定です',
  'history-full': 'このページの履歴が上限（50 版）に達しました',
  'request-reuse': '同じ操作の識別子が別の内容で使われました。画面を読み込み直してください',
};

/** reason → 文言（語彙に無ければ null＝画面は汎用の文を出す） */
export const refineReasonText = (reason: RefineReason | null | undefined): string | null => (reason ? REFINE_REASON_TEXT[reason] ?? null : null);

/** 検査の詳細コード → 文言（REQ §7.5。全コードに 1 つずつ） */
export const REFINE_CODE_TEXT: Record<StudioSavedCode, string> = {
  shape: 'HTML の形が読み取れません',
  variant: '案の種類が合いません',
  slot: '保存先の指定が合いません',
  'html-type': 'HTML ではない内容です',
  'too-large': '大きすぎます（画像を除いて 300KB まで）',
  'bytes-mismatch': '内容の大きさが合いません',
  'hash-mismatch': '内容の確認用の値が合いません',
  script: '動く処理（script）は使えません。削除してから取り込んでください',
  'event-handler': '動く処理（onclick 等）は使えません。削除してから取り込んでください',
  'unreadable-lt': 'タグとして読めない書き方があります',
  'bad-tag': '使えないタグ（iframe・object 等）が含まれています',
  'external-url': '外部のファイル・画像・フォントへの参照は使えません',
  'js-url': '使えない書き方（javascript: 等）が含まれています',
  'no-csp': '安全のための設定が見つかりません',
  form: '入力欄・送信ボタンは使えません',
  'svg-active': '動く SVG は使えません',
  'svg-use': '使えない SVG の書き方が含まれています',
  'svg-data': '使えない SVG の書き方が含まれています',
  target: 'target 属性は使えません',
};

export const refineCodeText = (code: string): string => (REFINE_CODE_TEXT as Record<string, string>)[code] ?? `使えない書き方が含まれています（${code.slice(0, 40)}）`;

/** 自動で直した点 → 文言（書き出しの印の除去は出さない） */
export const REFINE_FIXED_TEXT: Record<RefineFixed, string> = {
  comment: 'コメントを取り除きました',
  'unreadable-lt': 'タグとして読めない < を文字に直しました',
  'meta-http-equiv': '安全のための設定（meta http-equiv）を入れ直しました',
  link: '外のファイルを読む <link> を取り除きました',
  csp: '安全のための設定（CSP）を入れました',
  links: 'リンクを飾りにしました',
  'form-controls': '入力欄・ボタンを飾りにしました',
};
export const refineFixedText = (f: string): string => (REFINE_FIXED_TEXT as Record<string, string>)[f] ?? f;

/** 取り込み・戻す・依頼の失敗 → 画面の文（reason・検査コード・通信失敗） */
export interface RefineFailureView { reason: RefineReason | null; codes: readonly string[]; network: boolean }
export function refineFailureLines(f: RefineFailureView, fallback: string = REFINE_TEXT.importFailedFallback): string[] {
  if (f.network) return [REFINE_TEXT.importNetwork];
  const head = refineReasonText(f.reason);
  const codes = [...new Set(f.codes)].slice(0, 5).map(refineCodeText);
  if (f.reason === 'unsafe-html' && codes.length > 0) return codes;
  return head ? [head, ...codes] : codes.length > 0 ? codes : [fallback];
}

/* ---------- 取り込みのファイルの事前の検査（B-1〜B-4。使いやすさのため。安全の根拠にしない。サーバーが全部やり直す） ---------- */

export type PrecheckResult = { ok: true; text: string } | { ok: false; message: string };

const BINARY_MAGIC: readonly (readonly number[])[] = [
  [0x25, 0x50, 0x44, 0x46], // %PDF
  [0x50, 0x4b, 0x03, 0x04], // ZIP
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0x47, 0x49, 0x46, 0x38], // GIF
  [0xff, 0xd8, 0xff], // JPEG
  [0x52, 0x49, 0x46, 0x46], // RIFF（WebP 等）
  [0x1f, 0x8b], // gzip
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0x4d, 0x5a], // MZ
];
const startsWith = (b: Uint8Array, m: readonly number[]) => b.length >= m.length && m.every((x, i) => b[i] === x);
const NOT_UTF8 = '文字コードは UTF-8 で保存してください';

/**
 * ドロップされたファイル（TODO 0.65.0 の D&D）。1 つだけ受け付ける（0 個・2 個以上は文言を返す）。中身の検査は選んだときと同じ pick → refinePrecheck
 */
export function refineDroppedFile<F>(files: ArrayLike<F> | null | undefined): { ok: true; file: F } | { ok: false; message: string } {
  if (!files || files.length !== 1) return { ok: false, message: REFINE_TEXT.importDropOne };
  return { ok: true, file: files[0] };
}

export const refineFileNameOk = (name: string): boolean => /\.html?$/i.test(name.trim());

export function refinePrecheck(name: string, bytes: Uint8Array): PrecheckResult {
  if (!refineFileNameOk(name)) return { ok: false, message: 'HTML ファイル（.html）を選んでください' };
  if (bytes.length > REFINE_LIMITS.fileBytes) return { ok: false, message: 'ファイルが大きすぎます（10MB まで）' };
  if (bytes.length === 0) return { ok: false, message: 'HTML として読めません' };
  // UTF-16 の BOM は UTF-8 ではない（NUL を含むのでバイナリの判定より先に見る。UTF-8 の BOM は後で外す）
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return { ok: false, message: NOT_UTF8 };
  if (BINARY_MAGIC.some((m) => startsWith(bytes, m)) || bytes.includes(0)) return { ok: false, message: 'HTML として読めません' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, message: NOT_UTF8 };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // <meta charset> が utf-8 以外なら拒否（先頭のヘッダ部分だけ見る）
  const head = text.slice(0, 4096);
  const cs = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([A-Za-z0-9_-]+)/i.exec(head) ?? /<meta\b[^>]*http-equiv\s*=\s*["']?content-type["']?[^>]*charset\s*=\s*([A-Za-z0-9_-]+)/i.exec(head);
  if (cs && !/^utf-?8$/i.test(cs[1])) return { ok: false, message: NOT_UTF8 };
  return { ok: true, text };
}

/** 書き出しの印（B-6）と今の手直しの突き合わせ。reject＝別のページ・別のデザインのファイル／confirm＝印が無い・元の sha が今と違う（上書きの確認が要る）／ok */
export function refineMarkCheck(mark: { rootRevision: number; pageKey: string; sha: string } | null, now: { rootRevision: number | null; pageKey: string; curSha: string }): 'ok' | 'confirm' | 'reject-page' | 'reject-root' {
  if (!mark) return 'confirm';
  if (mark.pageKey !== now.pageKey) return 'reject-page';
  if (now.rootRevision !== null && mark.rootRevision !== now.rootRevision) return 'reject-root';
  return mark.sha === now.curSha ? 'ok' : 'confirm';
}
export const REFINE_MARK_REJECT: Record<'reject-page' | 'reject-root', string> = {
  'reject-page': '別のページのファイルです',
  'reject-root': '別のデザインの版のファイルです。今のデザインから書き出し直してください',
};

/* ---------- ページ一覧・再承認の依頼 ---------- */

export interface RefinePageRowView { pageKey: string; label: string; cur: number; changed: boolean; text: string }

export function refinePageRows(pages: readonly { pageKey: string; cur: number; curSha: string; prevSha: string }[], labelOf: (k: string) => string): RefinePageRowView[] {
  return pages.map((p) => {
    const changed = p.curSha !== p.prevSha;
    return { pageKey: p.pageKey, label: labelOf(p.pageKey), cur: p.cur, changed, text: p.cur === 0 ? REFINE_TEXT.unchanged : changed ? REFINE_TEXT.changed(p.cur) : `${REFINE_TEXT.changed(p.cur)}（承認と同じ内容）` };
  });
}

/** 確認（ack）の状態。ページごとに「確認した時点の sha」を持つ＝その後に手直しが変わったら確認は無効（ack は {pageKey, sha}。SO-SEC-HIO-14） */
export type RefineAcks = Readonly<Record<string, string>>;

export function refineAckList(changed: readonly { pageKey: string; curSha: string }[], acks: RefineAcks): { pageKey: string; curSha: string }[] | null {
  if (changed.length === 0) return null;
  return changed.every((p) => acks[p.pageKey] === p.curSha) ? changed.map((p) => ({ pageKey: p.pageKey, curSha: p.curSha })) : null;
}

/** 依頼ボタンを押せない理由（文字で出す。空なら押せる） */
export function refineRequestBlocks(i: { usable: boolean; reason: RefineReason | null; changedCount: number; unreadable: readonly string[]; allAcked: boolean; revisionsLeft: number }): string[] {
  const out: string[] = [];
  if (!i.usable) out.push(refineReasonText(i.reason) ?? REFINE_REASON_TEXT.state);
  if (i.changedCount === 0) out.push(REFINE_TEXT.requestNoChanges);
  for (const l of i.unreadable) out.push(REFINE_TEXT.requestUnreadable(l));
  if (i.changedCount > 0 && !i.allAcked) out.push(REFINE_TEXT.requestAckNeeded);
  if (i.revisionsLeft <= 0) out.push(REFINE_REASON_TEXT['revision-limit']);
  return out;
}

/** 残りの版が少ないときだけ出す（P-19。revisionsLeftWarn 以下） */
export const refineRevisionsLeftNote = (left: number | null | undefined): string | null => (typeof left === 'number' && left <= REFINE_LIMITS.revisionsLeftWarn ? REFINE_TEXT.revisionsLeft(left) : null);

/** 履歴の 1 行の文言 */
export function refineRevLabel(r: { k: number; origin: 'import' | 'revert'; revertTo?: number }): string {
  return r.origin === 'revert' ? `${REFINE_TEXT.changed(r.k)}（${REFINE_TEXT.historyRevert(r.revertTo ?? 0)}）` : `${REFINE_TEXT.changed(r.k)}（${REFINE_TEXT.historyImport}）`;
}

/**
 * 履歴の行の見出し（12-15 QA: 手直しを承認した後も第 0 版が「承認のまま」と出ていた）。
 * 今の承認版（prevSha）が第 0 版（rootSha）と違えば、第 0 版は「最初の承認版」、prevSha と同じ内容の行のうち一番新しい行に「今の承認版」の印を付ける。
 * 見た目だけ（系列・版の番号は変えない）
 */
export function refineHistoryRows(
  page: { rootSha: string; prevSha: string },
  revs: readonly { k: number; htmlSha: string; origin: 'import' | 'revert'; revertTo?: number; at?: string }[],
): { k: number; sha: string; label: string; at: string; approved: boolean }[] {
  const moved = page.prevSha !== page.rootSha;
  const approvedK = moved ? revs.reduce((m, r) => (r.htmlSha === page.prevSha && r.k > m ? r.k : m), -1) : 0;
  return [
    { k: 0, sha: page.rootSha, label: moved ? REFINE_TEXT.historyFirstApproved : REFINE_TEXT.historyBase, at: '', approved: false }, // 第 0 版の「承認のまま」は見出しで表す（印は付けない）
    ...revs.map((r) => ({ k: r.k, sha: r.htmlSha, label: refineRevLabel(r), at: refineAtText(r.at), approved: moved && r.k === approvedK })),
  ];
}

export function refineAtText(at: string | undefined): string {
  if (!at) return '';
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* ---------- 制作パネル（U10。P-17・P-21） ---------- */

/** design.refine が依頼中のときの制作パネルの見せ方。取り下げは admin・社内の担当（mode に依らない＝P-21） */
export function buildRefineGate(i: { refineRequested: boolean; role: string; affiliation: unknown }): { pending: boolean; text: string; canWithdraw: boolean } {
  const staff = i.role === 'admin' || (i.role === 'developer' && i.affiliation === 'internal');
  return { pending: i.refineRequested, text: REFINE_TEXT.buildPending, canWithdraw: i.refineRequested && staff };
}

/** 語彙の全件に文言があるか（テスト用） */
export const refineReasonsMissingText = (): string[] => REFINE_REASONS.filter((r) => !REFINE_REASON_TEXT[r]);
