// Cognito admin calls for the invite lifecycle (inviteRevoked stream handler). Client injected. Never logs e-mail.
import { AdminDeleteUserCommand, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';

export interface CognitoAdminPort {
  /** UserStatus is e.g. UNCONFIRMED | CONFIRMED. null = no such user. */
  findByEmail(email: string): Promise<{ username: string; status: string } | null>;
  /** Already-gone is success (idempotent). Anything else throws (the stream retries). */
  deleteUser(username: string): Promise<void>;
}
export interface IdpAdminClient { send(cmd: unknown): Promise<unknown> }

export function cognitoAdminPort(client: IdpAdminClient, cfg: { userPoolId: string }): CognitoAdminPort {
  return {
    async findByEmail(email) {
      const safe = email.replace(/["\\]/g, ''); // filter string: no quote can survive
      const r = (await client.send(new ListUsersCommand({ UserPoolId: cfg.userPoolId, Filter: `email = "${safe}"`, Limit: 2 }))) as { Users?: { Username?: string; UserStatus?: string }[] };
      const u = r.Users?.[0];
      return u?.Username ? { username: u.Username, status: u.UserStatus ?? 'UNKNOWN' } : null;
    },
    async deleteUser(username) {
      try { await client.send(new AdminDeleteUserCommand({ UserPoolId: cfg.userPoolId, Username: username })); } catch (e) { if (e instanceof Error && e.name === 'UserNotFoundException') return; throw e; }
    },
  };
}
