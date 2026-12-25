// Holder of the realtime hub (pure, no config import: unit tests run without import.meta.env). Installed once by the AWS entry (hubBrowser.installBrowserHub).
import type { Hub } from './hub';
const NOOP_HUB: Hub = { acquireProject: () => () => undefined, acquireUser: () => () => undefined };
let hub: Hub = NOOP_HUB;
export const setHub = (h: Hub): void => { hub = h; };
export const getHub = (): Hub => hub;
