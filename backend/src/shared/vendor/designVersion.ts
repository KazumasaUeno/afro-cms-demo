// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/designVersion.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * デザインの版文書（projects/{pid}/designVersions/r{N}）を組む allowlist の純関数と contentHash（LIVE_DESIGN_IMPL_PLAN U-S2・Q-6・Q-11・Q-15。
 * LIVE_DESIGN_DATA §2.3・§2.4。threat model DS-3・DS-13・DS-24）。クライアントとサーバーで共有。
 * - 版はお客様が読む。書く項目は DESIGN_CTX_SHAPE・DESIGN_META_KEYS・basis の深い allowlist だけで組み、入力をスプレッドしない
 *   （DesignContext に将来足したキー・mood・brandNote・projectId・variantCopy・score・回答が黙って版へ写らない＝D-03・AC-03）
 * - 色は #RRGGBB、書体は DESIGN_VARIANTS の列挙だけ。違えば throw（版の値を style の url() にさせない＝DS-13・DT-22）
 * - accent が無い（undefined・キー無し）ときはキーを書かない（undefined を書かない。hash は canonicalJson が undefined を落とすので同じ）
 * - design/internal.aiCopy の型 DesignCopy・DesignInternalDoc の正はこのファイル（Q-15。U-F1・U-F2 は import するだけ）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
