// U3e part 1c: shared "copy into a version" pieces, ported from afro-cms-demo functions/src/design/versionCopy.ts (8e94c35). Pure (no storage here: the caller reads / writes S3).
// Order is fixed: stored-doc check -> neutralizeLinks -> replaceContactsInHtml -> re-check -> sha256. Nothing in here logs (no HTML in logs).
// Gap vs Firebase verifiedImage: the pixel check by sharp (width/height vs doc) is NOT repeated here (sharp lives in the render/image function); sha + sniffed mime + size are.
import { createHash } from 'node:crypto';
import { replaceContactsInHtml } from '../../shared/vendor/studioDesignVersion.ts';
import { neutralizeLinks } from '../../shared/vendor/studioNeutralize.ts';
import { STUDIO_IMAGE_LIMITS, sniffStudioImageMime, studioImageRefs } from '../../shared/vendor/studioAiImages.ts';
import type { StudioImageMime } from '../../shared/vendor/studioAiImages.ts';
import { validateStudioSavedVariant } from '../../shared/vendor/studioAiSaved.ts';

export const sha256Utf8 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export type PreparedHtml =
  | { ok: true; html: string; sha: string; srcSha: string; bytes: number; replaced: number; refs: string[] }
  | { ok: false; codes: string[] };

/** The single transform applied when a page is copied into a version (also used to decide "changed pages"). */
export const copyHtmlForVersion = (html: string): { html: string; replaced: number } => replaceContactsInHtml(neutralizeLinks(html));

/** verbatim=true: the previous approved version's copy as it is (checks + sha only; neutralize / replacement were already applied). */
export async function prepareVersionHtml(html: string, variant: string, slot: string, o: { verbatim?: boolean } = {}): Promise<PreparedHtml> {
  const srcSha = sha256Utf8(html);
  const first = await validateStudioSavedVariant({ variant, slot, html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: srcSha });
  if (!first.ok) return { ok: false, codes: first.codes };
  if (o.verbatim) return { ok: true, html, sha: srcSha, srcSha, bytes: Buffer.byteLength(html, 'utf8'), replaced: 0, refs: studioImageRefs(html) };
  const copied = copyHtmlForVersion(html);
  const bytes = Buffer.byteLength(copied.html, 'utf8');
  const sha = sha256Utf8(copied.html);
  const second = await validateStudioSavedVariant({ variant, slot, html: copied.html, bytes, htmlSha256: sha });
  if (!second.ok) return { ok: false, codes: second.codes };
  return { ok: true, html: copied.html, sha, srcSha, bytes, replaced: copied.replaced, refs: studioImageRefs(copied.html) };
}

const EXT: Record<StudioImageMime, 'webp' | 'png' | 'jpg'> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
/** Re-checks a stored image (sha, size, sniffed mime). Returns the extension to store it under, or null. */
export function verifiedImage(body: Uint8Array, sha: string): 'webp' | 'png' | 'jpg' | null {
  if (body.length === 0 || body.length > STUDIO_IMAGE_LIMITS.eachBytes) return null;
  if (createHash('sha256').update(body).digest('hex') !== sha) return null;
  const mime = sniffStudioImageMime(body);
  return mime ? EXT[mime] : null;
}

/** Create-only content-addressed put (shared by refine submit and studio submit): an existing object of the same key is the same content (key carries the sha) => reused. Returns true when written. */
export async function putOnce(store: { head(k: string): Promise<unknown>; put(k: string, b: Uint8Array, ct: string): Promise<void> }, key: string, body: Uint8Array, contentType: string): Promise<boolean> {
  if (await store.head(key)) return false;
  await store.put(key, body, contentType);
  return true;
}
export const imageContentType = (ext: 'webp' | 'png' | 'jpg'): string => (ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
