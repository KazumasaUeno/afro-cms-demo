/**
 * PRESENT_AI_MODE=mock の出口（SiteFetcher / ClaudeAdapter / StitchGenerator。PRESENT_LIVE_PLAN §8 U5・§9・AC19）。
 * - 外部へ一切送らない（サイトも取得しない）。架空の固定データ（fixtures/mockData.ts）を少し待ってから返す
 * - 費用 0（予約は 0 円・Stitch 単位 0 で台帳を通す＝本物と同じ経路を通る）。テストでは jpy / fail / delayMs を注入する
 * - Stitch のキー・Anthropic のキーを使わない（mock は Secret を結ばずにデプロイできる。flags.ts presentWorkerSecretNames）
 */
import { deflateSync } from 'node:zlib';
import { parseSiteUrl } from '../ai/site/url';
import { PRESENT_ART_LIMITS, PRESENT_SITE_TYPE_LABELS, PRESENT_TEXT_LIMITS, type PresentAnswers, type PresentBrief, type PresentSiteStyle, type PresentVariantIndex } from '../ai/shared/presentContract';
import { MOCK_ART_VARIANTS, MOCK_BEFORE_HTML, MOCK_BRIEF_BASE, MOCK_CHECK, MOCK_OUTLINE, MOCK_TONES, mockVariantHtml, mockVisibleText } from './fixtures/mockData';
import { parseTailwindConfig } from './afterHtml';
import { STC_VARIANT_PALETTES, stitchVariantPalette } from './prompts';
import { annotateBeforeImages } from './imageInventory';
import { injectCspMeta, PRESENT_BEFORE_CSP } from './sanitize';
import { sanitizeStitchHtml } from './stitchHtml';
import type { ClaudeAdapter, ClaudeResult, PresentArtInput, SiteFetcher, StitchGenerator, StitchResult } from './ports';

