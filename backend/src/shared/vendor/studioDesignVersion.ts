// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioDesignVersion.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * スタジオ AI 版（お客様へ依頼する版）の純関数（IMPL_PLAN_STUDIO_AI_ONLY U0。DATA_STUDIO_AI_ONLY §2.2・§2.3・§4.3、THREAT SO-SEC-22）。クライアントとサーバーで共有。
 * - 目録 projects/{pid}/designVersions/r{N} は許可リスト型の組み立てだけで作る（入力をスプレッドしない。費用・runId・brief・Stitch・checkCodes・stale は入れない。submittedBy の uid は DATA §2.2 で許可）
 * - contentHash は source を含む（旧版の designContentHashOf と入力の形が違うので衝突しない）
 * - 版の種類の判定: source キー無し＝旧版（template）、'studio-ai'、それ以外は unknown（表示も承認もしない側へ倒す）
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
import { canonicalJson, sha256Hex } from './answersHash.ts';
import { DESIGN_VARIANTS, OFFERED_DESIGN_IDS } from './designVariants.ts';
import { redactText } from './redact.ts';

/** contentHash の式の版（旧式は templateVersion 'dsg-tpl@1'） */
export const STUDIO_DESIGN_HASH_VERSION = 'dsg-ai@1';
export const STUDIO_DESIGN_SOURCE = 'studio-ai';
export const STUDIO_DESIGN_SCHEMA_VERSION = 1;
/** 1 版のページ数の上限（SITEMAP_LIMITS.pages）と、3 案を掛けた HTML 文書の数 */
export const STUDIO_DESIGN_MAX_PAGES = 60;
export const STUDIO_DESIGN_MAX_HASHES = STUDIO_DESIGN_MAX_PAGES * 3;
/** 版の画像（aiImg）の数の上限: 1 ページ（run）20 枚 × 60 ページ（DATA §3.4） */
export const STUDIO_DESIGN_MAX_IMG_HASHES = STUDIO_DESIGN_MAX_PAGES * 20;

export type StudioDesignVariantId = 'minimal' | 'creative' | 'premium';

export interface StudioDesignHtmlRef { sha: string; bytes: number }
export interface StudioDesignManifestPage {
  pageKey: string; label: string; path: string;
  html: Record<string, StudioDesignHtmlRef>;
  srcGen: Record<string, number>;
}
export interface StudioDesignVariantMeta { label: string; name: string; tagline: string; description: string }
export interface StudioDesignBasis { sitemapRevision: number; sitemapContentHash: string; reqRevision: number; answersSeq: number; styleVersion: number | string }
export interface StudioDesignManifest {
  schemaVersion: 1;
  source: 'studio-ai';
  revision: number;
  offered: string[];
  variants: Record<string, StudioDesignVariantMeta>;
  pages: StudioDesignManifestPage[];
  htmlHashes: string[];
  /** 版の画像の sha（全ページ・全案の参照の和集合・重複なし。画像なしは []。contentHash には入れない＝HTML の sha が画像の sha を含む。DATA §3.4） */
  imgHashes: string[];
  pageCount: number;
  bytesTotal: number;
  basis: StudioDesignBasis;
  workHash: string;
  contentHash: string;
  submittedAt: unknown;
  submittedBy: string;
  /** お客様へ見せてよい版か（SO-INT。依頼の時点で STUDIO_AI_MODE==='on' だったときだけ true。社内確認用の版は false）。contentHash の入力 */
  customerVisible: boolean;
}

export class StudioDesignVersionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`studioDesignVersion: ${code}`);
    this.code = code;
    this.name = 'StudioDesignVersionError';
  }
}

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isInt = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;

/** 目録に入れる案の静的な情報（DESIGN_VARIANTS の値だけ。AI の mood は入れない） */
export function studioDesignVariantMetas(offered: readonly string[] = OFFERED_DESIGN_IDS): Record<string, StudioDesignVariantMeta> {
  const out: Record<string, StudioDesignVariantMeta> = {};
  for (const id of offered) {
    const v = DESIGN_VARIANTS.find((x) => x.id === id);
    if (!v) throw new StudioDesignVersionError('variant');
    out[id] = { label: v.label, name: v.name, tagline: v.tagline, description: v.description };
  }
  return out;
}

