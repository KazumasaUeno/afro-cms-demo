/**
 * ライブ営業プレゼンの Claude 呼び出し（PRESENT_LIVE_PLAN §3・§5・§7・§8 U3。ports.ts ClaudeAdapter の本物）。
 * - generateSitemap.ts と同じ流れ: 1 回だけ（再要求・自動再試行なし）・ツールなし・fallbacks なし・構造化出力（json_schema）・streaming
 * - モデル・単価は既存のもの（DEFAULT_AI_CONFIG.model・pricing.json）を使う。変更はユーザー確認
 * - 出力は schema 検査 → ルール層（回答から決まる列挙は回答で上書き・入力に無い数字を unknownFacts に足す・redact）を通したものだけ返す
 * - 例外を外へ投げない。返す・記録するのは種別のコード・HTTP 状態・トークン数・所要時間だけ（err.message・本文・キーを出さない。§7 SEC-M6）
 */
import Anthropic from '@anthropic-ai/sdk';
import { classifyError } from '../ai/anthropicClient';
import { DEFAULT_AI_CONFIG } from '../ai/generateDraft';
import type { AiLogger } from '../ai/log';
import { costMicroUsd, PRICED_MODELS } from '../ai/pricing';
import {
  PRESENT_ART_LIMITS,
  PRESENT_HERO_PATTERNS,
  PRESENT_QUESTIONS,
  PRESENT_TYPE_SCALES,
  PRESENT_ANGLE_TYPEFACES,
  PRESENT_OPENINGS,
  PRESENT_BG_MOTIONS,
  type PresentAngle,
  type PresentAnswers,
  type PresentArtVariant,
  type PresentBrief,
  type PresentCheck,
  type PresentOutline,
} from '../ai/shared/presentContract';
import { numbersIn, toHalfDigits } from '../ai/shared/numbersIn';
import { presentAnswerHex } from '../ai/shared/presentPalette';
import type { ClaudeAdapter, ClaudeResult, PresentArtInput, PresentClientRequest, PresentNewSiteBriefInput } from './ports';
import {
  ART_SYSTEM,
  BRIEF_SYSTEM,
  BRIEF_SYSTEM_ANGLES,
  BRIEF_SYSTEM_NEW,
  PRESENT_NEW_SITE_MUST_KEEP_MAX,
  buildNewSiteBriefMessage,
  newSiteForPrompt,
  CHECK_SYSTEM,
  PRESENT_PROMPT_CAPS,
  answersForPrompt,
  briefForArt,
  briefForPrompt,
  buildArtMessage,
  buildArtSystem,
  buildBriefMessage,
  buildCheckMessage,
  CLIENT_REQUEST_PROMPT_CHARS,
  cleanText,
  clientRequestJson,
  dataJson,
  outlineForPrompt,
  siteSummaryForArt,
  systemTokensOf,
  validateArtDirection,
} from './prompts';

// 2026-12-08: analyze（PRM-PRES-ANL-001・今のページの気づき）は廃止（ユーザー判断。画面に出さず、brief・Stitch も使っていなかった）
export type PresentClaudeCall = 'brief' | 'check' | 'art';

/**
 * brief の max_tokens。2026-12-15 BRF-001@1.3.0: rationales（3 件 × ≤160 字 ≒ 最悪 500 トークン）の分だけ 4,000 → 4,500。
 * 2026-12-16 BRF-001@1.4.0: rationales が 3 件 × ≤320 字（日本語 1〜1.5 トークン/字 ≒ 最悪 1,400）になるので 4,500 → 5,500（directions 等の他の出力の余裕は 12-15 と同じ）。差は出力 +1,000 トークン × $10/M × 160 円 ≒ +1.6 円。
 * （12-15 の記録）予約の最悪値の差は出力 +500 トークン × Sonnet $10/M × 160 円/$ ≒ +0.8 円（切り上げで 1 円）
 */
export const PRESENT_BRIEF_MAX_TOKENS = 5_500;
/** 方式B（angles）の brief の max_tokens（切り口 3 件 × ≒500 トークンの分を足す） */
export const PRESENT_BRIEF_ANGLES_MAX_TOKENS = 7_500;

/** [PENDING 評価] モデル・effort は既存の既定（Sonnet 5.5・effort low）。max_tokens は §5 の最悪値の前提 */
export const PRESENT_CLAUDE_CONFIG = {
  model: DEFAULT_AI_CONFIG.model,
  effort: 'low' as const,
  maxTokens: { brief: PRESENT_BRIEF_MAX_TOKENS, check: 1_500, art: PRESENT_ART_LIMITS.maxTokens } satisfies Record<PresentClaudeCall, number>,
  /** 1 回の締め切り（lease: brief 180 s / variant 420 s の内側。variant は Stitch 300 s + check） */
  timeoutMs: { brief: 150_000, check: 60_000, art: PRESENT_ART_LIMITS.timeoutMs } satisfies Record<PresentClaudeCall, number>,
};

/**
 * 入力の上限文字（§5: brief 12,000 + 3,000 / check 4,000 + 4,000 / art 知識 12,000 + brief 4,000 + サイト 1,500）。
 * 0.66.0: brief・art に <client_request>（JSON ≤11,000 ＋ 1 文 ＋ タグ = CLIENT_REQUEST_PROMPT_CHARS）を足す（自由記述 ≤10,000 字。2026-12-15 ユーザー決定）。
 * 予約の最悪値はこの分だけ上がる（自由設計の無い run も同じ予約。精算は実際のトークン）
 */
