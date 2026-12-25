// The browser's hub (lazy singleton). No Events host configured = a hub that does nothing (screens still read through the API on mount and after their own writes).
import { createRealtimeClient, type RealtimeConfig } from '../realtime/client';
import { setBackendNotice } from '../notice';
import { readAwsConfig } from '../config';
import { getApiClient, getIdToken } from '../auth/apiHolder';
import { dataBus } from './bus';
import { createHub, type Hub } from './hub';
import { setHub } from './hubHolder';

const NOOP_HUB: Hub = { acquireProject: () => () => undefined, acquireUser: () => () => undefined };
let singleton: Hub | null = null;
export function getHub(): Hub {
  if (singleton) return singleton;
  const cfg = readAwsConfig();
  if (!cfg.eventsHttpHost || !cfg.eventsRealtimeHost) { singleton = NOOP_HUB; return singleton; }
  const rc: RealtimeConfig = { httpHost: cfg.eventsHttpHost, realtimeHost: cfg.eventsRealtimeHost, getToken: getIdToken };
  singleton = createHub({
    rt: createRealtimeClient(rc),
    getGeneration: async (p) => (await getApiClient().get<{ gen?: number }>(`/projects/${encodeURIComponent(p)}/realtime`)).body.gen ?? 0,
    bus: dataBus,
    notice: (n) => setBackendNotice(n, 'realtime'),
  });
  return singleton;
}

/** Called once by the AWS entry (src/live/main.tsx). */
export function installBrowserHub(): void { setHub(getHub()); }
