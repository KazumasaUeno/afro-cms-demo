// Cognito adapter for the Verify trigger (internal app client with ALLOW_ADMIN_USER_PASSWORD_AUTH; IAM-signed, not reachable from the browser).
import { AdminGetUserCommand, AdminInitiateAuthCommand, AdminRespondToAuthChallengeCommand, AdminUserGlobalSignOutCommand } from '@aws-sdk/client-cognito-identity-provider';
import type { AdminAuthResult, CognitoAuthPort } from '../auth/triggers.ts';

export interface IdpClient { send(cmd: unknown): Promise<unknown> }
const name = (e: unknown): string => (e instanceof Error ? e.name : 'unknown');
const msg = (e: unknown): string => (e instanceof Error ? e.message : '');

export function cognitoAuthPort(client: IdpClient, cfg: { userPoolId: string; internalClientId: string }): CognitoAuthPort {
  return {
    async adminInitiateAuth(username, password): Promise<AdminAuthResult> {
      try {
        const r = (await client.send(new AdminInitiateAuthCommand({ UserPoolId: cfg.userPoolId, ClientId: cfg.internalClientId, AuthFlow: 'ADMIN_USER_PASSWORD_AUTH', AuthParameters: { USERNAME: username, PASSWORD: password } }))) as { ChallengeName?: string; Session?: string; AuthenticationResult?: unknown };
        if (r.AuthenticationResult) return { kind: 'tokens' };
        if (r.ChallengeName === 'SOFTWARE_TOKEN_MFA' && r.Session) return { kind: 'mfa', session: r.Session };
        return { kind: 'badCredentials' }; // NEW_PASSWORD_REQUIRED, MFA_SETUP, ...: not a valid custom login
      } catch (e) {
        if (name(e) === 'UserNotFoundException') return { kind: 'unknownUser' };
        if (name(e) === 'NotAuthorizedException') return /attempts exceeded/i.test(msg(e)) ? { kind: 'cognitoLocked' } : { kind: 'badCredentials' };
        if (name(e) === 'PasswordResetRequiredException' || name(e) === 'UserNotConfirmedException') return { kind: 'badCredentials' };
        return { kind: 'error', name: name(e) }; // the message is never returned or logged
      }
    },
    async adminRespondTotp(username, session, code) {
      try {
        const r = (await client.send(new AdminRespondToAuthChallengeCommand({ UserPoolId: cfg.userPoolId, ClientId: cfg.internalClientId, ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: session, ChallengeResponses: { USERNAME: username, SOFTWARE_TOKEN_MFA_CODE: code } }))) as { AuthenticationResult?: unknown };
        return r.AuthenticationResult ? { kind: 'tokens' } : { kind: 'bad' };
      } catch (e) {
        if (['CodeMismatchException', 'NotAuthorizedException', 'ExpiredCodeException'].includes(name(e))) return { kind: 'bad' };
        return { kind: 'error', name: name(e) };
      }
    },
    async adminUserGlobalSignOut(username) {
      try { await client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: cfg.userPoolId, Username: username })); } catch (e) { if (name(e) !== 'UserNotFoundException') throw e; }
    },
    async userEmail(username) {
      try {
        const r = (await client.send(new AdminGetUserCommand({ UserPoolId: cfg.userPoolId, Username: username }))) as { UserAttributes?: { Name?: string; Value?: string }[] };
        const v = r.UserAttributes?.find((a) => a.Name === 'email')?.Value;
        return v && v.length > 0 ? v : null;
      } catch (e) { if (name(e) === 'UserNotFoundException') return null; throw e; }
    },
    async mfaEnrolled(username) {
      const r = (await client.send(new AdminGetUserCommand({ UserPoolId: cfg.userPoolId, Username: username }))) as { UserMFASettingList?: string[] };
      return (r.UserMFASettingList ?? []).includes('SOFTWARE_TOKEN_MFA');
    },
  };
}
