/**
 * デザインスタジオのページごと AI 3 案（段階 1）: ページの鍵・前提のハッシュ（nodeHash）・印（デザインを作る）の既定。
 * 正は docs/design/DATA_STUDIO_AI_DESIGN.md §2.1・§3・§4。純関数だけ（Firestore・React に触れない）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す（functions/src/ai/shared/。手で直さない）
 */
import type { SitemapNodeData } from '../../types/index';
import { canonicalJson, sha256Hex } from './answersHash';

/** pageKey = 改善後ノードの id（`a-` 側。トップは固定の `a-home`）。サイトマップの SITEMAP_NODE_ID_RE の `a-` 側と同じ */
export const STUDIO_AI_PAGE_KEY_RE = /^a-[a-z0-9-]{1,40}$/;

export function isStudioAiPageKey(v: unknown): v is string {
  return typeof v === 'string' && STUDIO_AI_PAGE_KEY_RE.test(v);
}

/** 印の変更の 1 回の最大件数の根拠（SITEMAP_LIMITS.pages と同じ値を持たない: ここでは overrides の形だけを見る） */
export type StudioPageKind = SitemapNodeData['kind'];

/** 印の既定（NC-2 のユーザー決定）: home・section・new・cta は on、page は off。知らない kind は off（安全側） */
export const STUDIO_AI_DEFAULT_ON: Readonly<Record<StudioPageKind, boolean>> = Object.freeze({
  home: true, section: true, new: true, cta: true, page: false,
});

export function studioDefaultOn(kind: unknown): boolean {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(STUDIO_AI_DEFAULT_ON, kind)
    ? STUDIO_AI_DEFAULT_ON[kind as StudioPageKind]
    : false;
}

/**
 * そのページの印。overrides は「既定と違う値だけ」を持つ（targets 文書が無い・overrides が無い旧データ＝全ページ既定）。
 * boolean でない値・壊れた overrides は無視して既定に戻す（読む側は項目が増えても旧データが読めること）
 */
export function studioTargetOn(kind: unknown, pageKey: string, overrides: unknown): boolean {
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)
    && Object.prototype.hasOwnProperty.call(overrides, pageKey)) {
    const v = (overrides as Record<string, unknown>)[pageKey];
    if (typeof v === 'boolean') return v;
  }
  return studioDefaultOn(kind);
}

// ---------- nodeHash ----------

export interface StudioCanonNode { id: string; data: { label?: unknown; path?: unknown; kind?: unknown; reason?: unknown } }
export interface StudioCanonEdge { source: string; target: string }
export interface StudioPageCanon {
  v: 1;
  id: string;
  label: string;
  path: string;
  kind: string;
  reason: string;
  children: { label: string; path: string }[];
}

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * 前提の正規形。position は入れない（配置を動かしただけで stale にしない）。children は接続（edges）の並び順で、
 * 端の無い接続（存在しないノード）は数えない。reason が無い旧データは ''（あり・なしで hash が割れない）。
 * ノードが無ければ null
 */
export function studioPageCanon(
  after: { nodes: readonly StudioCanonNode[]; edges: readonly StudioCanonEdge[] },
  pageKey: string,
): StudioPageCanon | null {
  const node = after.nodes.find((n) => n.id === pageKey);
  if (!node) return null;
  const byId = new Map(after.nodes.map((n) => [n.id, n] as const));
  const children: { label: string; path: string }[] = [];
  for (const e of after.edges) {
    if (e.source !== pageKey) continue;
    const t = byId.get(e.target);
    if (t) children.push({ label: s(t.data.label), path: s(t.data.path) });
  }
  return {
    v: 1, id: node.id, label: s(node.data.label), path: s(node.data.path), kind: s(node.data.kind), reason: s(node.data.reason), children,
  };
}

/** nodeHash（hex 64）。サーバーは node の globalThis.crypto.subtle、画面は SubtleCrypto で同じ値になる（answersHash の sha256Hex と同じ） */
export async function studioNodeHash(
  after: { nodes: readonly StudioCanonNode[]; edges: readonly StudioCanonEdge[] },
  pageKey: string,
): Promise<string | null> {
  const canon = studioPageCanon(after, pageKey);
  return canon ? sha256Hex(canonicalJson(canon)) : null;
}
