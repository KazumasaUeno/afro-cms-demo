/**
 * setPresentPhoto（0.66.0 自由設計の写真。docs/design/PLAN_0.66.0_PRESENT_FREE_DESIGN_PHOTOS.md D2〜D5。owner の管理者だけ）。
 * - data（base64）あり: 復号 → ≤ photoBytes → 先頭のバイトで種類（sniffImageMime。WebP だけ受け付ける＝画面は必ず WebP に作り直す。SEC LOW-2）→ 寸法（dataUrlDims）→ 画素数の上限
 *   → presentParts/photo-{slot} に { by, expireAt, mime, data: Bytes } ＋ run.photos の同じ slot を置き換える（1 transaction）
 * - data null: presentParts/photo-{slot} と run.photos の同じ slot を消す（無くても成功）
 * - 保存済みの run.photos は 1 件ずつ検査して通った件だけ残す。目録に残らない slot の presentParts/photo-{n} は同じ transaction で消す（孤児を作らない。SEC LOW-3）
 * - run が無い・他人 → not-found、削除中 → deleting、fetched / hearing 以外（送信の後）→ answers-locked（ヒアリングは変えられない）
 * - AI を呼ばない（Secret・費用台帳なし）。画像は外部 AI へ送らない。ログは slot・kind・bytes・mime だけ（usage・画像を出さない）
 * - 削除: 新しいコレクションを作らない（presentParts の下）＝ deletePresentRun の recursiveDelete と TTL（expireAt）がそのまま消す
 */
import { FieldValue } from 'firebase-admin/firestore';
import type { AuthLike } from '../ai/authz';
import {
  PRESENT_AFTER_LIMITS, PRESENT_COLLECTIONS, PRESENT_FREE_DESIGN_LIMITS, PRESENT_PHOTO_UPLOAD_MIME, isPresentPhotoMeta, isSetPresentPhotoInput, presentPhotoPartId, sniffImageMime, validatePresentPhotoUsage,
  type PresentPhotoMeta, type SetPresentPhotoOutput,
} from '../ai/shared/presentContract';
import { redactText } from '../ai/shared/redact';
import { dataUrlDims } from './imageInventory';
import { guarded, presentError, presentGate, type PresentCallableDeps } from './request';
import { runAlive, runRef, type RunData } from './task';

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** 画像の検査（形・大きさ・種類・寸法）。通らなければ null（理由はログに出さない＝bad-request） */
export function inspectPresentPhoto(b64: string): { bytes: Buffer; mime: PresentPhotoMeta['mime']; w: number; h: number } | null {
  if (b64.length % 4 !== 0 || !B64_RE.test(b64)) return null;
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length === 0 || bytes.length > PRESENT_FREE_DESIGN_LIMITS.photoBytes) return null;
  const mime = sniffImageMime(bytes);
  if (mime !== PRESENT_PHOTO_UPLOAD_MIME) return null;
  const dims = dataUrlDims(`data:${mime};base64,${b64}`);
  if (!dims || dims.w <= 0 || dims.h <= 0 || dims.w * dims.h > PRESENT_AFTER_LIMITS.maxPixels) return null;
  return { bytes, mime, w: dims.w, h: dims.h };
}

export function handleSetPresentPhoto(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<SetPresentPhotoOutput> {
  return guarded(deps, 'photo', async () => {
    const { uid, input } = await presentGate(req, deps, 'photo', isSetPresentPhotoInput);
    let meta: PresentPhotoMeta | null = null;
    let bytes: Buffer | null = null;
    if (input.data !== null) {
      const u = validatePresentPhotoUsage(input.usage);
      if (!u.ok || !input.kind) throw presentError('bad-request');
      const img = inspectPresentPhoto(input.data);
      if (!img) throw presentError('bad-request');
      bytes = img.bytes;
      meta = { slot: input.slot, kind: input.kind, usage: u.value ? redactText(u.value).trim() : '', mime: img.mime, w: img.w, h: img.h, bytes: img.bytes.length };
    }
    const { db, log } = deps;
    const ref = runRef(db, input.runId);
    const parts = ref.collection(PRESENT_COLLECTIONS.parts);
    const partRef = parts.doc(presentPhotoPartId(input.slot));
    const photos = await db.runTransaction(async (tx) => {
      const run = (await tx.get(ref)).data() as RunData | undefined;
      if (!run || run.by !== uid) throw presentError('not-found');
      if (!runAlive(run)) throw presentError('deleting');
      if (run.state !== 'fetched' && run.state !== 'hearing') throw presentError('answers-locked');
      // 保存済みの目録は 1 件ずつ検査（形の違う件・重なった slot だけ捨てる。1 件の破損で他の写真を失わない）
      const seen = new Set<number>();
      const kept: PresentPhotoMeta[] = [];
      for (const p of Array.isArray(run.photos) ? (run.photos as unknown[]) : []) {
        if (!isPresentPhotoMeta(p) || seen.has(p.slot) || p.slot === input.slot || kept.length >= PRESENT_FREE_DESIGN_LIMITS.photosMax) continue;
        seen.add(p.slot);
        kept.push(p);
      }
      const next = (meta ? [...kept, meta] : kept).sort((a, b) => a.slot - b.slot);
      if (meta && bytes) tx.set(partRef, { by: uid, ...(run.expireAt === undefined || run.expireAt === null ? {} : { expireAt: run.expireAt }), mime: meta.mime, data: bytes });
      // 目録に無い slot の画像は消す（捨てた件・今回の削除。無い文書の delete は何もしない）
      const live = new Set(next.map((p) => p.slot));
      for (let n = 0; n < PRESENT_FREE_DESIGN_LIMITS.photosMax; n++) if (!live.has(n)) tx.delete(parts.doc(presentPhotoPartId(n)));
      tx.update(ref, { photos: next.length ? next : FieldValue.delete() });
      return next;
    });
    log.info('present.photo', { event: 'present.photo', runId: input.runId, uid, slot: input.slot, ...(meta ? { kind: meta.kind, bytes: meta.bytes, mime: meta.mime } : { removed: true }) });
    return { photos };
  });
}