export const INPUT_CAP_CHARS: Record<PresentClaudeCall, number> = {
  brief: PRESENT_PROMPT_CAPS.outlineJsonChars + PRESENT_PROMPT_CAPS.answersJsonChars + CLIENT_REQUEST_PROMPT_CHARS,
  check: PRESENT_PROMPT_CAPS.briefJsonChars + PRESENT_PROMPT_CAPS.visibleChars,
  art: PRESENT_ART_LIMITS.knowledgeChars + PRESENT_ART_LIMITS.briefJsonChars + PRESENT_ART_LIMITS.siteJsonChars + CLIENT_REQUEST_PROMPT_CHARS,
};
/** art の system は ART_SYSTEM（規則）＋ <design_knowledge>（呼び出しごと。buildArtSystem）。ここは規則の部分（最悪値の計算に使う） */
const SYSTEMS: Record<PresentClaudeCall, string> = { brief: BRIEF_SYSTEM, check: CHECK_SYSTEM, art: ART_SYSTEM };
const FAIL_CODE = { brief: 'brief-failed', check: 'check-failed', art: 'art-failed' } as const satisfies Record<PresentClaudeCall, string>;

// ---------------------------------------------------------------------------
// 構造化出力の Schema（additionalProperties:false・全項目 required。長さ・件数はルール層で切る＝sitemapSchema と同じ考え）
// ---------------------------------------------------------------------------

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

export const BRIEF_SCHEMA: Record<string, unknown> = obj({
  summary: str,
  goal: str,
  audience: str,
  mustKeep: strArr,
  impressions: strArr,
  colorPolicy: { type: 'string', enum: ['keep', 'change'] },
  brandColor: { anyOf: [str, { type: 'null' }] },
  imagery: { type: 'string', enum: ['photo', 'illustration', 'minimal'] },
  density: { type: 'string', enum: ['rich', 'glance'] },
  device: { type: 'string', enum: ['mobile', 'pc', 'both'] },
  sections: strArr,
  directions: strArr,
  // 2026-12-15 BRF-001@1.3.0: 3 案それぞれ「なぜこのデザインにしたか」（件数・字数はルール層で切る）
  rationales: strArr,
});
/** 方式B: brief ＋ angles（3 案の訴求の切り口） */
export const BRIEF_SCHEMA_ANGLES: Record<string, unknown> = {
  ...(BRIEF_SCHEMA as Record<string, unknown>),
  required: [...(BRIEF_SCHEMA.required as string[]), 'angles'],
  properties: {
    ...(BRIEF_SCHEMA.properties as Record<string, unknown>),
    angles: {
      type: 'array',
      items: obj({
        name: str,
        heroSubject: str,
        message: str,
        sectionOrder: strArr,
        firstView: str,
        layout: str,
        typeface: { type: 'string', enum: [...PRESENT_ANGLE_TYPEFACES] },
        ground: str,
        cta: str,
        photos: { type: 'string', enum: ['many', 'some', 'few'] },
        avoid: strArr,
        opening: { type: 'string', enum: [...PRESENT_OPENINGS, 'none'] },
        motif: str,
        bgMotion: { type: 'string', enum: [...PRESENT_BG_MOTIONS] },
      }),
    },
  },
};
export const CHECK_SCHEMA: Record<string, unknown> = obj({ reflects: { type: 'string', enum: ['ok', 'partial'] }, concerns: strArr, unknownFacts: strArr });
/**
 * PRM-PRES-ART-001: 3 案ちょうど（件数・長さ・文字種・数字・役割の補正はルール層 validateArtDirection）。
 * minItems / maxItems は書かない: 構造化出力は minItems 0/1 以外を受け付けず、2026-12-06 の段階 1 で 15 回すべて HTTP 400 になった
 * （sitemapSchema・designCopySchema と同じく件数は Schema に頼らない）
 */
export const ART_SCHEMA: Record<string, unknown> = obj({
  variants: {
    type: 'array',
    items: obj({
      concept: str,
      hero: { type: 'string', enum: [...PRESENT_HERO_PATTERNS] },
      typeScale: { type: 'string', enum: [...PRESENT_TYPE_SCALES] },
      typography: str,
      colorUse: str,
      imagery: str,
      sectionRhythm: str,
      avoid: strArr,
      refs: strArr,
    }),
  },
});

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (v: Obj, keys: string[]) => Object.keys(v).length === keys.length && keys.every((k) => k in v);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const oneOf = <T extends string>(v: unknown, xs: readonly T[]): v is T => typeof v === 'string' && (xs as readonly string[]).includes(v);
const cleanList = (xs: string[], n: number, max: number) => xs.map((x) => cleanText(x, max)).filter(Boolean).slice(0, n);

const choiceOf = (answers: PresentAnswers, qid: string): string | undefined => answers[qid]?.choices[0];

/**
 * brief の検査 + ルール層。回答で決まるもの（色の方針・画像・文字量・画面・印象）は回答で上書きする（LLM に決めさせない。ai-engineer §1）。
 * 色は回答の自由記述の #RRGGBB を優先。Claude の値は形が正しく方針が change のときだけ使う
 */
/** 0.68.1 レビュー Minor1: 上限で切れた理由文は最後の「。」まで戻す（文の途中で終わらせない。「。」が無ければそのまま） */
export function cutAtSentence(s: string): string {
  if (s.length < PRESENT_RATIONALE_MAX_CHARS) return s;
  const end = s.lastIndexOf('。');
  return end > 0 ? s.slice(0, end + 1) : s;
}

