// Lock notice mail: the destination is read from the Cognito user (AdminGetUser by username), never assumed to be the username.
import type { Mailer } from '../../common/ses.ts';
import type { Logger } from '../../../platform/redact.ts';
import type { CognitoAuthPort, LockMailer } from './triggers.ts';

export function lockMailer(cognito: Pick<CognitoAuthPort, 'userEmail'>, mail: Pick<Mailer, 'sendLockNotice'>, log: Logger): LockMailer {
  return {
    async lockNotice(username, level) {
      const to = await cognito.userEmail(username);
      if (!to) { log.warn('lock notice skipped: no e-mail on the user'); return; }
      await mail.sendLockNotice?.(to, level);
    },
  };
}