export interface MockOptions {
  /** 1 回の待ち（ミリ秒）。既定は brief 800 / check 400 / art 600 / stitch 1500 */
  delayMs?: number;
  /** 失敗させる呼び出し（テスト用） */
  /** stitch = PC 案の番号・stitchMobile = 0.66.0 スマホ案（deviceType MOBILE）の番号 */
  fail?: { brief?: boolean; check?: boolean; art?: boolean; stitch?: PresentVariantIndex[]; stitchMobile?: PresentVariantIndex[] };
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const wait = (o: MockOptions, ms: number) => (o.sleep ?? defaultSleep)(o.delayMs ?? ms);

/** 0.59.0: mock のサイトの色と書体の種類（合成の色。お客様の色ではない） */
export const MOCK_SITE_STYLE: PresentSiteStyle = { bg: '#FAF6EE', text: '#2B2B2B', primary: '#2F6DB5', accent: '#E0823A', fontKind: 'sans' };

/** 架空のサイト（URL は形だけ確かめる。取得しない。表示用のホストは入力のホスト） */
export function createMockSiteFetcher(o: MockOptions = {}): SiteFetcher {
  return {
    async snapshot(url: string) {
      const started = Date.now();
      let host: string;
      try {
        host = parseSiteUrl(url).hostname;
      } catch {
        return { ok: false, code: 'url-invalid', elapsedMs: 0 };
      }
      await wait(o, 200);
      const before = annotateBeforeImages(injectCspMeta(mockBeforeHtmlWithImages(), PRESENT_BEFORE_CSP));
      return {
        ok: true,
        snapshot: {
          finalHost: host,
          outline: MOCK_OUTLINE,
          beforeHtml: before.html,
          beforeImages: before.images,
          bytes: MOCK_BEFORE_HTML.length,
          cssFiles: 0,
          siteStyle: { ...MOCK_SITE_STYLE },
          siteStyleStatus: 'ok',
          elapsedMs: Date.now() - started,
        },
      };
    },
  };
}

function pick<T extends string>(answers: PresentAnswers, qid: string, allowed: readonly T[], fallback: T): T {
  const c = answers[qid]?.choices?.[0];
  return (allowed as readonly string[]).includes(c ?? '') ? (c as T) : fallback;
}

const IMPRESSION_LABEL: Record<string, string> = { trust: '信頼', warm: 'あたたかい', bright: '明るい', modern: '先進的', elegant: '上品', friendly: '親しみ' };
const GOAL_LABEL: Record<string, string> = { apply: '応募', contact: '問い合わせ', reserve: '予約', brochure: '資料請求', other: 'その他' };

/** 回答（検査済み）から見本の brief（自由記述は入れない） */
export function mockBrief(answers: PresentAnswers): PresentBrief {
  const color = answers['d2-color']?.text ?? '';
  const hex = /#[0-9a-fA-F]{6}\b/.exec(color)?.[0] ?? null;
  return {
    ...MOCK_BRIEF_BASE,
    goal: GOAL_LABEL[answers['r1-action']?.choices?.[0] ?? ''] ?? '問い合わせ',
    impressions: (answers['d1-impression']?.choices ?? []).map((c) => IMPRESSION_LABEL[c]).filter((s): s is string => Boolean(s)),
    colorPolicy: pick(answers, 'd2-color', ['keep', 'change'] as const, 'change'),
    brandColor: hex ? hex.toUpperCase() : null,
    imagery: pick(answers, 'd3-imagery', ['photo', 'illustration', 'minimal'] as const, 'photo'),
    density: pick(answers, 'd4-density', ['rich', 'glance'] as const, 'glance'),
    device: pick(answers, 'd5-device', ['mobile', 'pc', 'both'] as const, 'both'),
  };
}

export function createMockClaude(o: MockOptions = {}): ClaudeAdapter {
  // 実費は 0（円の予約・精算の額は task.ts の PresentPricing が決める。テストはそちらで円を入れる）
  const ok = <T>(value: T, started: number): ClaudeResult<T> => ({ ok: true, value, usage: { inputTokens: 0, outputTokens: 0 }, costMicroUsd: 0, durationMs: Date.now() - started });
  return {
    async brief({ answers, newSite }) {
      const t = Date.now();
      await wait(o, 800);
      if (o.fail?.brief) return { ok: false, code: 'brief-failed', sent: true, httpStatus: null, durationMs: Date.now() - t };
      // 0.63.0 新設: 要約だけ種類に合わせる（追加情報の文は入れない）
      const b = mockBrief(answers);
      return ok(newSite ? { ...b, summary: `新設・${PRESENT_SITE_TYPE_LABELS[newSite.siteType] ?? 'その他'}のページ（見本）` } : b, t);
    },
    async check() {
      const t = Date.now();
      await wait(o, 400);
      if (o.fail?.check) return { ok: false, code: 'check-failed', sent: true, httpStatus: null, durationMs: Date.now() - t };
      return ok({ ...MOCK_CHECK, concerns: [...MOCK_CHECK.concerns], unknownFacts: [] }, t);
    },
    /** 0.61.0: 3 案分の固定値（MOCK_ART_VARIANTS。ルール層を通る形）。費用 0・外部へ送らない */
    async artDirection(input: PresentArtInput) {
      const t = Date.now();
      // 本物と同じ約束: 入力（ここでは知識の本文）が予約の入力の上限を超えたら送らない（art-too-large・sent:false。r1 S7）
      if (!(input.knowledge.length <= input.maxInputChars)) return { ok: false, code: 'art-too-large', sent: false, httpStatus: null, durationMs: 0 };
      await wait(o, 600);
      if (o.fail?.art) return { ok: false, code: 'art-failed', sent: true, httpStatus: null, durationMs: Date.now() - t };
      return ok(MOCK_ART_VARIANTS.map((v) => ({ ...v, avoid: [...v.avoid], refs: [...v.refs] })), t);
    },
    artWorstCase() {
      // 入力の上限は本物と同じ字数（task.ts は maxInputChars ≤ 0 を size-invalid で段を飛ばす。費用は mockPricing が 0）
      return { inputTokens: PRESENT_ART_LIMITS.knowledgeChars + PRESENT_ART_LIMITS.briefJsonChars + PRESENT_ART_LIMITS.siteJsonChars, outputTokens: 0, model: 'mock' };
    },
    worstCase() {
      return { inputTokens: 0, outputTokens: 0, model: 'mock' };
    },
  };
}

export function createMockStitch(o: MockOptions = {}): StitchGenerator {
  return {
    async generate(input, hooks): Promise<StitchResult> {
      const t = Date.now();
      const r = await hooks.reserveUnit(0);
      if (!r.ok) return { ok: false, code: r.code, sent: false, httpStatus: null, units: 0, durationMs: Date.now() - t };
      await wait(o, 1500);
      const isMobile = input.deviceType === 'MOBILE';
      if ((isMobile ? o.fail?.stitchMobile : o.fail?.stitch)?.includes(input.index)) return { ok: false, code: 'stitch-failed', sent: true, httpStatus: 500, units: 1, durationMs: Date.now() - t };
      // 1208 U4: 本物の指示文と同じ配色（STC_VARIANT_PALETTES が true で P があるとき。無ければ今までの見本の色）
      const palette = STC_VARIANT_PALETTES ? stitchVariantPalette(input) : null;
      const html = mockVariantHtml(input.index, palette);
      return {
        ok: true,
        units: 1,
        durationMs: Date.now() - t,
        screen: {
          html: sanitizeStitchHtml(html),
          tailwindConfig: parseTailwindConfig(html),
          // 0.66.0: スマホ案は縦長の見本（PC 案は今までどおり 320×200）
          screenshot: { mime: 'image/png', bytes: mockScreenshotPng(input.index, palette?.background ?? null, isMobile ? MOCK_MOBILE_SIZE : undefined) },
          visibleText: mockVisibleText(input.index).slice(0, PRESENT_TEXT_LIMITS.checkVisibleChars),
        },
      };
    },
    worstJpyPerCall() {
      return 0;
    },
  };
}

// ---------------------------------------------------------------------------
// 見本のスクリーンショット（PNG を生成する。上 1/3 が案の色の帯、下は白に灰色の箱）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

const hexRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** 単色の PNG（w×h。alpha なら RGBA で端を透明に。0.58.0 の mock の Before の画像） */
export function mockSolidPng(w: number, h: number, hex: string, alpha = false): Uint8Array {
  const [r, g, b] = hexRgb(hex);
  const bpp = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * bpp + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * bpp + 1);
    for (let x = 0; x < w; x++) raw.set(alpha ? [r, g, b, x < 8 || y < 8 ? 0 : 255] : [r, g, b], row + 1 + x * bpp);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const pngUrl = (b: Uint8Array) => 'data:image/png;base64,' + Buffer.from(b).toString('base64');

/** mock の Before（架空のサイト）に合成の画像を入れたもの: header のロゴ（横長）・写真 2 枚・透過のイラスト 1 枚 */
export function mockBeforeHtmlWithImages(): string {
  return MOCK_BEFORE_HTML
    .replace('<header>', '<header><img alt="ロゴ" src="' + pngUrl(mockSolidPng(360, 90, '#557a3c')) + '">')
    .replace('<h1>園のご案内</h1>', '<h1>園のご案内</h1><img alt="園庭" src="' + pngUrl(mockSolidPng(640, 420, '#86a873')) + '"><img alt="教室" src="' + pngUrl(mockSolidPng(480, 640, '#c9b28a')) + '"><img alt="キャラクター" src="' + pngUrl(mockSolidPng(320, 320, '#f2a33a', true)) + '">');
}

/** 320×200 の RGB PNG（決定的。magic byte は sniffImageMime が image/png と判定する） */
/** 0.66.0: スマホ案の見本の大きさ（縦長） */
export const MOCK_MOBILE_SIZE = { w: 180, h: 360 } as const;

export function mockScreenshotPng(index: number, tone: string | null = null, size: { w: number; h: number } = { w: 320, h: 200 }): Uint8Array {
  const { w, h } = size;
  const [r, g, b] = hexRgb(tone ?? MOCK_TONES[index % MOCK_TONES.length]);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const box = y > 90 && y < 180 && (x % 100) > 12 && (x % 100) < 92;
      const px = y < 70 ? [r, g, b] : box ? [229, 231, 235] : [255, 255, 255];
      raw.set(px, row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
