// Company switcher state (X-Active-Org). Provided by AwsAuthProvider; null under Firebase (no switcher).
import { createContext, useContext } from 'react';

export interface AwsOrg { orgId: string; name: string; orgRole: 'owner' | 'member' }
export interface AwsOrgValue { orgs: AwsOrg[]; activeOrg: string | undefined; setActiveOrg: (orgId: string) => void }
export const AwsOrgContext = createContext<AwsOrgValue | null>(null);
export const useAwsOrgs = (): AwsOrgValue | null => useContext(AwsOrgContext);
/** Show the switcher only when there is a real choice (2+ orgs), also for non-admins. */
export const hasOrgChoice = (v: AwsOrgValue | null): v is AwsOrgValue => !!v && v.orgs.length > 1;
/** Which org to act in: the saved one if still a member, else the first. */
export function pickActiveOrg(orgs: AwsOrg[], saved: string | undefined): string | undefined {
  if (saved && orgs.some((o) => o.orgId === saved)) return saved;
  return orgs[0]?.orgId;
}
