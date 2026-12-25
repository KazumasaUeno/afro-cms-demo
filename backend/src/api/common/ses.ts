// Mail port + SES v2 adapter. stg runs in the SES sandbox (Q-028): only verified recipients succeed; a rejection is REPORTED (thrown), never swallowed.
// No secret/URL-with-token is mailed: the invite mail only tells the person to sign up with this address (PreSignUp checks the invite).
import { SendEmailCommand } from '@aws-sdk/client-sesv2';

export interface InviteMail { to: string; name: string; inviterLabel: string; signupUrl: string }
export interface Mailer {
  sendInvite(m: InviteMail): Promise<void>;
  /** Lock notice to the account holder; hard lock also to admins (D-36). */
  /** Password reset code (6 digits, valid minutes). The code is the only secret in the mail; no link. */
  sendPasswordReset?(to: string, code: string, minutes: number): Promise<void>;
  sendLockNotice?(to: string, level: 'locked' | 'hardLocked'): Promise<void>;
}
export interface SesClient { send(cmd: unknown): Promise<unknown> }

const CTRL = /[\r\n\u0000-\u001f]/g; // header injection: names go into the body only, but strip anyway
export function sesMailer(client: SesClient, cfg: { from: string; configurationSet?: string }): Mailer {
  const send = async (to: string, subject: string, text: string): Promise<void> => {
    await client.send(new SendEmailCommand({
      FromEmailAddress: cfg.from, Destination: { ToAddresses: [to] },
      ...(cfg.configurationSet ? { ConfigurationSetName: cfg.configurationSet } : {}),
      Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } },
    }));
  };
  return {
    sendInvite: (m) => send(m.to, '【アフロ AI CMS】アカウント登録のご案内',
      `${m.name.replace(CTRL, ' ')} 様\n\n${m.inviterLabel.replace(CTRL, ' ')}からご招待しました。\n下のページで、このメールアドレスのまま新規登録してください。\n${m.signupUrl}\n\n心当たりがない場合は、このメールを破棄してください。`),
    sendPasswordReset: (to, code, minutes) => send(to, '【アフロ AI CMS】パスワード再設定の確認コード',
      `パスワードの再設定を受け付けました。\n下の確認コード（6桁）を、再設定の画面に入力してください。コードの有効期限は${minutes}分です。\n\n${code}\n\n心当たりがない場合は、このメールを破棄してください（パスワードは変わりません）。`),
    sendLockNotice: (to, level) => send(to, '【アフロ AI CMS】ログインを制限しました',
      level === 'hardLocked' ? 'ログインの失敗が続いたため、アカウントを停止しました。管理者に解除を依頼してください。' : 'ログインの失敗が続いたため、15分間ログインを制限しました。'),
  };
}
