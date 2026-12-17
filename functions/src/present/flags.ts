/**
 * ライブ営業プレゼンの機能フラグと設定（PRESENT_LIVE_PLAN §5・§8 U5・AC8・AC19）。
 * - PRESENT_AI_MODE: 'off' | 'mock' | 'on'。未設定・空・それ以外は 'off'（fail-closed）
 *   off  = callable は feature-disabled、worker は何もしない（0.57.0 の静的スライドだけ）
 *   mock = 架空の固定データで全工程を通す（外部 AI へ送らない・費用 0・Stitch のキー不要）
 *   on   = Claude + Stitch。費用の params（cost.ts）と TTL が正しくなければ始めない
 * - PRESENT_RUN_TTL_HOURS: 1〜72 の整数（推奨 48）または 'none'（期限なし＝0.68.0 ユーザー判断 2026-12-15。管理者が削除するまで残す。expireAt を書かない）。
 *   コードに既定値を置かない（無い・不正なら始めない）
 * - 値の置き場は functions/.env.<projectId>（秘密ではない値だけ）。実行時の値は関数の中でだけ読む
 * - worker の Secret の結び付け（presentWorkerSecretNames）だけは読み込み時の process.env を見る（firebase-tools は
 *   functions/.env* を discovery に渡す: firebase-tools lib/deploy/functions/prepare.js の discoverBuild({...userEnvs})）。
 *   mock / off では Secret を結ばない＝STITCH_API_KEY が無くてもデプロイできる
 */
import { defineString } from 'firebase-functions/params';
import { PRESENT_TTL_HOURS } from '../ai/shared/presentContract';
import { readPresentCostParams, type PresentCostParams } from './cost';

/** 期限なしの値（PRESENT_RUN_TTL_HOURS=none） */
export const PRESENT_TTL_NONE = 'none';

export type PresentMode = 'off' | 'mock' | 'on';

export const PRESENT_MODE_PARAM = 'PRESENT_AI_MODE';
export const PRESENT_TTL_PARAM = 'PRESENT_RUN_TTL_HOURS';

// default 'off' / '' は「値なし」の意味（TTL の数値の既定値ではない。'' は parse で不正）
const modeParam = defineString(PRESENT_MODE_PARAM, { default: 'off' });
const ttlParam = defineString(PRESENT_TTL_PARAM, { default: '' });

/** 文字列を mode にする（知らない値は 'off'） */
export function parsePresentMode(raw: unknown): PresentMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'mock' || v === 'on' ? v : 'off';
}

/**
 * デザイン生成の出口（0.67.0）。stitch（既定）| gemini | image2html（0.69.0: 画像 AI でデザイン画像 → Hydrogen で HTML）。未設定・空・知らない値は stitch（fail-safe: 今までと同じ出口）。
 * 戻すとき: functions/.env.<projectId> を PRESENT_DESIGN_PROVIDER=stitch にして functions を再 deploy
 */
export type PresentDesignProvider = 'stitch' | 'gemini' | 'openai' | 'image2html';
export const PRESENT_DESIGN_PROVIDER_PARAM = 'PRESENT_DESIGN_PROVIDER';
const providerParam = defineString(PRESENT_DESIGN_PROVIDER_PARAM, { default: 'stitch' });

export function parsePresentDesignProvider(raw: unknown): PresentDesignProvider {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'gemini' || v === 'openai' || v === 'image2html' ? v : 'stitch';
}

/** openai の出口のモデルと推論の強さ（設定。コードに書かない。既定 gpt-6.3-astra・medium） */
const openaiModelParam = defineString('PRESENT_OPENAI_MODEL', { default: 'gpt-6.3-astra' });
const openaiEffortParam = defineString('PRESENT_OPENAI_EFFORT', { default: 'medium' });
export function parseOpenAiEffort(raw: unknown): 'low' | 'medium' | 'high' {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'low' || v === 'high' ? v : 'medium';
}
export function readPresentOpenAi(): { model: string; effort: 'low' | 'medium' | 'high' } {
  return { model: openaiModelParam.value().trim(), effort: parseOpenAiEffort(openaiEffortParam.value()) };
}

/** 画像のモデルが OpenAI か（gpt-image で始まる） */
export const isOpenAiImageModel = (model: unknown): boolean => typeof model === 'string' && /^gpt-image/i.test(model.trim());

/** 実行時の出口（関数の中でだけ呼ぶ） */
export function readPresentDesignProvider(): PresentDesignProvider {
  return parsePresentDesignProvider(providerParam.value());
}

/**
 * 3 案の分け方（方式C の試験）。roles（既定・方式A: 今に似せる／構成を変える／大胆）| angles（方式C: 訴求の切り口＝何を一番に伝えるかで分ける）。
 * 方式B（ミニマル／クリエイティブ／リッチ）は出口 image2html が持つ分け方で、この設定では選ばない（effectivePresentDesignStrategy）。
 * 未設定・空・知らない値は roles（今までと 1 バイトも同じ指示文）。戻すとき: PRESENT_DESIGN_STRATEGY を消すか roles にする
 */
export type PresentDesignStrategy = 'roles' | 'angles';
export const PRESENT_DESIGN_STRATEGY_PARAM = 'PRESENT_DESIGN_STRATEGY';
const strategyParam = defineString(PRESENT_DESIGN_STRATEGY_PARAM, { default: 'roles' });

