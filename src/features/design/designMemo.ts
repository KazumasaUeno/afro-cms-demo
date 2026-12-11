// デザイン案ごとのメモ（スタッフが書き、お客様のポータルにも表示される）の純関数。
// demo・live・お客様ポータルが同じ判定を使う。型の import だけ（実体の依存なし）
import type { DesignId } from '@/types';

export const MEMO_MAX = 2000;
export const MEMO_LABEL = 'メモ（お客様のポータルにも表示されます）';
export const MEMO_CUSTOMER_LABEL = 'アフロからのメモ';

/** 表示順（案の並び） */
export const MEMO_VARIANTS: readonly DesignId[] = ['minimal', 'creative', 'premium'];

export type DesignMemoNotes = Partial<Record<DesignId, string>>;

/** 方向制御・ゼロ幅の文字（見た目と中身をずらせるので保存しない。サーバーも同じ集合を拒否する） */
const HIDDEN_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/;

/** 保存する形へ（CRLF→LF・前後の空白を除く）。空文字＝メモを消す */
export function normalizeMemo(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

export type MemoCheck = 'ok' | 'too-long' | 'invalid';

export function checkMemo(text: string): MemoCheck {
  const t = normalizeMemo(text);
  if (HIDDEN_CHARS.test(t)) return 'invalid';
  if ([...t].length > MEMO_MAX) return 'too-long';
  return 'ok';
}

export const MEMO_CHECK_TEXT: Record<Exclude<MemoCheck, 'ok'>, string> = {
  'too-long': `メモは ${MEMO_MAX} 文字までです`,
  invalid: '使えない文字（見えない制御文字）が含まれています',
};

/** カウンター用の文字数（保存する形での数え方） */
export const memoLength = (text: string): number => [...normalizeMemo(text)].length;

/** 変更があるか（保存済みの値と、保存する形で比べる） */
export function memoDirty(draft: string | undefined, saved: string | undefined): boolean {
  if (draft === undefined) return false;
  return normalizeMemo(draft) !== (saved ?? '');
}

/** お客様に出すメモ（空・空白だけの案は出さない。表示順は案の順） */
export function customerMemos(notes: DesignMemoNotes | null | undefined): { id: DesignId; text: string }[] {
  const out: { id: DesignId; text: string }[] = [];
  for (const id of MEMO_VARIANTS) {
    const t = notes?.[id];
    if (typeof t === 'string' && t.trim() !== '') out.push({ id, text: t });
  }
  return out;
}

/** demo の保存（空なら消す）。案以外のキー・長すぎる・見えない文字は受け付けず元のまま返す */
export function applyMemo(memos: DesignMemoNotes | undefined, id: DesignId, text: string): DesignMemoNotes | undefined {
  if (!MEMO_VARIANTS.includes(id) || checkMemo(text) !== 'ok') return memos;
  const t = normalizeMemo(text);
  const next: DesignMemoNotes = { ...(memos ?? {}) };
  if (t === '') delete next[id];
  else next[id] = t;
  return next;
}

/** 同時に別の人が保存していた（baseEditSeq が古い）。画面は入力を残して最新を見せる */
export class MemoConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoConflictError';
  }
}