/**
 * 方式B の切り口の検査（3 件ちょうど・必須の文字が空でない・長さを切る）。崩れていれば null（brief ごと失敗にする＝切り口の無い B は作らない）。
 * 3 案の書体が全部同じ・写真の量が全部同じなら、案2・案3 をコードでずらす（AI 任せにしない）
 */
export function validateAngles(raw: unknown): [PresentAngle, PresentAngle, PresentAngle] | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const out: PresentAngle[] = [];
  for (const v of raw) {
    if (!isObj(v)) return null;
    if (!oneOf(v.typeface, PRESENT_ANGLE_TYPEFACES) || !oneOf(v.photos, ['many', 'some', 'few'] as const)) return null;
    if (!isStrArr(v.sectionOrder) || !isStrArr(v.avoid)) return null;
    const t = (k: string, max: number) => (typeof v[k] === 'string' ? cleanText(v[k] as string, max) : '');
    const a: PresentAngle = {
      name: t('name', 24),
      heroSubject: t('heroSubject', 48),
      message: t('message', 28),
      sectionOrder: cleanList(v.sectionOrder, 8, 28),
      firstView: t('firstView', 200),
      layout: t('layout', 160),
      typeface: v.typeface,
      ground: t('ground', 160),
      cta: t('cta', 16),
      photos: v.photos,
      avoid: cleanList(v.avoid, 3, 80),
      ...(oneOf(v.opening, PRESENT_OPENINGS) ? { opening: v.opening } : {}),
      ...(t('motif', 80) ? { motif: t('motif', 80) } : {}),
      ...(oneOf(v.bgMotion, PRESENT_BG_MOTIONS) ? { bgMotion: v.bgMotion } : {}),
    };
    if (!a.name || !a.heroSubject || !a.message || !a.firstView || !a.cta || a.sectionOrder.length < 3) return null;
    out.push(a);
  }
  // オープニングは 3 案のうち 1 案だけ（AI が選んだ最初の 1 案。どれにも無ければ案1 に wipe）
  const op = out.findIndex((a) => a.opening);
  for (let i = 0; i < out.length; i++) if (i !== op) delete out[i].opening;
  if (op < 0) out[0] = { ...out[0], opening: 'wipe' };
  if (new Set(out.map((a) => a.typeface)).size === 1) out[2] = { ...out[2], typeface: out[2].typeface === 'serif' ? 'rounded' : 'serif' };
  if (new Set(out.map((a) => a.photos)).size === 1) {
    out[0] = { ...out[0], photos: 'some' };
    out[1] = { ...out[1], photos: 'many' };
    out[2] = { ...out[2], photos: 'few' };
  }
  return [out[0], out[1], out[2]];
}

/** 方式B の brief（今の検査を通したうえで angles を付ける。angles が崩れていれば失敗） */
export function validateBriefAngles(raw: unknown, answers: PresentAnswers): PresentBrief | null {
  if (!isObj(raw)) return null;
  const { angles: rawAngles, ...rest } = raw;
  const brief = validateBrief(rest, answers);
  const angles = validateAngles(rawAngles);
  return brief && angles ? { ...brief, angles: anglesForImagery(angles, brief.imagery) } : null;
}

/**
 * 写真の量をお客様の「写真・イラスト」の答えに合わせる（AI は「3 案で同じにしない」を守って 1 案を few にしがち。実写中心なのに写真の枠が無い案ができた）。
 * photo: few → some、many が無ければ写真の多い順に 1 案を many ／ minimal: many → some ／ illustration: そのまま
 */
export function anglesForImagery(angles: [PresentAngle, PresentAngle, PresentAngle], imagery: PresentBrief['imagery']): [PresentAngle, PresentAngle, PresentAngle] {
  if (imagery === 'photo') {
    const out = angles.map((a) => (a.photos === 'few' ? { ...a, photos: 'some' as const } : a)) as [PresentAngle, PresentAngle, PresentAngle];
    if (!out.some((a) => a.photos === 'many')) {
      const i = angles.findIndex((a) => a.photos === 'some');
      out[i < 0 ? 0 : i] = { ...out[i < 0 ? 0 : i], photos: 'many' };
    }
    return out;
  }
  if (imagery === 'minimal') return angles.map((a) => (a.photos === 'many' ? { ...a, photos: 'some' as const } : a)) as [PresentAngle, PresentAngle, PresentAngle];
  return angles;
}

