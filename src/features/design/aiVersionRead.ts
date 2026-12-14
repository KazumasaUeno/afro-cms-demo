/**
 * スタジオ AI 版の読み口（IMPL_PLAN_STUDIO_AI_ONLY U0 ③。DATA_STUDIO_AI_ONLY §2.2・THREAT SO-SEC-01・03）。
 * 目録（designVersions/r{N}）→ ページの 3 案を HTML 文書 ID（sha）で get → sha256 を再計算して目録と照合 → validateStudioSavedVariant → studioAiHtmlRenderable。
 * 通らない案は html を返さない（表示にも承認の有効化にも使わせない）。購読（Listener）は張らない。版ごとのメモリキャッシュ（同じ sha の再取得なし）。
 * Firestore には依存しない（取得関数 fetchHtml を渡す。実体は画面側が `designVersions/r{N}/aiHtml/{sha}` の getDoc で組む）
 */
import { sha256Hex } from '@/shared/ai/answersHash';
import { validateStudioSavedVariant } from '@/shared/ai/studioAiSaved';
import { designVersionSource } from '@/shared/ai/studioDesignVersion';
import { studioAiHtmlRenderable } from '@/features/studioAi/studioAiUi';

export type AiVersionReason = 'not-ai-version' | 'no-page' | 'missing' | 'fetch-failed' | 'hash-mismatch' | 'invalid' | 'unrenderable';
export type AiVersionVariantRead = { ok: true; html: string; sha: string } | { ok: false; reason: AiVersionReason };
export interface AiVersionPageRead {
  pageKey: string;
  variants: Record<string, AiVersionVariantRead>;
  /** 3 案すべて読めて検査を通った（承認ボタンを有効にしてよい条件の一部。SO-D2） */
  allOk: boolean;
  /** ページごと読めなかったときの理由（目録が AI 版でない・ページが無い） */
  reason?: AiVersionReason;
}

/** aiHtml/{sha} の 1 文書（保存形）。形の検査は validateStudioSavedVariant が行う */
export interface AiHtmlDoc { html?: unknown; bytes?: unknown; htmlSha256?: unknown }
export type FetchAiHtml = (sha: string) => Promise<AiHtmlDoc | null | undefined>;
/** 版ごとのキャッシュ（キーは `${contentHash}:${sha}`。読めなかった結果も持つ＝同じ失敗で取り直さない。呼び出し側が版を離れたら捨てる） */
export type AiVersionCache = Map<string, Promise<AiVersionVariantRead>>;

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

async function readOne(variant: string, sha: string, bytes: unknown, fetchHtml: FetchAiHtml): Promise<AiVersionVariantRead> {
  let doc: AiHtmlDoc | null | undefined;
  try {
    doc = await fetchHtml(sha);
  } catch {
    return { ok: false, reason: 'fetch-failed' };
  }
  if (!doc || typeof doc.html !== 'string') return { ok: false, reason: 'missing' };
  // 目録の sha（承認する物の同一性）と、本文から再計算した sha と、文書自身の申告がすべて一致すること
  if (doc.htmlSha256 !== sha || (await sha256Hex(doc.html)) !== sha || (typeof bytes === 'number' && doc.bytes !== bytes)) return { ok: false, reason: 'hash-mismatch' };
  // aiHtml の文書は variant・slot を持たない（どの案かは目録が決める）。保存形の検査に通すため、ここで補う
  const r = await validateStudioSavedVariant({ variant, slot: 'a', html: doc.html, bytes: doc.bytes, htmlSha256: doc.htmlSha256 });
  if (!r.ok) return { ok: false, reason: 'invalid' };
  if (!studioAiHtmlRenderable(doc.html)) return { ok: false, reason: 'unrenderable' };
  return { ok: true, html: doc.html, sha };
}

/**
 * 目録の 1 ページ分（offered の全案）を読む。目録が AI 版でない（source が studio-ai でない）・ページが無いときは全案 not-ai-version / no-page
 * （旧版・未知の版の HTML をここで描かない＝INV の戻しの互換）
 */