/* ---------- 版の種類 ---------- */

export type DesignVersionSource = 'template' | 'studio-ai' | 'unknown';

/** 版の文書の source。キー無し（旧版）＝template・'studio-ai'・それ以外（null・未知の値・文書でない）＝unknown */
export function designVersionSource(doc: unknown): DesignVersionSource {
  if (!isObj(doc)) return 'unknown';
  if (!Object.prototype.hasOwnProperty.call(doc, 'source') || doc.source === undefined) return 'template';
  return doc.source === STUDIO_DESIGN_SOURCE ? 'studio-ai' : 'unknown';
}

/* ---------- ハッシュ ---------- */

/** 目録（またはそれに必要な項目）の contentHash（DATA §2.3）。pages は html の sha だけを入れる。srcGen・bytes・basis は入れない */
export function studioDesignContentHashOf(doc: {
  offered: readonly string[];
  variants: Record<string, StudioDesignVariantMeta>;
  pages: readonly { pageKey: string; label: string; path: string; html: Record<string, { sha: string }> }[];
  /** 省略は false（SO-INT。お客様に見せる版かどうかも内容の一部として束ねる） */
  customerVisible?: boolean;
}): Promise<string> {
  return sha256Hex(canonicalJson({
    v: STUDIO_DESIGN_HASH_VERSION,
    source: STUDIO_DESIGN_SOURCE,
    customerVisible: doc.customerVisible === true,
    offered: doc.offered,
    variants: doc.variants,
    pages: doc.pages.map((p) => ({ pageKey: p.pageKey, label: p.label, path: p.path, html: Object.fromEntries(Object.entries(p.html).map(([k, r]) => [k, r.sha])) })),
  }));
}

/**
 * 依頼した人が見ていた作業状態（DATA §4.3）: 対象ページを pageKey 順に [{ pageKey, cur: { [variant]: [slot, curGen, 保存した HTML の sha256] } }]（ページの削除→作り直しで同じ slot・世代が別の HTML を指しても変わるように、HTML の sha256 を入れる）。
 * 画面はスタジオが購読しているページ文書から同じ関数で作り、サーバーは自分で読んだ値から作って照合する
 */
export function studioDesignWorkHash(pages: readonly { pageKey: string; cur: Record<string, readonly [string, number, string]> }[]): Promise<string> {
  const sorted = [...pages].sort((a, b) => (a.pageKey < b.pageKey ? -1 : a.pageKey > b.pageKey ? 1 : 0));
  return sha256Hex(canonicalJson(sorted.map((p) => ({ pageKey: p.pageKey, cur: p.cur }))));
}

/* ---------- 目録の許可リスト型の組み立て ---------- */

export interface StudioDesignManifestInput {
  revision: number;
  pages: readonly StudioDesignManifestPage[];
  basis: StudioDesignBasis;
  workHash: string;
  contentHash: string;
  submittedAt: unknown;
  submittedBy: string;
  customerVisible: boolean;
  /** 省略は []（画像なしの版） */
  imgHashes?: readonly string[];
}

/**
 * 目録を DATA §2.2 の項目だけで組む。入力にそれ以外のキー（費用・runId・brief・Stitch・checkCodes・stale 等）があっても書かない（submittedBy の uid は DATA §2.2 で許可）。
 * 形が違えば StudioDesignVersionError。htmlHashes・pageCount・bytesTotal は pages から計算する（入力を信用しない）
 */
