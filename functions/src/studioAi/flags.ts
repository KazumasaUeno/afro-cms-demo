/**
 * デザインスタジオ AI のフラグ（IMPL_PLAN L-1・M5。DATA §9）。既存の AI_DESIGN_MODE・generationAllowed とは別（internal＝合成データだけ、の意味を変えない）。
 * STUDIO_AI_MODE: off | internal | on（SO-D0）。internal＝許可リストの案件だけ生成・お客様には見せない（意味は変えない）／on＝全案件で生成し、お客様へ AI 版を依頼できる。未設定・不明は off（fail-closed）
 * STUDIO_AI_PROJECT_ALLOWLIST: internal のときに使える案件 ID（カンマ区切り。空なら全部拒否。on では見ない）。値の置き場は functions/.env.<projectId>
 */
import { defineString } from 'firebase-functions/params';
import { parseAllowlist } from '../ai/flags';

export type StudioAiMode = 'off' | 'internal' | 'on';
export interface StudioAiFlags { mode: StudioAiMode; allowlist: string[] }

const modeParam = defineString('STUDIO_AI_MODE', { default: 'off' });
const allowlistParam = defineString('STUDIO_AI_PROJECT_ALLOWLIST', { default: '' });

export function parseStudioMode(raw: unknown): StudioAiMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'internal' || v === 'on' ? v : 'off';
}

/** 関数の中でだけ呼ぶ */
export function readStudioAiFlags(): StudioAiFlags {
  return { mode: parseStudioMode(modeParam.value()), allowlist: parseAllowlist(allowlistParam.value()) };
}

/** この案件でスタジオ AI が有効か（admin の判定とは別） */
export const studioAiEnabled = (flags: StudioAiFlags, pid: string): boolean => flags.mode === 'on' || (flags.mode === 'internal' && flags.allowlist.includes(pid));

/** お客様へ AI 版を依頼できるか（on だけ。internal は許可リストの案件でも不可）。admin の判定とは別 */
export const studioAiCustomerEnabled = (flags: StudioAiFlags): boolean => flags.mode === 'on';

/** 生成系（開始・案の型の作り直し）を許すか: admin（token の役割）かつ有効。呼び出し側は TX の中で assertActiveAccount も行う */
export function studioAiGenerationAllowed(flags: StudioAiFlags, role: string, pid: string): boolean {
  return role === 'admin' && studioAiEnabled(flags, pid);
}