export function validateBrief(raw: unknown, answers: PresentAnswers, kind: 'renewal' | 'new' = 'renewal'): PresentBrief | null {
  const keys = ['summary', 'goal', 'audience', 'mustKeep', 'impressions', 'colorPolicy', 'brandColor', 'imagery', 'density', 'device', 'sections', 'directions'];
  // 2026-12-15: rationales は BRF-001@1.3.0 から（Schema では必須。無い出力も受け付け、そのときは brief に付けない＝画面は directions で代用）
  if (!isObj(raw) || !(hasExactKeys(raw, keys) || hasExactKeys(raw, [...keys, 'rationales']))) return null;
  const r = raw;
  if (typeof r.summary !== 'string' || typeof r.goal !== 'string' || typeof r.audience !== 'string') return null;
  if (!isStrArr(r.mustKeep) || !isStrArr(r.impressions) || !isStrArr(r.sections) || !isStrArr(r.directions)) return null;
  if (!oneOf(r.colorPolicy, ['keep', 'change'] as const) || !oneOf(r.imagery, ['photo', 'illustration', 'minimal'] as const)) return null;
  if (!oneOf(r.density, ['rich', 'glance'] as const) || !oneOf(r.device, ['mobile', 'pc', 'both'] as const)) return null;
  if (r.brandColor !== null && typeof r.brandColor !== 'string') return null;
  const summary = cleanText(r.summary, 300);
  const goal = cleanText(r.goal, 120);
  const audience = cleanText(r.audience, 120);
  const sections = cleanList(r.sections, 10, 40);
  const directions = cleanList(r.directions, 3, 160);
  if (!summary || !goal || sections.length < 3 || directions.length !== 3) return null;
  // 理由は「無くても案は作れる」補足なので、形や件数が崩れていたら brief を失敗にせず付けないだけ（run を落とさない。画面は吹き出しを出さない）
  // 生の件数が 3 のときだけ使う（4 件以上で空が混じると案と理由がずれるため。CR m3）
  const rationales = isStrArr(r.rationales) && r.rationales.length === 3 ? cleanList(r.rationales, 3, PRESENT_RATIONALE_MAX_CHARS).map(cutAtSentence) : [];

  const colorAns = choiceOf(answers, 'd2-color');
  const colorPolicy = colorAns === 'keep' || colorAns === 'change' ? colorAns : r.colorPolicy;
  // 画面の配色の見本（presentLiveModel designPreviewOf）と同じ規則（presentAnswerHex。大文字）
  const ansHex = presentAnswerHex(answers['d2-color']?.text);
  const aiHex = typeof r.brandColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(r.brandColor) ? r.brandColor : null;
  const brandColor = ansHex ? ansHex.toUpperCase() : colorPolicy === 'change' && aiHex ? aiHex.toUpperCase() : null;

  const imageryAns = choiceOf(answers, 'd3-imagery');
  const densityAns = choiceOf(answers, 'd4-density');
  const deviceAns = choiceOf(answers, 'd5-device');
  const d1 = PRESENT_QUESTIONS.find((q) => q.id === 'd1-impression');
  const impressionLabels = (answers['d1-impression']?.choices ?? []).map((c) => d1?.options.find((o) => o.id === c)?.label ?? '').filter(Boolean);
  return {
    summary,
    goal,
    audience,
    // 0.63.0: 新設は mustKeep を少し多く残す（Stitch へ送る中身が brief だけになるため。Re-review 1 条件 1）
    mustKeep: cleanList(r.mustKeep, kind === 'new' ? PRESENT_NEW_SITE_MUST_KEEP_MAX : 8, 80),
    impressions: impressionLabels.length ? impressionLabels.slice(0, 3) : cleanList(r.impressions, 3, 20),
    colorPolicy,
    brandColor,
    imagery: oneOf(imageryAns, ['photo', 'illustration', 'minimal'] as const) ? imageryAns : r.imagery,
    density: oneOf(densityAns, ['rich', 'glance'] as const) ? densityAns : r.density,
    device: oneOf(deviceAns, ['mobile', 'pc', 'both'] as const) ? deviceAns : r.device,
    sections,
    directions: [directions[0], directions[1], directions[2]],
    ...(rationales.length === 3 ? { rationales: [rationales[0], rationales[1], rationales[2]] as [string, string, string] } : {}),
  };
}

/** 1 案の「なぜこのデザインにしたか」の字数の上限（BRF の指示は 140 字以内。切るのは 160 字） */
/** 2026-12-16: 160 → 320（BRF-001@1.4.0。プロンプトは 200〜280 字・3〜5 文） */
export const PRESENT_RATIONALE_MAX_CHARS = 320;

const CONTACT_MARKS: Array<[string, string]> = [
  ['[電話]', '電話番号'],
  ['[メール]', 'メールアドレス'],
  ['[URL]', 'URL'],
  ['[郵便番号]', '郵便番号'],
  // 0.62.0-quality: STC@1.5.0 が連絡先の置き場所として許す [住所] も連絡先の印として数える（置き場所の印にしない）
  ['[住所]', '住所'],
];

/** 「入力に無い数字」として出す数字の上限（1 案あたり。0.57.1: 01 / 02 / 2024 などが並んで読めなかった） */
export const PRESENT_CHECK_NUMBER_FACTS_MAX = 5;

/** 2 桁以下でも主張になる単位（「創業 50 年」「満足度 98%」「24 時間営業」） */
const CLAIM_UNIT_AFTER = /^\s?(?:円|万|億|%|％|年|周年|名|人|件|社|店|倍|位|冠|時間|か月|ヶ月|カ月|坪|kg|km)/;

/** 年を主張として残す語（前後 6 字以内） */
const YEAR_CLAIM = /創業|設立|創立|開業|since/i;
/** 2 桁以下でも主張になる前置き（「No.1」「No. 1」「第1位」） */
const CLAIM_PREFIX_BEFORE = /(?:No\.?\s?|NO\.?\s?|no\.\s?|№\s?|第)$/;

