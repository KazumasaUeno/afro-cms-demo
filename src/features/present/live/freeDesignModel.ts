/**
 * 0.66.0 ヒアリングの「自由設計」（自由記述＋写真）の画面のモデル（docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md §5）。
 * 純粋関数だけ（React・Firebase・DOM を import しない。tests/unit/presentFreeDesign.test.mjs が直接 import する）。
 * - 自由記述: validatePresentFreeDesign（サーバーと同じ検査）。空は送らない（freeDesign を省く＝今まで通り）
 * - 写真: setPresentPhoto はメタだけの更新ができない（data が無い＝削除）。種類・使い方を変えたら手元の画像（base64）ごと送り直す
 * - 画像は WebP に圧縮して ≤ photoBytes。入らなければ品質を段階的に下げ、下限でも入らなければ失敗（理由を画面に出す）
 */
import {
  PRESENT_FREE_DESIGN_LIMITS,
  presentPhotoId,
  presentPhotoImages,
  validatePresentFreeDesign,
  validatePresentPhotoUsage,
  type PresentErrorCode,
  type PresentPhotoKind,
  type PresentPhotoMeta,
} from '@/shared/ai/presentContract';
import type { AfterPhotos } from './afterImages';

export const FREE_DESIGN_TEXT = {
  title: '自由設計',
  hint: '色・雰囲気・載せたい要素・動き・参考にしたいことなど自由に。AIが読み取って3案に反映します',
  /** 自由記述の注意（SEC MEDIUM-2。自由記述は伏せ字のうえで外部 AI へ送る。入力欄のすぐ上に出す） */
  textNotice: '個人名・連絡先・社外秘は書かないでください（外部AIへ送信されます）',
  photosTitle: '写真・ロゴ（任意）',
  photosHint: `${PRESENT_FREE_DESIGN_LIMITS.photosMax}枚まで。デザインAIへ画像を送り、デザイン案に使います`,
  /** 注意書き（PRESENT_NEW_SITE_INFO_NOTICE と同じ趣旨。人が写る写真は本人の了承があるものだけ） */
  photosNotice: '人が写っている写真は、ご本人の了承があるものだけを選んでください',
  add: '写真を追加',
  usageLabel: 'どこで使うか（例：トップのメイン画像）',
  remove: '削除',
  uploading: '送信中…',
  kindLabels: { photo: '写真', logo: 'ロゴ' } as Record<PresentPhotoKind, string>,
} as const;

/**
 * 2026-12-18 岸本さん: 自由設計の入力欄に最初から入れておく見出し（例文ではなくテンプレート。黒文字・消さなくてよい）。
 * 新しい run と、保存済みの自由記述が無い run の初期値。手を入れずに送ったら「自由記述なし」と同じに扱う（freeDesignForSubmit）
 */
export const FREE_DESIGN_TEMPLATE = [
  'サイトの目的についての補足：', '・', '・',
  'ターゲットについての補足：', '・', '・',
  'デザインやブランドコンセプトについての補足：', '・', '・',
  'サイトの演出・ギミックについての補足：', '・', '・',
].join('\n');

/** テンプレートの見出しと空の「・」だけ（＝何も書いていない）か */
export function isFreeDesignUntouched(text: string): boolean {
  const heads = new Set(FREE_DESIGN_TEMPLATE.split('\n').filter((l) => l !== '・'));
  return text.split(/\r?\n/).every((l) => { const t = l.trim(); return t === '' || t === '・' || heads.has(t); });
}

/** 自由記述の残り字数の表示と、送れない理由（null = 送れる） */
export function freeDesignError(text: string): string | null {
  if (text.trim() === '') return null;
  const v = validatePresentFreeDesign(text);
  if (v.ok) return null;
  if (v.reason === 'too-long') return `自由設計は${PRESENT_FREE_DESIGN_LIMITS.textMax.toLocaleString('ja-JP')}字までです`;
  return '自由設計に使えない文字（見えない制御文字など）が含まれています';
}

/** submit の freeDesign（空・空白だけ＝省く。検査に通らなければ undefined＝送信を止めるのは freeDesignError の側） */
export function freeDesignForSubmit(text: string): string | undefined {
  if (isFreeDesignUntouched(text)) return undefined;
  const v = validatePresentFreeDesign(text);
  return v.ok && v.value !== '' ? v.value : undefined;
}

export const freeDesignCounter = (text: string): string =>
  `${text.length.toLocaleString('ja-JP')} / ${PRESENT_FREE_DESIGN_LIMITS.textMax.toLocaleString('ja-JP')}字`;

/** 写真の使い方の送れない理由（null = 送れる） */
export function photoUsageError(usage: string): string | null {
  const v = validatePresentPhotoUsage(usage);
  if (v.ok) return null;
  if (v.reason === 'too-long') return `使い方は${PRESENT_FREE_DESIGN_LIMITS.usageMax}字までです`;
  return '使い方に改行や見えない文字は使えません';
}

/**
 * 画面の写真 1 枠。src = 表示と After 用の data URL、data = 送り直し用の base64（接頭辞なし）。
 * sentKind / sentUsage = サーバーにある値（違えば送り直しが要る）
 */
