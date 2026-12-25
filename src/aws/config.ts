// AWS backend switch (build time). Default (unset / anything but 'aws') = Firebase: the AWS code is never reached.
// Build with `VITE_BACKEND=aws vite build --mode live` to use the AWS path. Runtime values come from VITE_AWS_* (see vite-env.d.ts).
// Written as a direct `import.meta.env.VITE_BACKEND` so vite replaces it at build time and the default build drops the AWS code. (Not imported by unit tests: node has no import.meta.env.)
export const BACKEND_AWS: boolean = import.meta.env.VITE_BACKEND === 'aws';

export interface AwsConfig {
  /** REST API base URL, no trailing slash. */
  apiBase: string;
  /** Cognito region and the screen's app client id (CUSTOM_AUTH + refresh only). */
  region: string;
  clientId: string;
  /** Signup-only app client (invited self sign-up). Empty = the sign-up link is hidden. */
  signupClientId: string;
  /** Shown in the authenticator app (otpauth issuer). */
  issuer: string;
  /** AppSync Events (realtime signals). Empty = no realtime (the screens still read through the API; the band shows 'signal lost'). */
  eventsHttpHost: string;
  eventsRealtimeHost: string;
  /** Company in which staff create projects (open decision G-12). Empty = the caller's active company. */
  projectOrgId: string;
}

type Env = Record<string, string | undefined>;
export function readAwsConfig(e: Env = import.meta.env as unknown as Env): AwsConfig {
  return {
    apiBase: (e.VITE_AWS_API_BASE ?? '').replace(/\/+$/, ''),
    region: e.VITE_AWS_REGION ?? 'ap-northeast-1',
    clientId: e.VITE_AWS_COGNITO_CLIENT_ID ?? '',
    signupClientId: e.VITE_AWS_COGNITO_SIGNUP_CLIENT_ID ?? '',
    issuer: e.VITE_AWS_TOTP_ISSUER ?? 'AFRO CMS',
    eventsHttpHost: e.VITE_AWS_EVENTS_HTTP_HOST ?? '',
    eventsRealtimeHost: e.VITE_AWS_EVENTS_REALTIME_HOST ?? '',
    projectOrgId: e.VITE_AWS_PROJECT_ORG_ID ?? '',
  };
}
