// デザイン案ごとのメモ（スタッフが書き、お客様のポータルにも表示される）の純関数。
// demo・live・お客様ポータルが同じ判定を使う。型の import だけ（実体の依存なし）
import type { DesignId } from '@/types';

export const MEMO_MAX = 2000;
export const MEMO_LABEL = 'メモ（お客様のポータルにも表示されます）';
export const MEMO_CUSTOMER_LABEL = 'アフロからのメモ';

/** 表示順（案の並び） */
export const MEMO_VARIANTS: readonly DesignId[] = ['minimal', 'creative', 'premium'];

export type DesignMemoNotes = Partial<Record<DesignId, string>>;

/**
 * 保存しない文字（制御文字・方向制御・ゼロ幅・行/段落区切り）。サーバー（functions/src/design/memo.ts）と同じ集合:
 * U+0000-0008, 000B-001F, 007F-009F, 200B-200F, 202A-202E, 2060-2069, FEFF, 2028, 2029, 061C, 180E（改行 LF とタブは許す）
 */
export const MEMO_FORBIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u2028\u2029\u061C\u180E]/;
const HIDDEN_CHARS = MEMO_FORBIDDEN_CHARS;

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

/* ---------- 入力中の下書き（案ごと。開始時の editSeq を持つ） ---------- */

export interface MemoDraft { text: string; /** 入力を始めた時点の design/memo の editSeq（保存はこの値を前提に送る） */ base: number; /** 入力のたびに増える（保存の完了が新しい入力を消さないための印） */ gen: number }
export type MemoDrafts = Partial<Record<DesignId, MemoDraft>>;

/** 入力: 下書きが無ければ今の editSeq を基準に始める。あれば基準は変えない */
export function editDraft(drafts: MemoDrafts, id: DesignId, text: string, currentSeq: number): MemoDrafts {
  const d = drafts[id];
  return { ...drafts, [id]: { text, base: d ? d.base : currentSeq, gen: (d?.gen ?? 0) + 1 } };
}

/** 保存の完了: 保存を始めた時点の下書き（gen）のままのときだけ消す。その間に打った文字・別の案の下書きは残す */
export function finishSave(drafts: MemoDrafts, id: DesignId, gen: number): MemoDrafts {
  const d = drafts[id];
  if (!d || d.gen !== gen) return drafts;
  const next = { ...drafts };
  delete next[id];
  return next;
}

/** 保存した直後の値（サーバーの購読が追いつくまで出す。editSeq が追いついたら捨てる） */
export interface MemoOptimistic { editSeq: number; notes: DesignMemoNotes }

export function mergeOptimistic(server: { notes: DesignMemoNotes; editSeq: number }, opt: MemoOptimistic | null): { notes: DesignMemoNotes; editSeq: number } {
  return opt && opt.editSeq > server.editSeq ? { notes: opt.notes, editSeq: opt.editSeq } : server;
}

/**
 * 自分の保存が成功した後の基準の更新。基準 B で保存して E が返り、E === B + 1（間に誰も保存していない）なら、
 * 基準が B のままの残りの下書き（保存中に打った続き・別の案の下書き）を E へ進める（自分の保存で競合しないように）。
 * E > B + 1（間に別の人が保存した）なら何もしない＝本当の競合は競合のまま
 */
export function rebaseDrafts(drafts: MemoDrafts, base: number, newSeq: number | null, savedId?: DesignId): MemoDrafts {
  if (newSeq === null || newSeq !== base + 1) return drafts;
  const next: MemoDrafts = {};
  for (const id of Object.keys(drafts) as DesignId[]) {
    const d = drafts[id]!;
    // 保存した案の残りの下書きは、いま保存した内容の続き（競合のあとの保存し直しでは最新を見ている）なので基準が古くても進める
    next[id] = d.base === base || id === savedId ? { ...d, base: newSeq } : d;
  }
  return next;
}

export type MemoSaveOutcome = { kind: 'saved'; editSeq: number | null; base?: number } | { kind: 'conflict'; message: string } | { kind: 'error'; message: string } | { kind: 'skipped' };

/**
 * 1 回の保存。基準（base）は下書きを始めた時点の値。競合のあとで利用者が最新を見て保存し直すとき（rebase）だけ、今の editSeq に更新する。
 * 検査に通らない・変更がない・読み込めていないときは送らない
 */
export async function runMemoSave(a: {
  id: DesignId; draft: MemoDraft | undefined; saved: string | undefined; currentSeq: number; rebase: boolean; unavailable: boolean;
  onSave: (id: DesignId, text: string, baseEditSeq: number) => Promise<number | void>;
}): Promise<MemoSaveOutcome & { gen?: number }> {
  const { draft } = a;
  if (!draft || a.unavailable || checkMemo(draft.text) !== 'ok' || !memoDirty(draft.text, a.saved)) return { kind: 'skipped' };
  const base = a.rebase ? a.currentSeq : draft.base;
  try {
    const seq = await a.onSave(a.id, normalizeMemo(draft.text), base);
    return { kind: 'saved', editSeq: typeof seq === 'number' ? seq : null, base, gen: draft.gen };
  } catch (e) {
    if (e instanceof MemoConflictError) return { kind: 'conflict', message: e.message, gen: draft.gen };
    return { kind: 'error', message: e instanceof Error ? e.message : '保存できませんでした。接続を確かめて、もう一度お試しください', gen: draft.gen };
  }
}