export function buildStudioDesignManifest(input: StudioDesignManifestInput): StudioDesignManifest {
  if (!isInt(input.revision, 1)) throw new StudioDesignVersionError('revision');
  if (!Array.isArray(input.pages) || input.pages.length < 1 || input.pages.length > STUDIO_DESIGN_MAX_PAGES) throw new StudioDesignVersionError('pages');
  if (!HEX64.test(input.workHash) || !HEX64.test(input.contentHash)) throw new StudioDesignVersionError('hash');
  if (!isStr(input.submittedBy, 200)) throw new StudioDesignVersionError('submittedBy');
  if (typeof input.customerVisible !== 'boolean') throw new StudioDesignVersionError('customerVisible');
  const imgIn: unknown = input.imgHashes ?? [];
  if (!Array.isArray(imgIn) || imgIn.length > STUDIO_DESIGN_MAX_IMG_HASHES || imgIn.some((h) => typeof h !== 'string' || !HEX64.test(h))) throw new StudioDesignVersionError('imgHashes');
  const imgHashes = [...new Set(imgIn as string[])];
  const b = input.basis;
  if (!isObj(b) || !isInt(b.sitemapRevision, 1) || !HEX64.test(String(b.sitemapContentHash)) || !isInt(b.reqRevision, 1) || !isInt(b.answersSeq, 0)
    || !(isInt(b.styleVersion, 0) || isStr(b.styleVersion, 100))) throw new StudioDesignVersionError('basis');
  const offered = [...OFFERED_DESIGN_IDS] as string[];
  const hashes = new Set<string>();
  const seenKeys = new Set<string>();
  let bytesTotal = 0;
  const pages: StudioDesignManifestPage[] = input.pages.map((p) => {
    if (!isObj(p) || !isStr(p.pageKey, 200) || !isStr(p.label, 200) || typeof p.path !== 'string' || p.path.length > 500 || seenKeys.has(p.pageKey)) throw new StudioDesignVersionError('page');
    seenKeys.add(p.pageKey);
    const html: Record<string, StudioDesignHtmlRef> = {};
    const srcGen: Record<string, number> = {};
    for (const v of offered) {
      const r: unknown = isObj(p.html) ? p.html[v] : undefined;
      if (!isObj(r) || typeof r.sha !== 'string' || !HEX64.test(r.sha) || !isInt(r.bytes, 1)) throw new StudioDesignVersionError('html');
      const g: unknown = isObj(p.srcGen) ? p.srcGen[v] : undefined;
      if (!isInt(g, 0)) throw new StudioDesignVersionError('srcGen');
      html[v] = { sha: r.sha, bytes: r.bytes };
      srcGen[v] = g;
      hashes.add(r.sha);
      bytesTotal += r.bytes;
    }
    return { pageKey: p.pageKey, label: p.label, path: p.path, html, srcGen };
  });
  return {
    schemaVersion: STUDIO_DESIGN_SCHEMA_VERSION,
    source: STUDIO_DESIGN_SOURCE,
    revision: input.revision,
    offered,
    variants: studioDesignVariantMetas(offered),
    pages,
    htmlHashes: [...hashes],
    imgHashes,
    pageCount: pages.length,
    bytesTotal,
    basis: { sitemapRevision: b.sitemapRevision, sitemapContentHash: b.sitemapContentHash, reqRevision: b.reqRevision, answersSeq: b.answersSeq, styleVersion: b.styleVersion },
    workHash: input.workHash,
    contentHash: input.contentHash,
    submittedAt: input.submittedAt,
    submittedBy: input.submittedBy,
    customerVisible: input.customerVisible,
  };
}

/* ---------- 再承認の版（kind: 'refine'。IMPL_PLAN_STUDIO_HTML_IO U0・DATA §4。C-1: 既存の build は offered を 3 案に固定しているので別関数にした） ---------- */

export const STUDIO_REFINE_KIND = 'refine';
export interface StudioRefineManifestPage { pageKey: string; label: string; path: string; html: Record<string, StudioDesignHtmlRef> }
export interface StudioRefineManifest extends Omit<StudioDesignManifest, 'pages'> {
  kind: 'refine';
  rootRevision: number;
  prevApprovedRevision: number;
  changedPages: string[];
  pages: StudioRefineManifestPage[];
}
export interface StudioRefineManifestInput extends Omit<StudioDesignManifestInput, 'pages'> {
  selected: string;
  rootRevision: number;
  prevApprovedRevision: number;
  changedPages: readonly string[];
  /** html は採用案 1 つだけ（srcGen は持たない＝系列の版の番号を版に入れない。AC-HIO-27） */
  pages: readonly StudioRefineManifestPage[];
}

