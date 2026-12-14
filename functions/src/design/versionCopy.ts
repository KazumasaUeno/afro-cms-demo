/**
 * 版への写しの共通部品（IMPL_PLAN_STUDIO_HTML_IO P-9。submitStudio.ts の copyOne の検査部分と verifiedImage を**挙動不変で**切り出した。
 * submitStudioDesign（3 案の依頼）と submitDesignRefine（再承認の依頼）が同じ関数を呼ぶ＝写しの規則が 2 か所に分かれない。SO-SEC-HIO-13）
 * - 写す順序は固定: 保存の検査 → neutralizeLinks → replaceContactsInHtml → 再検査 → sha256。通らなければ版を作らない（呼び出し側が pages-not-ready）
 * - neutralizeLinks は '../studioAi/page' から import する（P-3。テストの差し替えが効く経路を 1 つに保つ。呼び出しのたびにモジュールの値を読む）
 * - ログに HTML・画像を出さない（この中ではログを出さない）
 */
import { createHash } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { errorCodeOf } from '../ai/log';
import { STUDIO_IMAGE_LIMITS, STUDIO_IMAGE_SCHEMA_VERSION, isStudioImageDoc, sniffStudioImageMime, studioImageRefs } from '../ai/shared/studioAiImages';
import { validateStudioSavedVariant } from '../ai/shared/studioAiSaved';
import { replaceContactsInHtml } from '../ai/shared/studioDesignVersion';
import { SHRINK_LIMIT_INPUT_PIXELS } from '../present/shrink';
import { loadSharp, serialSharp } from '../present/svg';
import { neutralizeLinks } from '../studioAi/page';

type Obj = Record<string, unknown>;

export const sha256Utf8 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
export const isAlreadyExists = (e: unknown): boolean => { const c = errorCodeOf(e); return c === '6' || c === 'already-exists'; };

export const versionHtmlRef = (db: Firestore, pid: string, rev: number, sha: string) => db.doc(`projects/${pid}/designVersions/r${rev}/aiHtml/${sha}`);
export const versionImageRef = (db: Firestore, pid: string, rev: number, sha: string) => db.doc(`projects/${pid}/designVersions/r${rev}/aiImg/${sha}`);

/* ---------- HTML ---------- */

export type PreparedHtml =
  | { ok: true; html: string; sha: string; srcSha: string; bytes: number; replaced: number; refs: string[] }
  | { ok: false; codes: string[] };

/** 版へ写すときの変換（neutralizeLinks → 連絡先の置き換え）。prepareVersionHtml と再承認の「変わったページ」の判定（designRefine status）が同じ関数を使う＝単一の正 */
export const copyHtmlForVersion = (html: string): { html: string; replaced: number } => replaceContactsInHtml(neutralizeLinks(html));

/**
 * 1 案の保存物を版へ写せる形にする（読み書きなし）。保存物を信用しない:
 * 文書（variant・slot・html・bytes・htmlSha256）を検査 → neutralizeLinks → replaceContactsInHtml → 再検査 → sha。
 * verbatim=true は「前の承認版の写しをそのまま写す」ときの形: 検査と sha の照合だけ行い、neutralize・置き換えは掛けない（もう掛かっている）
 */
export async function prepareVersionHtml(d: Obj | undefined, variant: string, slot: string, o: { verbatim?: boolean } = {}): Promise<PreparedHtml> {
  const bad = (codes: string[]): PreparedHtml => ({ ok: false, codes });
  if (!d) return bad(['missing']);
  const first = await validateStudioSavedVariant(d as never);
  if (!first.ok) return bad(first.codes);
  const srcSha = String(d.htmlSha256);
  if (o.verbatim) {
    const html = String(d.html);
    return { ok: true, html, sha: srcSha, srcSha, bytes: Buffer.byteLength(html, 'utf8'), replaced: 0, refs: studioImageRefs(html) };
  }
  const { html, replaced } = copyHtmlForVersion(String(d.html));
  const bytes = Buffer.byteLength(html, 'utf8');
  const sha = sha256Utf8(html);
  const second = await validateStudioSavedVariant({ variant, slot, html, bytes, htmlSha256: sha } as never);
  if (!second.ok) return bad(second.codes);
  return { ok: true, html, sha, srcSha, bytes, replaced, refs: studioImageRefs(html) };
}

/** 写した HTML を aiHtml/{sha} へ create。already-exists は同じ中身（内容アドレス）の再利用＝created:false */
export async function putVersionHtml(db: Firestore, pid: string, rev: number, p: { html: string; sha: string; bytes: number }): Promise<{ created: boolean }> {
  try {
    await versionHtmlRef(db, pid, rev, p.sha).create({ schemaVersion: 1, html: p.html, bytes: p.bytes, htmlSha256: p.sha, createdAt: Timestamp.now() });
    return { created: true };
  } catch (e) {
    if (!isAlreadyExists(e)) throw e;
    return { created: false };
  }
}

/* ---------- 画像 ---------- */

/** 画像の文書（作業中の studioAiImages/{sha}・版の aiImg/{sha}）を読み、sha・型・画素を再検査する（保存物を信用しない）。通れば版へ書く文書、通らなければ null */
export async function verifiedImage(d: Obj | undefined, sha: string): Promise<Obj | null> {
  if (!d || !isStudioImageDoc(d)) return null;
  const raw = (d as Obj).data;
  if (!(raw instanceof Uint8Array) || raw.length !== d.bytes || raw.length === 0 || raw.length > STUDIO_IMAGE_LIMITS.eachBytes) return null;
  if (createHash('sha256').update(raw).digest('hex') !== sha) return null;
  if (sniffStudioImageMime(raw) !== d.mime) return null;
  try {
    const meta = await serialSharp(() => (loadSharp() as unknown as (i: Uint8Array, o: object) => { metadata(): Promise<{ width?: number; height?: number }> })(raw, { limitInputPixels: SHRINK_LIMIT_INPUT_PIXELS.other, failOn: 'error' }).metadata());
    if (meta.width !== d.w || meta.height !== d.h || (meta.width ?? 0) * (meta.height ?? 0) > STUDIO_IMAGE_LIMITS.maxPixels) return null;
  } catch { return null; }
  return d;
}

/** 検査済みの画像を版の aiImg/{sha} へ create。already-exists は同じ中身の再利用 */
export async function putVersionImage(db: Firestore, pid: string, rev: number, sha: string, d: Obj, nowMs: number): Promise<'created' | 'reused'> {
  try {
    await versionImageRef(db, pid, rev, sha).create({
      schemaVersion: STUDIO_IMAGE_SCHEMA_VERSION, data: d.data, mime: d.mime, w: d.w, h: d.h, bytes: d.bytes, role: d.role, source: d.source, createdAt: nowMs,
    });
    return 'created';
  } catch (err) {
    if (!isAlreadyExists(err)) throw err;
    return 'reused';
  }
}