/**
 * 見える文字から「気にする価値のある数字」だけを取り出す（0.57.1 本番の 1 回目で 01 / 02 / 1 / 24 / 2024 … が並んだため）。
 * - 金額（¥ が前・円 / 万円 が後）は桁数によらず残す
 * - 年（19xx / 20xx）は落とす（金額でなければ）。ただし前後 6 字に 創業・設立・創立・開業・since があれば主張として残す（「1985年創業」）
 * - 2 桁以下は主張の単位（CLAIM_UNIT_AFTER）が続くか、前が No. / 第 のとき（「業界No.1」「第1位」）だけ残す（番号付けの 01 / 02、裸の 1 / 24 を落とす）
 * - 3 桁以上（価格・件数・郵便番号や電話の残り）は残す。電話・郵便番号の多くは redact 済みで [電話] 等の印になっている
 */
export function notableNumbersIn(s: string): string[] {
  const t = toHalfDigits(s);
  const out: string[] = [];
  for (const m of t.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const at = m.index ?? 0;
    const n = m[0].replace(/,/g, '');
    const after = t.slice(at + m[0].length, at + m[0].length + 4);
    const before = t.slice(Math.max(0, at - 2), at);
    if (/^\s?(?:円|万円)/.test(after) || /[¥￥]\s?$/.test(before)) {
      out.push(n);
      continue;
    }
    // 0.62.0-quality（Q4）: 2024.04.01 の形の日付は datesIn が「日付 4/1」として見る（数字として二重に出さない）
    if (/^(?:19|20)\d{2}\.\d{1,2}\.\d{1,2}$/.test(n)) continue;
    if (/^(?:19|20)\d{2}$/.test(n)) {
      const around = t.slice(Math.max(0, at - 6), at) + ' ' + t.slice(at + m[0].length, at + m[0].length + 6);
      if (YEAR_CLAIM.test(around)) out.push(n);
      continue;
    }
    if (n.replace(/\D/g, '').length <= 2 && !CLAIM_UNIT_AFTER.test(after) && !CLAIM_PREFIX_BEFORE.test(t.slice(Math.max(0, at - 4), at))) continue;
    out.push(n);
  }
  return out;
}

/** 0.62.0-quality（Q4・Q2）: 時刻・日付・置き場所の印として出す件数の上限（1 案あたり・種類ごと） */
export const PRESENT_CHECK_SCHEDULE_FACTS_MAX = 3;
/** unknownFacts の件数の上限（0.57.1 から 12）と、その中で Claude の指摘に必ず残す件数（CR Major 1） */
export const PRESENT_CHECK_FACTS_MAX = 12;
export const PRESENT_CHECK_AI_FACTS_MIN = 3;

/**
 * 0.62.0-quality（PLAN_0.62.0 §5 Q4）: 時刻（9:00・9：30・9時・9 時半・9時30分）を H:MM にそろえて取り出す。
 * notableNumbersIn は 2 桁以下を落とすので、時刻は数字の検査では見えない（0.61.0 段階 2 の診療時間の表 9:00-12:30）。「24時間」の 時間 は時刻にしない
 */
export function timesIn(s: string): string[] {
  const t = toHalfDigits(s).replace(/：/g, ':');
  const out: string[] = [];
  // 午前 / 午後 / AM / PM（前置き）と am / pm（後ろ。すぐ後に数字が続くなら次の時刻の前置きとみなして付けない）は 24 時間にそろえる（午後2時 = 14:00・12 AM = 0:00）
  for (const m of t.matchAll(/(午前|午後|AM|PM)?\s?(?<![\d:.])(\d{1,2})\s?(?::(\d{2})(?!\d)|時(?!間)\s?(?:(\d{1,2})\s?分|(半))?)(?:\s?([AaPp])\.?[Mm]\.?(?![A-Za-z])(?!\s?\d))?/g)) {
    let h = Number(m[2]);
    const mm = m[3] ?? (m[4] !== undefined ? m[4].padStart(2, '0') : m[5] ? '30' : '00');
    const ap = m[1] ?? (m[6] ? m[6].toUpperCase() + 'M' : null);
    if (ap !== null && h > 12) continue;
    if ((ap === '午後' || ap === 'PM') && h < 12) h += 12;
    if ((ap === '午前' || ap === 'AM') && h === 12) h = 0;
    if (h > 29 || Number(mm) > 59) continue;
    const v = `${h}:${mm}`;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/** 1 字だけで立つ曜日（「月 火 水」「土・日」。前が数字（12 月・24 日）・前後にすぐ続く漢字かな（月額・日本・毎日）は曜日にしない）／「木曜」「土曜日」 */
const WEEKDAY_ALONE_RE =
  /(?<![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])(?<!\d\s?)([月火水木金土日])(?:曜日?)?(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])/gu;
const WEEKDAY_YOU_RE = /(?<!\d\s?)([月火水木金土日])曜/gu;

/** 0.62.0-quality（Q4）: 見える曜日の種類（月〜日の 7 種。祝は数えない） */
export function weekdaysIn(s: string): string[] {
  const t = toHalfDigits(s);
  const out = new Set<string>();
  for (const re of [WEEKDAY_ALONE_RE, WEEKDAY_YOU_RE]) for (const m of t.matchAll(re)) out.add(m[1]);
  return [...out];
}

/** 0.62.0-quality（Q4）: 日付（12月24日・2024.4.1・2024/04/01・2024年4月1日）を M/D にそろえて取り出す */
export function datesIn(s: string): string[] {
  const t = toHalfDigits(s);
  const out: string[] = [];
  const push = (mo: string, d: string) => {
    const [a, b] = [Number(mo), Number(d)];
    if (a < 1 || a > 12 || b < 1 || b > 31) return;
    const v = `${a}/${b}`;
    if (!out.includes(v)) out.push(v);
  };
  for (const m of t.matchAll(/(?:19|20)\d{2}\s?[./年]\s?(\d{1,2})\s?[./月]\s?(\d{1,2})(?!\d)/g)) push(m[1], m[2]);
  for (const m of t.matchAll(/(?<![\d./])(\d{1,2})\s?月\s?(\d{1,2})\s?日/g)) push(m[1], m[2]);
  return out;
}

/** 曜日が何種類あれば「曜日の表」とみなすか */
const WEEKDAY_TABLE_MIN = 3;
/** 入力に曜日の範囲（月〜土・月曜-金曜）か曜日の続き（土日祝。前が数字・年の 月日 は除く）がある＝営業日の情報が入力にある */
const WEEKDAY_RANGE_RE = /(?<!\d\s?)[月火水木金土日](?:曜日?)?\s?[〜～~\-－–ー]\s?[月火水木金土日](?:曜日?)?/u;
const WEEKDAY_RUN_RE = /(?<![\d年])[月火水木金土日]{2,}/u;
/** 0.62.0-quality（Q4）: 入力（knownText）に曜日の情報があるか（あれば見える曜日の表は印にしない） */
export function knownHasWeekdays(s: string): boolean {
  const t = toHalfDigits(s);
  return weekdaysIn(t).length >= WEEKDAY_TABLE_MIN || WEEKDAY_RANGE_RE.test(t) || WEEKDAY_RUN_RE.test(t);
}

/**
 * 0.62.0-quality（PLAN_0.62.0 §5 Q2）: 見える文字の [ ] / ［ ］ の置き場所（[医院名] など）。連絡先の印（CONTACT_MARKS）は別に数えるので除く。
 * 漢字・かなを含まないもの（[1]・[16/9]・[PR]・[NEW]）は置き場所にしない
 */
export function placeholdersIn(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/[[［]([^[\]［］\s]{1,16})[\]］]/g)) {
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(m[1])) continue; // [PR]・[NEW]・[1] は置き場所にしない
    const v = `[${m[1]}]`;
    if (CONTACT_MARKS.some(([mark]) => mark === v) || out.includes(v)) continue;
    out.push(v);
  }
  return out;
}