export interface PhotoForm {
  slot: number;
  kind: PresentPhotoKind;
  usage: string;
  src: string | null;
  sentKind: PresentPhotoKind | null;
  sentUsage: string | null;
  busy: boolean;
  error: string | null;
}

/** run.photos と読み込んだ画像（slot → data URL）から枠を作る（戻ったとき・開き直したとき） */
export function photoFormsOf(photos: readonly PresentPhotoMeta[] | null | undefined, srcs: ReadonlyMap<number, string>): PhotoForm[] {
  return [...(photos ?? [])]
    .sort((a, b) => a.slot - b.slot)
    .map((p) => ({ slot: p.slot, kind: p.kind, usage: p.usage, src: srcs.get(p.slot) ?? null, sentKind: p.kind, sentUsage: p.usage, busy: false, error: null }));
}

/** 空いている一番小さい slot（無ければ null＝追加できない） */
export function nextPhotoSlot(forms: readonly Pick<PhotoForm, 'slot'>[]): number | null {
  const used = new Set(forms.map((f) => f.slot));
  for (let s = 0; s < PRESENT_FREE_DESIGN_LIMITS.photosMax; s++) if (!used.has(s)) return s;
  return null;
}

/** 種類・使い方がサーバーの値と違う（送り直しが要る）枠 */
export const photoNeedsResend = (f: PhotoForm): boolean => f.src !== null && (f.kind !== f.sentKind || f.usage.trim() !== (f.sentUsage ?? ''));

/** data URL → base64（接頭辞なし）。形が違えば null */
export function photoBase64Of(src: string): string | null {
  const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  return m ? m[1] : null;
}

/** 写真の失敗の日本語（setPresentPhoto の details.code） */
export function photoErrorMessage(code: PresentErrorCode): string {
  switch (code) {
    case 'bad-request': return 'この画像は使えません（送る前に WebP へ変換できなかったか、大きすぎます。別の PNG・JPEG・WebP の画像をお試しください）';
    case 'not-found': return 'このライブ提案が見つかりません。最初からやり直してください';
    case 'deleting': return 'このライブ提案は削除中です';
    case 'answers-locked': return '3案を作り始めた後は写真を変えられません';
    case 'permission-denied': return '写真を送る権限がありません（管理者でログインしてください）';
    case 'offline': return 'オフラインのため送れませんでした。接続を確かめてもう一度お試しください';
    default: return '写真を送れませんでした。もう一度お試しください';
  }
}

/** After の材料（run.photos の目録＋読み込んだ画像）。写真が無ければ null */
export function afterPhotosOf(photos: readonly PresentPhotoMeta[] | null | undefined, srcs: ReadonlyMap<number, string> | null | undefined): AfterPhotos | null {
  if (!photos || photos.length === 0 || !srcs || srcs.size === 0) return null;
  const byId = new Map<number, string>();
  for (const p of photos) {
    const src = srcs.get(p.slot);
    if (src) byId.set(presentPhotoId(p.slot), src);
  }
  return byId.size ? { images: presentPhotoImages(photos), srcs: byId } : null;
}

// ---------------------------------------------------------------------------
// 圧縮（canvas の処理は photoCompress.ts。ここは大きさと品質の決め方だけ）
// ---------------------------------------------------------------------------

/** 長辺を longEdge 以下に（拡大しない。1px 未満にしない） */
export function scaledSize(w: number, h: number, longEdge: number = PRESENT_FREE_DESIGN_LIMITS.photoLongEdge): { w: number; h: number } {
  const r = Math.min(1, longEdge / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * r)), h: Math.max(1, Math.round(h * r)) };
}

/** 試す品質（既定 0.82 から 0.1 ずつ、下限 0.5。それより下は見た目が崩れるので失敗にする） */
export const PHOTO_QUALITY_STEPS: readonly number[] = [PRESENT_FREE_DESIGN_LIMITS.photoWebpQuality, 0.72, 0.62, 0.5];

export type EncodeResult<T> = { ok: true; value: T; quality: number } | { ok: false; reason: 'too-large' | 'encode-failed' };

/** 品質を下げながら上限以内に入る最初の結果を返す（encode は 1 回ずつ。null = その品質で作れなかった） */
export async function encodeWithinLimit<T extends { size: number }>(
  encode: (quality: number) => Promise<T | null>,
  limit: number = PRESENT_FREE_DESIGN_LIMITS.photoBytes,
  steps: readonly number[] = PHOTO_QUALITY_STEPS,
): Promise<EncodeResult<T>> {
  let made = false;
  for (const q of steps) {
    const out = await encode(q);
    if (!out) continue;
    made = true;
    if (out.size <= limit) return { ok: true, value: out, quality: q };
  }
  return { ok: false, reason: made ? 'too-large' : 'encode-failed' };
}

export const COMPRESS_ERROR_TEXT: Record<'too-large' | 'encode-failed' | 'not-image', string> = {
  'too-large': `画像を${Math.round(PRESENT_FREE_DESIGN_LIMITS.photoBytes / 1024)}KB以下に縮められませんでした。別の画像を選んでください`,
  'encode-failed': 'この画像を読み込めませんでした（このブラウザーが WebP に変換できない可能性があります）',
  'not-image': '画像ファイルを選んでください',
};