export function parsePresentDesignStrategy(raw: unknown): PresentDesignStrategy {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'angles' ? 'angles' : 'roles';
}

/** 実行時の分け方（関数の中でだけ呼ぶ） */
export function readPresentDesignStrategy(): PresentDesignStrategy {
  return parsePresentDesignStrategy(strategyParam.value());
}

/** 出口ごとに実際に使う分け方。image2html（方式B）は方式C と組み合わせない＝roles に戻す（ユーザー決定 2026-12-17） */
export function effectivePresentDesignStrategy(provider: PresentDesignProvider, strategy: PresentDesignStrategy): PresentDesignStrategy {
  return provider === 'image2html' ? 'roles' : strategy;
}

/**
 * 方式C の 2 段目（挿絵・背景の画像生成）。on のときだけ（既定 off）。国旗は費用が無いので方式C なら常に入れる。
 * モデル名と 1 枚の予約額（円）も設定（コードに書かない）
 */
export const PRESENT_ART_IMAGES_PARAM = 'PRESENT_ART_IMAGES';
const artImagesParam = defineString(PRESENT_ART_IMAGES_PARAM, { default: 'off' });
const imageModelParam = defineString('PRESENT_IMAGE_MODEL', { default: 'gemini-nano-banana-3' });
const imageJpyParam = defineString('PRESENT_IMAGE_JPY_PER_IMAGE', { default: '8' });
export const parseOnOff = (raw: unknown): boolean => typeof raw === 'string' && raw.trim().toLowerCase() === 'on';
/** 1 枚の予約額（円）。1〜100 の整数以外は 8 */
export function parseImageJpy(raw: unknown): number {
  const n = typeof raw === 'string' && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return n >= 1 && n <= 100 ? n : 8;
}
export function readPresentArtImages(): { on: boolean; model: string; jpyPerImage: number } {
  return { on: parseOnOff(artImagesParam.value()), model: imageModelParam.value().trim(), jpyPerImage: parseImageJpy(imageJpyParam.value()) };
}

/** TTL（時間）。10 進の整数 1〜72、または 'none'（期限なし）。それ以外は null（不正） */
export function parsePresentTtlHours(raw: unknown): number | 'none' | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const s = String(raw).trim();
  if (typeof raw === 'string' && s.toLowerCase() === PRESENT_TTL_NONE) return 'none';
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= PRESENT_TTL_HOURS.min && n <= PRESENT_TTL_HOURS.max ? n : null;
}

/** 実行時の mode（関数の中でだけ呼ぶ） */
export function readPresentMode(): PresentMode {
  return parsePresentMode(modeParam.value());
}

export type PresentConfig =
  | { ok: true; mode: 'mock'; ttlHours: number | 'none'; cost: null }
  | { ok: true; mode: 'on'; ttlHours: number | 'none'; cost: PresentCostParams }
  | { ok: false; mode: PresentMode; invalid: string[] };

/** mode と、その mode に要る設定の検査（純関数）。off は常に ok:false（invalid は空） */
export function parsePresentConfig(mode: PresentMode, ttlRaw: unknown, cost: () => ReturnType<typeof readPresentCostParams>): PresentConfig {
  if (mode === 'off') return { ok: false, mode, invalid: [] };
  const ttlHours = parsePresentTtlHours(ttlRaw);
  const invalid: string[] = ttlHours === null ? [PRESENT_TTL_PARAM] : [];
  if (mode === 'mock') return ttlHours === null ? { ok: false, mode, invalid } : { ok: true, mode, ttlHours, cost: null };
  const c = cost();
  if (!c.ok) invalid.push(...c.invalid);
  if (ttlHours === null || !c.ok) return { ok: false, mode, invalid };
  return { ok: true, mode, ttlHours, cost: c.params };
}

/** 実行時の設定（関数の中でだけ呼ぶ） */
export function readPresentConfig(): PresentConfig {
  return parsePresentConfig(readPresentMode(), ttlParam.value(), readPresentCostParams);
}

/**
 * worker に結ぶ Secret の名前（読み込み時の env から。on だけ ANTHROPIC・STITCH。GEMINI_API_KEY は PRESENT_DESIGN_PROVIDER=gemini | image2html のときだけ足す
 * ＝stitch へ戻したとき Gemini の鍵は要らない・関門（deploy-firebase.mjs）も同じ条件で版を確かめる。mock / off / 未設定は結ばない）
 */
export function presentWorkerSecretNames(env: NodeJS.ProcessEnv): string[] {
  if (parsePresentMode(env[PRESENT_MODE_PARAM]) !== 'on') return [];
  const names = ['ANTHROPIC_API_KEY', 'STITCH_API_KEY'];
  const provider = parsePresentDesignProvider(env[PRESENT_DESIGN_PROVIDER_PARAM]);
  if (provider === 'gemini' || provider === 'image2html') names.push('GEMINI_API_KEY');
  // openai: デザインは OpenAI。違和感チェックは Gemini のままなので、Gemini の鍵があれば結ぶ（ローカルでは env にあるときだけ）
  if (provider === 'openai') names.push('OPENAI_API_KEY', ...(env.GEMINI_API_KEY ? ['GEMINI_API_KEY'] : []));
  // 画像だけ OpenAI（PRESENT_IMAGE_MODEL=gpt-image-…）
  if (provider !== 'openai' && isOpenAiImageModel(env.PRESENT_IMAGE_MODEL)) names.push('OPENAI_API_KEY');
  return names;
}
