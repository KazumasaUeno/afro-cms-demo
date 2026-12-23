// 全社共通の一時権限の仲介（U3a）。引き受けられるのは全社共通ロール 1 つだけ（そのロールの信頼もこの関数のロールだけ）。
// 呼べる関数（api-identity / api-admin）は Lambda の資源ポリシーで固定。呼び出し元の素性・会社は入力から受け取らない。値はログに出さない。
import { STSClient, AssumeRoleCommand } from '@aws-sdk/client-sts';

const sts = new STSClient({});
const SESSION_RE = /^[\w+=,.@-]{2,64}$/;

export const handler = async (event) => {
  const sessionName = event?.sessionName;
  if (typeof sessionName !== 'string' || !SESSION_RE.test(sessionName)) throw new Error('INVALID_REQUEST');
  const r = await sts.send(new AssumeRoleCommand({
    RoleArn: process.env.GLOBAL_ROLE_ARN,
    RoleSessionName: sessionName,
    DurationSeconds: 900,
  }));
  const c = r.Credentials;
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration.getTime() };
};