/**
 * check の検査 + ルール層: 見える文字にあって入力（knownText）に無い数字（notableNumbersIn・最大 PRESENT_CHECK_NUMBER_FACTS_MAX 件）・連絡先を unknownFacts に足す（§7）。
 * 0.62.0-quality: 時刻・曜日の表・日付（Q4）と [ ] の置き場所（Q2）も足す（種類ごとに最大 PRESENT_CHECK_SCHEDULE_FACTS_MAX 件。reflects は変えない＝要件の反映の判定は Claude のまま）。
 * 見える文字は redact 済みなので、連絡先は印（[電話] 等）で判定する
 */
export function validateCheck(raw: unknown, visibleText: string, knownText: string): PresentCheck | null {
  if (!isObj(raw) || !hasExactKeys(raw, ['reflects', 'concerns', 'unknownFacts'])) return null;
  if (!oneOf(raw.reflects, ['ok', 'partial'] as const) || !isStrArr(raw.concerns) || !isStrArr(raw.unknownFacts)) return null;
  const known = new Set(numbersIn(knownText));
  // 枠（12 件）: 連絡先の印は必ず残す（0.57.1）・Claude の指摘は最低 PRESENT_CHECK_AI_FACTS_MIN 件・残りを 時刻 → 曜日の表 → 日付 → 数字 → 置き場所 の順に分ける（CR Major 1）
  const contacts = CONTACT_MARKS.filter(([mark]) => visibleText.includes(mark) && !knownText.includes(mark)).map(([, label]) => label);
  const aiFacts = cleanList(raw.unknownFacts, 10, 80).filter((x, i, a) => a.indexOf(x) === i);
  let room = PRESENT_CHECK_FACTS_MAX - contacts.length - Math.min(PRESENT_CHECK_AI_FACTS_MIN, aiFacts.length);
  const take = (xs: string[]): string[] => {
    const t = xs.slice(0, Math.max(0, room));
    room -= t.length;
    return t;
  };
  // 0.62.0-quality（Q4）: 入力に無い時刻・曜日の表・日付（捏造の型なので数字より先）
  const knownTimes = new Set(timesIn(knownText));
  const times = take(timesIn(visibleText).filter((x) => !knownTimes.has(x)).slice(0, PRESENT_CHECK_SCHEDULE_FACTS_MAX).map((v) => `時刻 ${v}`));
  const week = take(weekdaysIn(visibleText).length >= WEEKDAY_TABLE_MIN && !knownHasWeekdays(knownText) ? ['曜日の表'] : []);
  const knownDates = new Set(datesIn(knownText));
  const dates = take(datesIn(visibleText).filter((x) => !knownDates.has(x)).slice(0, PRESENT_CHECK_SCHEDULE_FACTS_MAX).map((v) => `日付 ${v}`));
  const nums = take(notableNumbersIn(visibleText).filter((n, i, a) => !known.has(n) && a.indexOf(n) === i).slice(0, PRESENT_CHECK_NUMBER_FACTS_MAX).map((n) => `数字 ${n}`));
  // 0.62.0-quality（Q2）: 入力に無い置き場所（[医院名] など）
  const marks = take(placeholdersIn(visibleText).filter((x) => !knownText.includes(x)).slice(0, PRESENT_CHECK_SCHEDULE_FACTS_MAX).map((v) => `置き場所 ${v}`));
  const ruleFacts = [...times, ...week, ...dates, ...nums, ...contacts, ...marks];
  return {
    reflects: raw.reflects,
    concerns: cleanList(raw.concerns, 5, 120),
    unknownFacts: [...ruleFacts, ...aiFacts.filter((x) => !ruleFacts.includes(x))].slice(0, PRESENT_CHECK_FACTS_MAX),
  };
}

