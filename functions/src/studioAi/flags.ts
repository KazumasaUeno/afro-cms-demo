/**
 * デザインスタジオ AI のフラグ（IMPL_PLAN L-1・M5。DATA §9）。既存の AI_DESIGN_MODE・generationAllowed とは別（internal＝合成データだけ、の意味を変えない）。
 * STUDIO_AI_MODE: off | internal | on（SO-D0）。internal＝全案件で生成・社内の確認（admin の依頼・代理承認）だけ。お客様には AI 版を見せない（SO-INT。12-13 に許可リストの判定をやめた）／on＝全案件で生成し、お客様へ AI 版を依頼できる。未設定・不明は off（fail-closed）
 * STUDIO_AI_PROJECT_ALLOWLIST: 読むだけで何も判定しない（SO-INT で廃止。後方互換のため設定は残してよい。値があれば起動時に無視した旨を warn）
 */
import { defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { parseAllowlist } from '../ai/flags';

export type StudioAiMode = 'off' | 'internal' | 'on';
export interface StudioAiFlags { mode: StudioAiMode; allowlist: string[] }

let allowlistWarned = false;
const modeParam = defineString('STUDIO_AI_MODE', { default: 'off' });
const allowlistParam = defineString('STUDIO_AI_PROJECT_ALLOWLIST', { default: '' });

export function parseStudioMode(raw: unknown): StudioAiMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'internal' || v === 'on' ? v : 'off';
}

/** 関数の中でだけ呼ぶ */
export function readStudioAiFlags(): StudioAiFlags {
  const allowlist = parseAllowlist(allowlistParam.value());
  if (allowlist.length > 0 && !allowlistWarned) { allowlistWarned = true; logger.warn('studioAi.allowlist.ignored', { event: 'studioAi.allowlist.ignored', count: allowlist.length }); }
  return { mode: parseStudioMode(modeParam.value()), allowlist: parseAllowlist(allowlistParam.value()) };
}

/** この案件でスタジオ AI が有効か（admin の判定とは別） */
export const studioAiEnabled = (flags: { mode?: unknown } | undefined, _pid?: string): boolean => flags?.mode === 'on' || flags?.mode === 'internal';

/** お客様へ AI 版を依頼・表示できるか（on だけ。internal は不可。版の customerVisible の元）。admin の判定とは別 */
export const studioAiCustomerEnabled = (flags: { mode?: unknown } | undefined): boolean => flags?.mode === 'on';

/** 生成系（開始・案の型の作り直し）を許すか: admin（token の役割）かつ有効。呼び出し側は TX の中で assertActiveAccount も行う */
export function studioAiGenerationAllowed(flags: StudioAiFlags, role: string, pid: string): boolean {
  return role === 'admin' && studioAiEnabled(flags, pid);
}

/**
 * STUDIO_AI_IMAGES: off | on（IMPL_PLAN_STUDIO_IMAGES_PINS U0。既定 off・不明は off＝fail-closed）。off なら画像の取得・保存を一切しない（AC-I-20）。
 * defineString なので値の変更・戻しは functions の再 deploy が要る。on は deploy 関門（scripts/deploy-firebase.mjs checkStudioImagesGuard）が法務の行を確かめる
 */
export type StudioImagesMode = 'off' | 'on';
const imagesParam = defineString('STUDIO_AI_IMAGES', { default: 'off' });

export function parseStudioImages(raw: unknown): StudioImagesMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'on' ? 'on' : 'off';
}

/** 関数の中でだけ呼ぶ */
export function readStudioImagesMode(): StudioImagesMode { return parseStudioImages(imagesParam.value()); }

/** 画像を取得・保存してよいか: 画像の関門が on かつ スタジオ AI 自体が有効（mode が off の間は画像も動かさない） */
export const studioImagesEnabled = (flags: { mode?: unknown } | undefined, images: unknown): boolean => images === 'on' && (flags?.mode === 'on' || flags?.mode === 'internal');

/**
 * STUDIO_HTML_IO: off | internal | on（IMPL_PLAN_STUDIO_HTML_IO U0・P-13・DATA §5。既定 off・不明は off＝fail-closed）。
 * defineString なので値の変更・戻しは functions の再 deploy が要る。関門（綴り違いで throw・on は法務の行が必須）は scripts/deploy-firebase.mjs（U7）
 */
export type StudioHtmlIoMode = 'off' | 'internal' | 'on';
const htmlIoParam = defineString('STUDIO_HTML_IO', { default: 'off' });

export function parseStudioHtmlIo(raw: unknown): StudioHtmlIoMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'internal' || v === 'on' ? v : 'off';
}

/** 関数の中でだけ呼ぶ */
export function readStudioHtmlIoMode(): StudioHtmlIoMode { return parseStudioHtmlIo(htmlIoParam.value()); }

/** 手直し（取り込み・戻す・書き出し・依頼）が使えるか: STUDIO_HTML_IO が internal / on かつ STUDIO_AI_MODE が internal / on（A-HIO-1） */
export const studioHtmlIoEnabled = (htmlIo: unknown, studio: { mode?: unknown } | undefined): boolean =>
  (htmlIo === 'internal' || htmlIo === 'on') && (studio?.mode === 'internal' || studio?.mode === 'on');

/** 再承認の版の customerVisible: STUDIO_HTML_IO が on かつ STUDIO_AI_MODE が on のときだけ true（それ以外は代理承認だけ） */
export const refineCustomerVisible = (htmlIo: unknown, studio: { mode?: unknown } | undefined): boolean => htmlIo === 'on' && studio?.mode === 'on';
