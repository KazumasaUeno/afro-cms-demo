// 会社用の一時権限の仲介（U3a）。引き受けられるのは会社用ロール 1 つだけ（IAM でも固定）。呼べる関数は Lambda の資源ポリシーで固定（呼び出し元の素性は入力に含めない）。
// 返すのは 15 分の資格情報のみ。値（資格情報・トークン）はログに出さない。
import { STSClient, AssumeRoleCommand } from '@aws-sdk/client-sts';

const sts = new STSClient({});
const ORG_RE = /^org-[A-Za-z0-9_-]{1,64}$/;
const SESSION_RE = /^[\w+=,.@-]{2,64}$/;

export const handler = async (event) => {
  const orgId = event?.orgId;
  const sessionName = event?.sessionName;
  if (typeof orgId !== 'string' || !ORG_RE.test(orgId) || typeof sessionName !== 'string' || !SESSION_RE.test(sessionName)) {
    throw new Error('INVALID_REQUEST');
  }
  const r = await sts.send(new AssumeRoleCommand({
    RoleArn: process.env.TENANT_ROLE_ARN,
    RoleSessionName: sessionName,
    DurationSeconds: 900,
    Tags: [{ Key: 'org', Value: orgId }],
  }));
  const c = r.Credentials;
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration.getTime() };
};
