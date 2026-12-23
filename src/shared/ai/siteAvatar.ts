/**
 * AI 生成サイトへの AgentBase（agent-base-single。以下 abs）アバターの埋め込み（docs/design/REQ_SITE_AVATAR.md・IMPL_PLAN_SITE_AVATAR.md）。
 * 画面（src/features/present/live/）と functions（setPresentAvatar）が同じ検査を使う（scripts/gen-ai-shared.mjs が functions へ写す）。
 * - オリジンはコードの定数だけ（データ・入力・location から組み立てない。REQ C1 / P-1）
 * - 紐づけに保存するのは publicId だけ。タグは描画時に DOM API で作る（C2・R-02）
 */

/** abs のオリジン（LA-5。[FACT] 2026-12-11 `curl -I https://agent-base-single.vercel.app/widget.js` → 200） */
export const ABS_ORIGIN = 'https://agent-base-single.vercel.app';

/** 枠サイト（Firebase Hosting の別サイト。P-1: 作ったサイト ID を直書き。projectId から組み立てない） */
export const FRAME_SITE_ID = 'afro-cms-4a6ff-frame';
export const FRAME_ORIGIN_PROD = `https://${FRAME_SITE_ID}.web.app`;
/** エミュレータ・E2E（scripts/serve-frame.mjs。5180 は vite dev が使うので 5182。P-2） */
export const FRAME_ORIGIN_EMULATOR = 'http://127.0.0.1:5182';
export const FRAME_PATH = '/after.html';

/** 枠の shell が受け付ける CMS（親）のオリジン（本番）。エミュレータ用は serve-frame.mjs が差し替えた shell にだけ入れる（P-2） */
export const CMS_ORIGINS_PROD = Object.freeze(['https://afro-cms-4a6ff.web.app', 'https://afro-cms-4a6ff.firebaseapp.com']);

/**
 * 紐づけありの枠の sandbox（§5.1。allow-same-origin / allow-top-navigation* / allow-modals は付けない）。
 * allow-forms はチャットの送信に要る（2026-12-22）: widget は form の submit イベントで送る。無いとブラウザがイベントごと止める。
 * フォームの外部送信は枠の CSP form-action 'none' と shell.js の form 除去で止める（この 2 つを外さない）
 */
export const AVATAR_FRAME_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';

/** ready を待つ時間（LA-3。iframe の load から数える。P-9） */
export const AVATAR_READY_TIMEOUT_MS = 5_000;

/** 親 ⇔ 枠のメッセージの type（P-9: 中身は type・html・agentId だけ） */
export const AVATAR_MSG = Object.freeze({ ready: 'afro:frame-ready', render: 'afro:after', mark: 'afro:mark' });

/** abs の publicId の形式（[FACT] agent-base-single/src/widget/main.ts:35,112 の /^[A-Za-z0-9]{10}$/。V-01） */
export const AVATAR_ID_RE = /^[A-Za-z0-9]{10}$/;

export const isAvatarId = (v: unknown): v is string => typeof v === 'string' && AVATAR_ID_RE.test(v);

/** V-06 の文言 */
export const AVATAR_TEXT = Object.freeze({
  invalid: 'AgentBase の公開 ID（半角英数字 10 文字）を入力してください',
  tag: 'ID の 10 文字だけを入力してください（埋め込みタグ全体ではなく、data-agent-id の値です）',
});

export type AvatarInputResult =
  | { ok: true; publicId: string | null }
  | { ok: false; message: string };

/**
 * 入力欄の値 → 保存する値（V-01〜V-03）。前後の空白だけ取り除く。空なら解除（null）。
 * 全角は変換しない。タグを貼られても中から取り出さない（A-04）
 */
export function checkAvatarInput(raw: unknown): AvatarInputResult {
  if (raw === null || raw === undefined) return { ok: true, publicId: null };
  if (typeof raw !== 'string') return { ok: false, message: AVATAR_TEXT.invalid };
  const v = raw.trim();
  if (v === '') return { ok: true, publicId: null };
  if (/<\s*script|data-agent-id/i.test(v)) return { ok: false, message: AVATAR_TEXT.tag };
  if (!AVATAR_ID_RE.test(v)) return { ok: false, message: AVATAR_TEXT.invalid };
  return { ok: true, publicId: v };
}

/** run・案件に保存する紐づけ（N-06）。型の正は presentContract.ts（契約は import を持たない決まりのため、こちらが再 export する） */
export type { SiteAvatarLink } from './presentContract';

/** 描画時の再検査（V-04・AC-AV-06）。保存後に壊れた値があってもタグを作らない */
export function avatarIdOf(doc: { avatar?: unknown } | null | undefined): string | null {
  const a = doc?.avatar;
  if (!a || typeof a !== 'object') return null;
  const id = (a as { publicId?: unknown }).publicId;
  return isAvatarId(id) ? id : null;
}
