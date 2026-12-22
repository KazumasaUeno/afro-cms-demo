export function classify(record: { eventName?: string; userIdentity?: { type?: string; principalId?: string } }): { violation: boolean; reason: string };