type AnswerValue = any; type DesignId = 'minimal' | 'creative' | 'premium'; type DesignVariant = any; type SitemapNode = any; type SitemapState = any; type RequirementQuestion = any;
import { canonicalJson, sha256Hex } from './answersHash.ts';
import { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from './designVariants.ts';
import { HEX_COLOR as HEX } from './designRules.ts';

/** 版のテンプレート（previews/*・DeviceFrameView）の版。見た目を変える PR で上げ、旧テンプレートを残す（DS-24・DATA §9.3 (a)） */
export const DESIGN_TEMPLATE_VERSION = 'dsg-tpl@1';

/** 版の ctx の形（トップ 19 キー。cta2 は AI 文言の版だけ・accent は色があるときだけ。入れ子と配列の上限つき）。security r1 正誤表 M-1 */
export const DESIGN_CTX_SHAPE = {
  keys: ['siteName', 'logo', 'domain', 'nav', 'ctaLabel', 'cta2', 'ctaShort', 'eyebrow', 'headline', 'sub', 'display', 'strip', 'accent', 'highlights', 'listTitle', 'items', 'coffee', 'footer', 'pages'] as const,
  highlightKeys: ['no', 'title', 'en', 'text'] as const,
  itemKeys: ['name', 'note', 'meta'] as const,
  pageKeys: ['key', 'label', 'path', 'lead', 'blocks', 'cta'] as const,
  blockKeys: ['title', 'text'] as const,
  /** display はちょうど 3 要素（多い分は捨てる・足りなければ throw） */
  displayLength: 3,
  /** 2 画面目は最大 2（トップ以外。多い分は捨てる） */
  maxPages: 2,
} as const;

/** 版の meta（DesignVariant から id・score を除いた 6 キー） */
export const DESIGN_META_KEYS = ['label', 'name', 'tagline', 'description', 'palette', 'fonts'] as const;
export const DESIGN_PALETTE_LENGTH = 4;

/** 版の basis（6 キー。aiRequestId・promptVersion は AI 文言の版だけ） */
export const DESIGN_BASIS_KEYS = ['sitemapRevision', 'sitemapContentHash', 'reqRevision', 'answersSeq', 'aiRequestId', 'promptVersion'] as const;

/** 書体の列挙（DESIGN_VARIANTS の値だけ） */
export const DESIGN_FONTS: readonly string[] = [...new Set(DESIGN_VARIANTS.map((v) => v.fonts))];


/* ---------- 型 ---------- */

export interface DesignVersionBlock { title: string; text: string }
export interface DesignVersionPage { key: string; label: string; path: string; lead: string; blocks: DesignVersionBlock[]; cta: boolean }
export interface DesignVersionCtx {
  siteName: string;
  logo: string;
  domain: string;
  nav: string[];
  ctaLabel: string;
  /** 無ければキー無し（規則の文言の版。描画時は copyFor が作る） */
  cta2?: string;
  ctaShort: string;
  eyebrow: string;
  headline: string[];
  sub: string;
  display: [string, string, string];
  strip: string;
  /** 無ければキー無し */
  accent?: string;
  highlights: { no: string; title: string; en: string; text: string }[];
  listTitle: string;
  items: { name: string; note: string; meta: string }[];
  coffee: boolean;
  footer: string;
  pages: DesignVersionPage[];
}
export interface DesignVersionMeta {
  label: string;
  name: string;
  tagline: string;
  description: string;
  palette: [string, string, string, string];
  fonts: string;
}
export interface DesignVersionBasis {
  sitemapRevision: number;
  sitemapContentHash: string;
  reqRevision: number;
  answersSeq: number;
  aiRequestId?: string;
  promptVersion?: string;
}
export type DesignCopySource = 'ai' | 'rule';

/** 版文書のうち toDesignVersion が組む部分（contentHash・submittedAt・submittedBy は submit が足す） */
export interface DesignVersionDoc {
  schemaVersion: 1;
  revision: number;
  templateVersion: string;
  offered: DesignId[];
  variants: Record<DesignId, { meta: DesignVersionMeta; ctx: DesignVersionCtx }>;
  copySource: DesignCopySource;
  basis: DesignVersionBasis;
}

/** AI 文言（LIVE_DESIGN_AI §3.3 の検査・正規化済み。案ごとのトップと 2 画面目） */
export interface DesignCopyTop {
  eyebrow: string;
  headline: string[];
  sub: string;
  cta: string;
  cta2: string;
  display: [string, string, string];
  strip: string;
  highlights: { title: string; text: string }[];
  itemNotes: string[];
}
export interface DesignCopyPage { lead: string; blocks: { title: string; text: string }[] }
export interface DesignCopyVariant { top: DesignCopyTop; page: DesignCopyPage | null }
export type DesignCopy = Record<DesignId, DesignCopyVariant>;

/** projects/{pid}/design/internal（admin・担当だけ。書くのは worker だけ）。時刻は Firestore の Timestamp（共有コードは型を持たない） */
export interface DesignInternalBasis { sitemapRevision: number; sitemapContentHash: string; reqRevision: number; answersSeq: number }
export interface DesignInternalDoc {
  schemaVersion: 1;
  /** 無ければキー無し */
  aiCopy?: DesignCopy;
  basis: DesignInternalBasis;
  aiRequestId?: string;
  promptVersion?: string;
  model?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

/* ---------- 検査つきの写し ---------- */

export class DesignVersionError extends Error {
  public readonly field: string;
  constructor(field: string) {
    super(`design version: invalid ${field}`);
    this.name = 'DesignVersionError'; this.field = field;
  }
}

const obj = (v: unknown, f: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DesignVersionError(f);
  return v as Record<string, unknown>;
};
const str = (v: unknown, f: string): string => {
  if (typeof v !== 'string') throw new DesignVersionError(f);
  return v;
};
const bool = (v: unknown, f: string): boolean => {
  if (typeof v !== 'boolean') throw new DesignVersionError(f);
  return v;
};
const int = (v: unknown, f: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new DesignVersionError(f);
  return v;
};
const arr = (v: unknown, f: string): unknown[] => {
  if (!Array.isArray(v)) throw new DesignVersionError(f);
  return v;
};
const strs = (v: unknown, f: string): string[] => arr(v, f).map((x, i) => str(x, `${f}[${i}]`));
const hex = (v: unknown, f: string): string => {
  if (typeof v !== 'string' || !HEX.test(v)) throw new DesignVersionError(f);
  return v;
};

function pickCtx(raw: unknown, f: string): DesignVersionCtx {
  const c = obj(raw, f);
  const display = strs(c.display, `${f}.display`);
  if (display.length < DESIGN_CTX_SHAPE.displayLength) throw new DesignVersionError(`${f}.display`);
  const out: DesignVersionCtx = {
    siteName: str(c.siteName, `${f}.siteName`),
    logo: str(c.logo, `${f}.logo`),
    domain: str(c.domain, `${f}.domain`),
    nav: strs(c.nav, `${f}.nav`),
    ctaLabel: str(c.ctaLabel, `${f}.ctaLabel`),
    ctaShort: str(c.ctaShort, `${f}.ctaShort`),
    eyebrow: str(c.eyebrow, `${f}.eyebrow`),
    headline: strs(c.headline, `${f}.headline`),
    sub: str(c.sub, `${f}.sub`),
    display: [display[0], display[1], display[2]],
    strip: str(c.strip, `${f}.strip`),
    highlights: arr(c.highlights, `${f}.highlights`).map((x, i) => {
      const h = obj(x, `${f}.highlights[${i}]`);
      return { no: str(h.no, `${f}.highlights[${i}].no`), title: str(h.title, `${f}.highlights[${i}].title`), en: str(h.en, `${f}.highlights[${i}].en`), text: str(h.text, `${f}.highlights[${i}].text`) };
    }),
    listTitle: str(c.listTitle, `${f}.listTitle`),
    items: arr(c.items, `${f}.items`).map((x, i) => {
      const it = obj(x, `${f}.items[${i}]`);
      return { name: str(it.name, `${f}.items[${i}].name`), note: str(it.note, `${f}.items[${i}].note`), meta: str(it.meta, `${f}.items[${i}].meta`) };
    }),
    coffee: bool(c.coffee, `${f}.coffee`),
    footer: str(c.footer, `${f}.footer`),
    pages: arr(c.pages, `${f}.pages`).slice(0, DESIGN_CTX_SHAPE.maxPages).map((x, i) => {
      const p = obj(x, `${f}.pages[${i}]`);
      return {
        key: str(p.key, `${f}.pages[${i}].key`),
        label: str(p.label, `${f}.pages[${i}].label`),
        path: str(p.path, `${f}.pages[${i}].path`),
        lead: str(p.lead, `${f}.pages[${i}].lead`),
        blocks: arr(p.blocks, `${f}.pages[${i}].blocks`).map((y, j) => {
          const b = obj(y, `${f}.pages[${i}].blocks[${j}]`);
          return { title: str(b.title, `${f}.pages[${i}].blocks[${j}].title`), text: str(b.text, `${f}.pages[${i}].blocks[${j}].text`) };
        }),
        cta: bool(p.cta, `${f}.pages[${i}].cta`),
      };
    }),
  };
  // accent はキー無し（undefined を書かない）。あれば hex だけ
  if (c.accent !== undefined && c.accent !== null) out.accent = hex(c.accent, `${f}.accent`);
  // cta2 も無ければキー無し（規則の版の形・contentHash を変えない）
  if (c.cta2 !== undefined) out.cta2 = str(c.cta2, `${f}.cta2`);
  return out;
}

function pickMeta(raw: unknown, f: string): DesignVersionMeta {
  const m = obj(raw, f);
  const palette = arr(m.palette, `${f}.palette`);
  if (palette.length < DESIGN_PALETTE_LENGTH) throw new DesignVersionError(`${f}.palette`);
  const fonts = str(m.fonts, `${f}.fonts`);
  if (!DESIGN_FONTS.includes(fonts)) throw new DesignVersionError(`${f}.fonts`);
  return {
    label: str(m.label, `${f}.label`),
    name: str(m.name, `${f}.name`),
    tagline: str(m.tagline, `${f}.tagline`),
    description: str(m.description, `${f}.description`),
    palette: [hex(palette[0], `${f}.palette[0]`), hex(palette[1], `${f}.palette[1]`), hex(palette[2], `${f}.palette[2]`), hex(palette[3], `${f}.palette[3]`)],
    fonts,
  };
}

function pickBasis(raw: unknown): DesignVersionBasis {
  const b = obj(raw, 'basis');
  const out: DesignVersionBasis = {
    sitemapRevision: int(b.sitemapRevision, 'basis.sitemapRevision'),
    sitemapContentHash: str(b.sitemapContentHash, 'basis.sitemapContentHash'),
    reqRevision: int(b.reqRevision, 'basis.reqRevision'),
    answersSeq: int(b.answersSeq, 'basis.answersSeq'),
  };
  if (b.aiRequestId !== undefined) out.aiRequestId = str(b.aiRequestId, 'basis.aiRequestId');
  if (b.promptVersion !== undefined) out.promptVersion = str(b.promptVersion, 'basis.promptVersion');
  return out;
}

export interface ToDesignVersionInput {
  /** 案ごとの DesignContext（copyFor・aiCopy を畳み込んだ後の値）。OFFERED_DESIGN_IDS の案はすべて必須 */
  ctxByVariant: Partial<Record<DesignId, unknown>>;
  /** 案ごとの DesignVariant（personalize 済み）。score・id は捨てる */
  metaByVariant: Partial<Record<DesignId, unknown>>;
  copySource: DesignCopySource;
  basis: unknown;
  revision: number;
}

/** 版文書の本体を深い allowlist で組む（入力をスプレッドしない）。不正な形・色・書体は DesignVersionError */
export function toDesignVersion({ ctxByVariant, metaByVariant, copySource, basis, revision }: ToDesignVersionInput): DesignVersionDoc {
  if (copySource !== 'ai' && copySource !== 'rule') throw new DesignVersionError('copySource');
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) throw new DesignVersionError('revision');
  const offered = [...OFFERED_DESIGN_IDS];
  const variants = {} as Record<DesignId, { meta: DesignVersionMeta; ctx: DesignVersionCtx }>;
  for (const id of offered) {
    variants[id] = { meta: pickMeta(metaByVariant?.[id], `variants.${id}.meta`), ctx: pickCtx(ctxByVariant?.[id], `variants.${id}.ctx`) };
  }
  return { schemaVersion: 1, revision, templateVersion: DESIGN_TEMPLATE_VERSION, offered, variants, copySource, basis: pickBasis(basis) };
}

/** 版の contentHash = sha256(canonicalJson({templateVersion, offered, variants, copySource}))（DATA §2.4。承認の照合に使う） */
export function designContentHashOf(doc: Pick<DesignVersionDoc, 'templateVersion' | 'offered' | 'variants' | 'copySource'>): Promise<string> {
  return sha256Hex(canonicalJson({ templateVersion: doc.templateVersion, offered: doc.offered, variants: doc.variants, copySource: doc.copySource }));
}
