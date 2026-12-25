// Cognito admin calls for the invite lifecycle (inviteRevoked stream handler). Client injected. Never logs e-mail.
// The pool is username-only (no e-mail alias): users are looked up by USERNAME (= lowercase invite e-mail), never by an e-mail attribute filter.
import { AdminDeleteUserCommand, AdminGetUserCommand, AdminSetUserPasswordCommand, AdminUserGlobalSignOutCommand } from '@aws-sdk/client-cognito-identity-provider';

export interface CognitoAdminPort {
  /** AdminGetUser. UserStatus is e.g. UNCONFIRMED | CONFIRMED. null = no such user. */
  findByUsername(username: string): Promise<{ username: string; status: string } | null>;
  /** Already-gone is success (idempotent). Anything else throws (the stream retries). */
  deleteUser(username: string): Promise<void>;
}
export type SetPasswordResult = 'ok' | 'invalidPassword' | 'noUser';
export interface PasswordPort {
  /** AdminSetUserPassword(Permanent): the pool password policy decides. InvalidPasswordException => 'invalidPassword'. Other errors throw. */
  setPassword(username: string, password: string): Promise<SetPasswordResult>;
  /** Sign the user out of every device (after a reset). A missing user is not an error. */
  signOutAll(username: string): Promise<void>;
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

export function cognitoPasswordPort(client: IdpAdminClient, cfg: { userPoolId: string }): PasswordPort {
  return {
    async setPassword(username, password) {
      try { await client.send(new AdminSetUserPasswordCommand({ UserPoolId: cfg.userPoolId, Username: username, Password: password, Permanent: true })); return 'ok'; } catch (e) {
        const n = e instanceof Error ? e.name : '';
        if (n === 'InvalidPasswordException') return 'invalidPassword';
        if (n === 'UserNotFoundException') return 'noUser';
        throw e; // the message may echo policy text only; never logged by callers
      }
    },
    async signOutAll(username) {
      try { await client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: cfg.userPoolId, Username: username })); } catch (e) { if (!(e instanceof Error && e.name === 'UserNotFoundException')) throw e; }
    },
  };
}