// ---------------------------------------------------------------------------
// クライアント（anthropicClient.ts と同じ設定 + 呼び出しごとの締め切り。SDK のログ・OpenTelemetry は切る）
// ---------------------------------------------------------------------------

export interface PresentClaudeClient {
  create(params: Anthropic.MessageStreamParams, opts: { signal: AbortSignal }): Promise<{ message: Anthropic.Message }>;
}

export function createPresentAnthropicClient(opts: { apiKey: string }): PresentClaudeClient {
  if (!opts.apiKey) throw new Error('apiKey is required');
  const client = new Anthropic({
    apiKey: opts.apiKey,
    baseURL: 'https://api.anthropic.com',
    maxRetries: 0,
    timeout: Math.max(...Object.values(PRESENT_CLAUDE_CONFIG.timeoutMs)),
    logLevel: 'off',
    openTelemetry: false,
  });
  return {
    async create(params, o) {
      const stream = client.messages.stream(params, { signal: o.signal });
      return { message: await stream.finalMessage() };
    },
  };
}

export interface ClaudeAdapterDeps {
  /** Secret ANTHROPIC_API_KEY の値（client を渡すときは不要）。ログ・文書へ出さない */
  apiKey?: string;
  client?: PresentClaudeClient;
  now?: () => number;
  logger?: AiLogger;
  /** テスト用（既定は PRESENT_CLAUDE_CONFIG.timeoutMs） */
  timeoutMs?: Partial<Record<PresentClaudeCall, number>>;
  /** 3 案の分け方（flags.ts PRESENT_DESIGN_STRATEGY。既定 roles＝今の方式）。angles はリニューアルの brief だけ切り口を返させる */
  strategy?: 'roles' | 'angles';
}

/** 送る要求（ツール・fallbacks を持たない。未知のモデルは throw＝設定の誤り＝送っていない） */
export function buildPresentRequest(call: PresentClaudeCall, userMessage: string, schema: Record<string, unknown>, system: string = SYSTEMS[call], maxTokens: number = PRESENT_CLAUDE_CONFIG.maxTokens[call]): Anthropic.MessageStreamParams {
  if (!PRICED_MODELS.includes(PRESENT_CLAUDE_CONFIG.model)) throw new Error('unknown model');
  return {
    model: PRESENT_CLAUDE_CONFIG.model,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: userMessage }],
    thinking: { type: 'adaptive' },
    output_config: { effort: PRESENT_CLAUDE_CONFIG.effort, format: { type: 'json_schema', schema } },
  };
}

class TimeoutSignal extends Error {}

/** 予約の最悪値（入力 = 上限文字 + system の最悪トークン。art の system は規則 ＋ 知識だが、知識は INPUT_CAP_CHARS.art に含める） */
function worstCaseOf(call: PresentClaudeCall, strategy: 'roles' | 'angles' = 'roles'): { inputTokens: number; outputTokens: number; model: string } {
  return {
    // 0.63.0: brief は新設の system も同じ予約で送る（大きい方。今の文の長さでは両方 2,000 で同じ）
    inputTokens: INPUT_CAP_CHARS[call] + (call === 'brief' ? Math.max(systemTokensOf(BRIEF_SYSTEM), systemTokensOf(BRIEF_SYSTEM_NEW), strategy === 'angles' ? systemTokensOf(BRIEF_SYSTEM_ANGLES) : 0) : systemTokensOf(SYSTEMS[call])),
    outputTokens: call === 'brief' && strategy === 'angles' ? PRESENT_BRIEF_ANGLES_MAX_TOKENS : PRESENT_CLAUDE_CONFIG.maxTokens[call],
    model: PRESENT_CLAUDE_CONFIG.model,
  };
}

