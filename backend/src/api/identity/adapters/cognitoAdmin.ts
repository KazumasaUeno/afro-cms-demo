// Cognito admin calls for the invite lifecycle (inviteRevoked stream handler). Client injected. Never logs e-mail.
// The pool is username-only (no e-mail alias): users are looked up by USERNAME (= lowercase invite e-mail), never by an e-mail attribute filter.
import { AdminDeleteUserCommand, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';

export interface CognitoAdminPort {
  /** AdminGetUser. UserStatus is e.g. UNCONFIRMED | CONFIRMED. null = no such user. */
  findByUsername(username: string): Promise<{ username: string; status: string } | null>;
  /** Already-gone is success (idempotent). Anything else throws (the stream retries). */
  deleteUser(username: string): Promise<void>;
}
export interface IdpAdminClient { send(cmd: unknown): Promise<unknown> }

export function cognitoAdminPort(client: IdpAdminClient, cfg: { userPoolId: string }): CognitoAdminPort {
  return {
    async findByUsername(username) {
      try {
        const r = (await client.send(new AdminGetUserCommand({ UserPoolId: cfg.userPoolId, Username: username }))) as { Username?: string; UserStatus?: string };
        return r.Username ? { username: r.Username, status: r.UserStatus ?? 'UNKNOWN' } : null;
      } catch (e) { if (e instanceof Error && e.name === 'UserNotFoundException') return null; throw e; }
    },
    async deleteUser(username) {
      try { await client.send(new AdminDeleteUserCommand({ UserPoolId: cfg.userPoolId, Username: username })); } catch (e) { if (e instanceof Error && e.name === 'UserNotFoundException') return; throw e; }
    },
  };
}