/** 再承認の版の目録: offered は [selected] 1 つ・pages は採用案の html だけ・srcGen なし。許可リスト型（入力をスプレッドしない） */
export function buildStudioRefineManifest(input: StudioRefineManifestInput): StudioRefineManifest {
  if (!(OFFERED_DESIGN_IDS as readonly string[]).includes(input.selected)) throw new StudioDesignVersionError('variant');
  if (!isInt(input.rootRevision, 1) || !isInt(input.prevApprovedRevision, 1)) throw new StudioDesignVersionError('revision');
  // 共通部分の検査は既存の組み立てに通す（採用案を 3 案分に見立てた入力を作り、検査だけ流用する）
  const sel = input.selected;
  if (!Array.isArray(input.pages)) throw new StudioDesignVersionError('pages');
  const asThree = input.pages.map((p) => {
    const r: unknown = isObj(p) && isObj(p.html) ? p.html[sel] : undefined;
    if (!isObj(r)) throw new StudioDesignVersionError('html');
    return { pageKey: p.pageKey, label: p.label, path: p.path, html: Object.fromEntries(OFFERED_DESIGN_IDS.map((v) => [v, r])) as unknown as Record<string, StudioDesignHtmlRef>, srcGen: Object.fromEntries(OFFERED_DESIGN_IDS.map((v) => [v, 0])) as Record<string, number> };
  });
  const base = buildStudioDesignManifest({ ...input, pages: asThree });
  const keys = new Set(base.pages.map((p) => p.pageKey));
  const changed = [...input.changedPages];
  if (changed.some((k) => typeof k !== 'string' || !keys.has(k)) || new Set(changed).size !== changed.length) throw new StudioDesignVersionError('changedPages');
  const pages: StudioRefineManifestPage[] = base.pages.map((p) => ({ pageKey: p.pageKey, label: p.label, path: p.path, html: { [sel]: p.html[sel] } }));
  const bytesTotal = pages.reduce((n, p) => n + p.html[sel].bytes, 0);
  return {
    schemaVersion: base.schemaVersion, source: base.source, kind: STUDIO_REFINE_KIND, revision: base.revision, rootRevision: input.rootRevision, prevApprovedRevision: input.prevApprovedRevision,
    offered: [sel], variants: studioDesignVariantMetas([sel]), pages, changedPages: changed,
    htmlHashes: [...new Set(pages.map((p) => p.html[sel].sha))], imgHashes: base.imgHashes, pageCount: pages.length, bytesTotal, basis: base.basis,
    workHash: base.workHash, contentHash: base.contentHash, submittedAt: base.submittedAt, submittedBy: base.submittedBy, customerVisible: base.customerVisible,
  };
}

/** 目録の項目集合（テストで固定する。DATA §2.2） */
export const STUDIO_DESIGN_MANIFEST_KEYS = [
  'schemaVersion', 'source', 'revision', 'offered', 'variants', 'pages', 'htmlHashes', 'imgHashes', 'pageCount', 'bytesTotal', 'basis', 'workHash', 'contentHash', 'submittedAt', 'submittedBy', 'customerVisible',
] as const;

/** 再承認の版の項目集合（テストで固定。系列の版の番号・取り込んだ人・ack を含まない） */
export const STUDIO_REFINE_MANIFEST_KEYS = [...STUDIO_DESIGN_MANIFEST_KEYS, 'kind', 'rootRevision', 'prevApprovedRevision', 'changedPages'] as const;

/* ---------- 表示文字の連絡先の置き換え（P-1 / SO-SEC-22） ---------- */