export function createClaudeAdapter(deps: ClaudeAdapterDeps): ClaudeAdapter {
  const now = deps.now ?? Date.now;
  let client: PresentClaudeClient | null = deps.client ?? null;
  const getClient = (): PresentClaudeClient => (client ??= createPresentAnthropicClient({ apiKey: deps.apiKey ?? '' }));

  async function run<T>(
    call: PresentClaudeCall,
    userMessage: string,
    schema: Record<string, unknown>,
    validate: (raw: unknown) => T | null,
    system?: string,
    maxTokens?: number,
  ): Promise<ClaudeResult<T>> {
    const started = now();
    const failed = (code: (typeof FAIL_CODE)[PresentClaudeCall] | 'ai-timeout', sent: boolean, httpStatus: number | null): ClaudeResult<T> => {
      const r = { ok: false as const, code, sent, httpStatus, durationMs: now() - started };
      deps.logger?.warn('present claude failed', { call, code, sent, httpStatus, durationMs: r.durationMs });
      return r;
    };
    let params: Anthropic.MessageStreamParams;
    let c: PresentClaudeClient;
    try {
      params = buildPresentRequest(call, userMessage, schema, system, maxTokens);
      c = getClient();
    } catch {
      return failed(FAIL_CODE[call], false, null);
    }
    const ac = new AbortController();
    const limit = deps.timeoutMs?.[call] ?? PRESENT_CLAUDE_CONFIG.timeoutMs[call];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(new TimeoutSignal());
      }, limit);
    });
    let message: Anthropic.Message;
    try {
      message = (await Promise.race([c.create(params, { signal: ac.signal }), timeout])).message;
    } catch (e) {
      if (e instanceof TimeoutSignal || ac.signal.aborted) return failed('ai-timeout', true, null);
      const k = classifyError(e);
      return failed(k.code === 'timeout' ? 'ai-timeout' : FAIL_CODE[call], true, k.httpStatus ?? null);
    } finally {
      clearTimeout(timer);
    }
    const u = message?.usage;
    const tokens = { input: u?.input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, output: u?.output_tokens ?? 0 };
    if (message?.stop_reason !== 'end_turn') return failed(FAIL_CODE[call], true, null);
    const text = (message.content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return failed(FAIL_CODE[call], true, null);
    }
    const value = validate(parsed);
    if (value === null) return failed(FAIL_CODE[call], true, null);
    const durationMs = now() - started;
    const usage = { inputTokens: tokens.input + tokens.cacheWrite + tokens.cacheRead, outputTokens: tokens.output };
    deps.logger?.info('present claude ok', { call, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, durationMs });
    return { ok: true, value, usage, costMicroUsd: costMicroUsd(PRESENT_CLAUDE_CONFIG.model, tokens), durationMs };
  }

  return {
    brief({ outline, answers, newSite, client }: { outline: PresentOutline | null; answers: PresentAnswers; newSite?: PresentNewSiteBriefInput | null; client?: PresentClientRequest | null }) {
      // 0.66.0: 自由設計（無ければ null＝今の文と同じ）
      const cj = clientRequestJson(client);
      // 0.63.0 新設: <new_site>（種類＋redact 済みの追加情報）と新設の設問の文言・新設の system（リニューアルは下の今の文のまま）
      if (newSite) {
        const msg = buildNewSiteBriefMessage(newSiteForPrompt(newSite), answersForPrompt(answers, 'new').json, cj);
        return run('brief', msg, BRIEF_SCHEMA, (raw) => validateBrief(raw, answers, 'new'), BRIEF_SYSTEM_NEW);
      }
      const o = outline ? outlineForPrompt(outline).json : null;
      if (deps.strategy === 'angles')
        return run('brief', buildBriefMessage(o, answersForPrompt(answers).json, cj), BRIEF_SCHEMA_ANGLES, (raw) => validateBriefAngles(raw, answers), BRIEF_SYSTEM_ANGLES, PRESENT_BRIEF_ANGLES_MAX_TOKENS);
      return run('brief', buildBriefMessage(o, answersForPrompt(answers).json, cj), BRIEF_SCHEMA, (raw) => validateBrief(raw, answers));
    },
    check({ brief, visibleText, knownText }: { brief: PresentBrief; visibleText: string; knownText: string }) {
      const visible = cleanText(visibleText, PRESENT_PROMPT_CAPS.visibleChars);
      // データ欄の JSON が上限を超えないよう、エスケープ後の長さで切る
      let vj = dataJson(visible);
      let v = visible;
      while (vj.length > PRESENT_PROMPT_CAPS.visibleChars && v.length > 0) {
        v = v.slice(0, Math.max(0, v.length - (vj.length - PRESENT_PROMPT_CAPS.visibleChars) - 4));
        vj = dataJson(v);
      }
      return run('check', buildCheckMessage(briefForPrompt(brief), vj), CHECK_SCHEMA, (raw) => validateCheck(raw, visible, knownText));
    },
    async artDirection(input: PresentArtInput) {
      const started = now();
      let system: string;
      let msg: string;
      try {
        system = buildArtSystem(input.knowledge);
        msg = buildArtMessage(briefForArt(input.brief), siteSummaryForArt(input.site), input.persona, clientRequestJson(input.client));
      } catch {
        deps.logger?.warn('present claude failed', { call: 'art', code: 'art-failed', sent: false, httpStatus: null, durationMs: now() - started });
        return { ok: false, code: 'art-failed', sent: false, httpStatus: null, durationMs: now() - started };
      }
      // 送る字数 ≤ 予約の入力の上限（r1 S7）。超えたら送らない（sent:false＝予約は release）
      const max = typeof input.maxInputChars === 'number' && Number.isFinite(input.maxInputChars) ? input.maxInputChars : 0;
      if (system.length + msg.length > max) {
        deps.logger?.warn('present claude failed', { call: 'art', code: 'art-too-large', sent: false, httpStatus: null, durationMs: now() - started });
        return { ok: false, code: 'art-too-large', sent: false, httpStatus: null, durationMs: now() - started };
      }
      const site = input.site ?? null;
      const r = await run(
        'art',
        msg,
        ART_SCHEMA,
        (raw) => {
          const v = validateArtDirection(raw, { site, knowledge: input.knowledge });
          // 空にした数と理由の列挙だけ（値は出さない。AC-10・S8）
          if (v && v.reasons.length) deps.logger?.info('present claude art rule', { call: 'art', blanked: v.blanked, reasons: [...new Set(v.reasons)].sort() });
          return v;
        },
        system,
      );
      if (!r.ok) return r;
      return { ...r, value: r.value.variants as PresentArtVariant[] };
    },
    artWorstCase() {
      return worstCaseOf('art', deps.strategy);
    },
    worstCase(call) {
      return worstCaseOf(call, deps.strategy);
    },
  };
}
