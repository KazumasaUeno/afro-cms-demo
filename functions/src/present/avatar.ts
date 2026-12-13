/**
 * setPresentAvatar（REQ_SITE_AVATAR §4.1・AC-AV-02/05/20。owner の管理者だけ）。
 * run.avatar = { publicId, by, at }（null・空白だけなら FieldValue.delete()）。run が無い・他人 → not-found、削除中 → deleting。
 * 形式検査は画面と同じ checkAvatarInput（サーバー側で必ずやり直す）。ログに publicId は出さない（有無だけ）
 */
import { FieldValue } from 'firebase-admin/firestore';
import type { SetPresentAvatarOutput } from '../ai/shared/presentContract';
import { isSetPresentAvatarInput } from '../ai/shared/presentContract';
import { checkAvatarInput } from '../ai/shared/siteAvatar';
import type { AuthLike } from '../ai/authz';
import { guarded, presentError, presentGate, type PresentCallableDeps } from './request';
import { runRef, runAlive, type RunData } from './task';

export function handleSetPresentAvatar(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<SetPresentAvatarOutput> {
  return guarded(deps, 'avatar', async () => {
    const { uid, input } = await presentGate(req, deps, 'avatar', isSetPresentAvatarInput);
    const checked = checkAvatarInput(input.publicId);
    if (!checked.ok) throw presentError('bad-request');
    const { db, log } = deps;
    const ref = runRef(db, input.runId);
    const avatar = checked.publicId === null ? null : { publicId: checked.publicId, by: uid, at: deps.now() };
    await db.runTransaction(async (tx) => {
      const run = (await tx.get(ref)).data() as RunData | undefined;
      if (!run || run.by !== uid) throw presentError('not-found');
      if (!runAlive(run)) throw presentError('deleting');
      tx.update(ref, { avatar: avatar ?? FieldValue.delete() });
    });
    log.info('present.avatar', { event: 'present.avatar', runId: input.runId, uid, linked: avatar !== null });
    return { avatar };
  });
}