export const CONTACT_PLACEHOLDER = '[連絡先]';
const REDACTED_TOKENS = /\[(?:URL|メール|電話|郵便番号)\]/g;
/** 裸のドメイン（スキームなし）。偽陽性を避けるため既知の TLD だけ。`foo.co.jp` のような形 */
const BARE_DOMAIN_RE = /(?<![A-Za-z0-9._%+@-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:co\.jp|or\.jp|ne\.jp|ac\.jp|go\.jp|com|net|org|jp|info|biz|io|shop|store|tokyo|asia|online|site|app|dev)(?![A-Za-z0-9-])(?:\/[^\s<>"'「」（）()、。]*)?/giu;
const TAG_SPLIT = /(<[a-zA-Z/!][^>]*>)/g;
const TEXT_ATTRS = /(\b(?:alt|title|aria-label|placeholder)\s*=\s*)("[^"]*"|'[^']*')/gi;

function scrubPlain(text: string): string {
  return redactText(text).replace(BARE_DOMAIN_RE, '[URL]').replace(REDACTED_TOKENS, CONTACT_PLACEHOLDER);
}

/** 連絡先の判定に効く文字の実体参照（&#45; &#x40; &commat; 等）。ブラウザが表示する文字へ直してから判定するための表（全部ではない。未知の名前は触らない） */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.', hyphen: '-', dash: '-', minus: '-', plus: '+', colon: ':', sol: '/',
  lpar: '(', rpar: ')', num: '#', percnt: '%', lowbar: '_', comma: ',', semi: ';', equals: '=', quest: '?', excl: '!', ast: '*', lsqb: '[', rsqb: ']',
};
function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,10}));/g, (m, d: string | undefined, h: string | undefined, n: string | undefined) => {
    if (n !== undefined) return NAMED_ENTITIES[n] ?? NAMED_ENTITIES[n.toLowerCase()] ?? m;
    const cp = d !== undefined ? Number(d) : parseInt(h as string, 16);
    if (!Number.isInteger(cp) || cp < 1 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return m;
    return String.fromCodePoint(cp);
  });
}
/** 実体参照を戻さずに HTML の文字として安全にする（置き換えが起きたときだけ使う）。既に実体参照の形の & は残す */
const reescape = (s: string): string => s.replace(/&(?![a-zA-Z#][a-zA-Z0-9]*;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 実体参照を表示される文字に直して判定し、置き換えが 1 つも無ければ元の文字列をそのまま返す（無関係の実体参照を書き換えない） */
function scrub(text: string): string {
  const plain = decodeEntities(text);
  const out = scrubPlain(plain);
  if (out === plain) return text;
  return plain === text ? out : reescape(out);
}

/**
 * HTML の表示文字（タグの外の文字と alt/title/aria-label/placeholder）から電話・メール・URL・郵便番号・裸のドメインを `[連絡先]` に置き換える。
 * 式は redactText（redact.ts）を使い、裸のドメインだけ足す。タグ・属性（CSP の meta を含む）・<style> と <script> の中は触らない。決定的で、2 回掛けても同じ
 */
export function replaceContactsInHtml(html: string): { html: string; replaced: number } {
  let replaced = 0;
  const count = (before: string, after: string) => { replaced += (after.match(/\[連絡先\]/g)?.length ?? 0) - (before.match(/\[連絡先\]/g)?.length ?? 0); };
  let rawIn: string | null = null; // <style>・<script> の中
  // split の捕捉グループにより、奇数番目がタグ・偶数番目がタグの外の文字
  const out = html.split(TAG_SPLIT).map((seg, i) => {
    if (seg === '') return seg;
    if (i % 2 === 1) {
      const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(seg);
      if (!m) return seg;
      const name = m[2].toLowerCase();
      if (m[1] === '/') { if (rawIn === name) rawIn = null; return seg; }
      if (name === 'style' || name === 'script') rawIn = name;
      return seg.replace(TEXT_ATTRS, (_all, head: string, val: string) => {
        const q = val[0]; const inner = val.slice(1, -1); const s = scrub(inner);
        count(inner, s);
        return `${head}${q}${s}${q}`;
      });
    }
    if (rawIn) return seg;
    const s = scrub(seg);
    count(seg, s);
    return s;
  }).join('');
  return { html: out, replaced };
}