export async function loadAiVersionPage(manifest: unknown, pageKey: string, fetchHtml: FetchAiHtml, cache: AiVersionCache = new Map(), only?: readonly string[]): Promise<AiVersionPageRead> {
  const fail = (reason: AiVersionReason): AiVersionPageRead => ({ pageKey, variants: {}, allOk: false, reason });
  if (!isObj(manifest) || designVersionSource(manifest) !== 'studio-ai') return fail('not-ai-version');
  // only: 読む案を絞る（承認前の「選んだ案の全ページ」の確認で、他の案を読まない）
  const offered = (Array.isArray(manifest.offered) ? manifest.offered.filter((x): x is string => typeof x === 'string') : []).filter((v) => !only || only.includes(v));
  const page = Array.isArray(manifest.pages) ? manifest.pages.find((p) => isObj(p) && p.pageKey === pageKey) : undefined;
  if (!isObj(page) || !isObj(page.html) || offered.length === 0) return fail('no-page');
  const ch = typeof manifest.contentHash === 'string' ? manifest.contentHash : '';
  const variants: Record<string, AiVersionVariantRead> = {};
  await Promise.all(offered.map(async (v) => {
    const ref = (page.html as Record<string, unknown>)[v];
    const sha = isObj(ref) ? ref.sha : undefined;
    if (typeof sha !== 'string' || !HEX64.test(sha)) { variants[v] = { ok: false, reason: 'missing' }; return; }
    const key = `${ch}:${sha}`;
    let p = cache.get(key);
    if (!p) { p = readOne(v, sha, isObj(ref) ? ref.bytes : undefined, fetchHtml); cache.set(key, p); }
    const got = await p;
    if (!got.ok && got.reason === 'fetch-failed' && cache.get(key) === p) cache.delete(key); // 一時的な失敗は覚えない（次の読み込みで取り直す）
    variants[v] = got;
  }));
  return { pageKey, variants, allOk: offered.every((v) => variants[v]?.ok === true) };
}

/** 画面が使う目録の見え方（表示用の最小の項目。本文・費用・uid は持たない。文字列は React のテキストとして描く） */
export interface AiManifestView {
  revision: number;
  contentHash: string;
  offered: ('minimal' | 'creative' | 'premium')[];
  variants: Record<string, { label: string; name: string; tagline: string }>;
  pages: { pageKey: string; label: string; path: string }[];
  workHash: string | null;
  /** お客様に見せてよい版か（SO-INT。true だけ。キー無し・false は社内確認用） */
  customerVisible: boolean;
}
const OFFERED_IDS = ['minimal', 'creative', 'premium'] as const;
const txt = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * 目録（生の data）→ 画面が使う形。AI 版でない（旧版・未知の source・形が違う）なら null＝描かない・承認させない（戻しの互換）。
 * 旧版の目録（designVersionDoc の形）をここへ渡しても throw しない
 */
export function aiManifestView(manifest: unknown): AiManifestView | null {
  if (!isObj(manifest) || designVersionSource(manifest) !== 'studio-ai') return null;
  const revision = manifest.revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) return null;
  if (typeof manifest.contentHash !== 'string' || !HEX64.test(manifest.contentHash)) return null;
  const offered = (Array.isArray(manifest.offered) ? manifest.offered : []).filter((x): x is (typeof OFFERED_IDS)[number] => (OFFERED_IDS as readonly unknown[]).includes(x));
  if (offered.length === 0 || !Array.isArray(manifest.pages) || manifest.pages.length === 0) return null;
  const vs = isObj(manifest.variants) ? manifest.variants : {};
  const variants: AiManifestView['variants'] = {};
  for (const id of offered) {
    const m = isObj(vs[id]) ? vs[id] as Record<string, unknown> : {};
    variants[id] = { label: txt(m.label, 40), name: txt(m.name, 60), tagline: txt(m.tagline, 120) };
  }
  const pages: AiManifestView['pages'] = [];
  for (const p of manifest.pages) {
    if (!isObj(p) || typeof p.pageKey !== 'string' || !p.pageKey) return null;
    pages.push({ pageKey: p.pageKey, label: txt(p.label, 100) || p.pageKey, path: txt(p.path, 200) });
  }
  // 再承認の版（kind 'refine'）の workHash は手直しの系列の組の hash で、3 案の作業状態の hash とは別物（比べると「依頼後に作り直したページがあります」が常に出る）。比べる相手が無いので null
  const workHash = manifest.kind !== 'refine' && typeof manifest.workHash === 'string' && HEX64.test(manifest.workHash) ? manifest.workHash : null;
  return { revision, contentHash: manifest.contentHash, offered, variants, pages, workHash, customerVisible: manifest.customerVisible === true };
}

/** 版ごとに 1 つ作る読み口（キャッシュを閉じ込める） */
export function createAiVersionReader(fetchHtml: FetchAiHtml) {
  const cache: AiVersionCache = new Map();
  return { loadPage: (manifest: unknown, pageKey: string, only?: readonly string[]) => loadAiVersionPage(manifest, pageKey, fetchHtml, cache, only), cache };
}
