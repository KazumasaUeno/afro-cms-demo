// AppSync Events subscribe helper (plain TS, no dependency, does not import src/live). REQ-AWS-601/603/603-b, U4.
// A signal is content-free ({kind, projectId, ver?}): the screen re-reads through the API. This helper only
//  * subscribes per project to /{internal|customer}/{projectId}/{generation} (the generation comes from the API: getGeneration),
//  * calls onResync() after EVERY (re)subscribe - events published while disconnected are never replayed (REQ-AWS-603-b),
//  * on {kind:'perm'} (the generation moved) drops the old channel and subscribes the new one again (a denied subscribe ends quietly: no access any more),
//  * reconnects with jittered exponential backoff, closes a silent socket (no keep-alive within connectionTimeoutMs),
//  * drops a signal whose ver is not newer than the last one seen for the same kind (duplicates / out of order).

export type Audience = 'internal' | 'customer';
export interface RealtimeSignal { kind: string; projectId: string; ver?: number }
export type Unsubscribe = () => void;

export interface WsLike {
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}
export interface RealtimeConfig {
  /** HTTP domain of the Events API (no scheme): used as the `host` in the authorization header. */
  httpHost: string;
  /** Realtime domain, e.g. xxx.appsync-realtime-api.ap-northeast-1.amazonaws.com (or a custom domain). */
  realtimeHost: string;
  /** Current Cognito token (called at every connect and subscribe; never stored here). */
  getToken(): Promise<string>;
  createSocket?(url: string, protocols: string[]): WsLike;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(h: unknown): void;
  random?(): number;
  /** Backoff bounds (ms). */
  backoffMinMs?: number;
  backoffMaxMs?: number;
  /** Denied/failed subscribes in a row before giving up on a channel (REQ-AWS-603 (5): spaced and capped). */
  maxSubscribeFailures?: number;
}
export interface ProjectSubscription {
  projectId: string;
  audiences: readonly Audience[];
  /** Current permission generation of the project (an API call; the caller supplies it). */
  getGeneration(projectId: string): Promise<number>;
  onSignal(s: RealtimeSignal): void;
  /** Re-read every open screen's data now (after each successful (re)subscribe). */
  onResync(): void;
  /** 'denied' = gave up (no access any more). 'closed' = connection lost (will retry). */
  onState?(state: 'connecting' | 'live' | 'closed' | 'denied'): void;
}

/** `user` namespace (amend-3): /user/{id}, no generation. id = the caller's own Cognito sub, or the reserved `admins` (active admin only; the server decides). Signals are {kind, ver?} (no projectId). */
export interface UserSignalMsg { kind: string; ver?: number }
export interface UserSubscription {
  userId: string;
  onSignal(s: UserSignalMsg): void;
  /** Re-read the data now (after each successful (re)subscribe). */
  onResync(): void;
  onState?(state: 'connecting' | 'live' | 'closed' | 'denied'): void;
}

const b64url = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const channelFor = (a: Audience, projectId: string, generation: number): string => `/${a}/${projectId}/${generation}`;

interface Sub { id: string; sp: ProjectSubscription; user?: UserSubscription; audience: Audience; channel: string | null; state: 'idle' | 'sent' | 'live' | 'denied'; failures: number; last: Map<string, number>; retry: unknown }

export function createRealtimeClient(cfg: RealtimeConfig) {
  const setT = cfg.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = cfg.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const rnd = cfg.random ?? Math.random;
  const minMs = cfg.backoffMinMs ?? 1000, maxMs = cfg.backoffMaxMs ?? 60_000, maxFail = cfg.maxSubscribeFailures ?? 5;
  const mk = cfg.createSocket ?? ((url: string, protocols: string[]) => new (globalThis as unknown as { WebSocket: new (u: string, p: string[]) => WsLike }).WebSocket(url, protocols));

  const subs = new Map<string, Sub>();
  let ws: WsLike | null = null;
  let ready = false, connecting = false, attempt = 0, seq = 0;
  let kaTimer: unknown, reconnectTimer: unknown, kaMs = 300_000;

  const delay = (n: number): number => Math.round(Math.min(maxMs, minMs * 2 ** n) * (0.5 + rnd() / 2)); // jittered
  const notify = (s: Sub, st: 'connecting' | 'live' | 'closed' | 'denied'): void => { try { (s.user ?? s.sp).onState?.(st); } catch { /* a screen callback must not break the socket */ } };

  function armKa(): void {
    if (kaTimer !== undefined) clearT(kaTimer);
    kaTimer = setT(() => { try { ws?.close(); } catch { /* ignore */ } }, kaMs); // silent socket -> close -> onclose reconnects
  }
  function scheduleReconnect(): void {
    if (reconnectTimer !== undefined || subs.size === 0) return;
    reconnectTimer = setT(() => { reconnectTimer = undefined; void connect(); }, delay(attempt++));
  }
  async function connect(): Promise<void> {
    if (ws || connecting || subs.size === 0) return;
    connecting = true;
    try {
      const token = await cfg.getToken();
      const proto = `header-${b64url(JSON.stringify({ Authorization: token, host: cfg.httpHost }))}`;
      const sock = mk(`wss://${cfg.realtimeHost}/event/realtime`, [proto, 'aws-appsync-event-ws']);
      ws = sock;
      sock.onopen = () => sock.send(JSON.stringify({ type: 'connection_init' }));
      sock.onmessage = (ev) => onMessage(sock, String(ev.data));
      sock.onerror = () => { /* onclose follows */ };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null; ready = false;
        if (kaTimer !== undefined) clearT(kaTimer);
        for (const s of subs.values()) { if (s.state !== 'denied') { s.state = 'idle'; notify(s, 'closed'); } }
        scheduleReconnect();
      };
    } catch { scheduleReconnect(); } finally { connecting = false; }
  }
  function onMessage(sock: WsLike, raw: string): void {
    if (ws !== sock) return;
    let m: { type?: string; id?: string; event?: unknown[]; connectionTimeoutMs?: number };
    try { m = JSON.parse(raw) as typeof m; } catch { return; }
    if (m.type === 'connection_ack') {
      ready = true; attempt = 0;
      if (typeof m.connectionTimeoutMs === 'number' && m.connectionTimeoutMs > 0) kaMs = m.connectionTimeoutMs;
      armKa();
      for (const s of subs.values()) if (s.state === 'idle') void subscribe(s);
      return;
    }
    if (m.type === 'ka') { armKa(); return; }
    const s = m.id ? subs.get(m.id) : undefined;
    if (!s) return;
    armKa();
    if (m.type === 'subscribe_success') { s.state = 'live'; s.failures = 0; notify(s, 'live'); safe(() => (s.user ?? s.sp).onResync()); return; }
    if (m.type === 'subscribe_error') { void onSubscribeDenied(s); return; }
    if (m.type === 'data' && Array.isArray(m.event)) for (const e of m.event) handleEvent(s, e);
  }
  function handleEvent(s: Sub, e: unknown): void {
    let j: { kind?: unknown; projectId?: unknown; ver?: unknown };
    try { j = JSON.parse(String(e)) as typeof j; } catch { return; }
    const ver = typeof j.ver === 'number' ? j.ver : undefined;
    if (s.user) { // per-user feed: no projectId, no generation
      if (typeof j.kind !== 'string' || j.kind === 'perm') return;
      if (ver !== undefined) { const prev = s.last.get(j.kind); if (prev !== undefined && ver <= prev) return; s.last.set(j.kind, ver); }
      const u = s.user;
      safe(() => u.onSignal({ kind: j.kind as string, ...(ver !== undefined ? { ver } : {}) }));
      return;
    }
    if (typeof j.kind !== 'string' || j.projectId !== s.sp.projectId) return;
    if (j.kind === 'perm') { void resubscribe(s); return; } // generation moved: re-authorize on the new channel
    if (ver !== undefined) { const prev = s.last.get(j.kind); if (prev !== undefined && ver <= prev) return; s.last.set(j.kind, ver); }
    safe(() => s.sp.onSignal({ kind: j.kind as string, projectId: s.sp.projectId, ...(ver !== undefined ? { ver } : {}) }));
  }
  const safe = (f: () => void): void => { try { f(); } catch { /* screen callback errors stay in the screen */ } };

  async function subscribe(s: Sub): Promise<void> {
    if (!ws || !ready || s.state !== 'idle') return;
    s.state = 'sent'; notify(s, 'connecting');
    try {
      const gen = s.user ? 0 : await s.sp.getGeneration(s.sp.projectId);
      const token = await cfg.getToken();
      if (!subs.has(s.id) || !ws || !ready) { if (s.state === 'sent') s.state = 'idle'; return; }
      s.channel = s.user ? `/user/${s.user.userId}` : channelFor(s.audience, s.sp.projectId, gen);
      ws.send(JSON.stringify({ type: 'subscribe', id: s.id, channel: s.channel, authorization: { Authorization: token, host: cfg.httpHost } }));
    } catch { await onSubscribeDenied(s); }
  }
  async function onSubscribeDenied(s: Sub): Promise<void> {
    if (!subs.has(s.id)) return;
    s.failures++;
    if (s.failures >= maxFail) { s.state = 'denied'; notify(s, 'denied'); return; }
    s.state = 'idle';
    s.retry = setT(() => { s.retry = undefined; void subscribe(s); }, delay(s.failures)); // spaced and capped
  }
  async function resubscribe(s: Sub): Promise<void> {
    if (s.channel && ws && ready) ws.send(JSON.stringify({ type: 'unsubscribe', id: s.id }));
    s.channel = null; s.state = 'idle'; s.last.clear();
    await subscribe(s);
  }

  return {
    /** One subscription to the caller's own feed (or `admins`). Returns the unsubscribe function. */
    subscribeUser(us: UserSubscription): Unsubscribe {
      const s: Sub = { id: `s${++seq}-user`, sp: { projectId: '', audiences: [], getGeneration: async () => 0, onSignal: () => {}, onResync: () => {} }, user: us, audience: 'customer', channel: null, state: 'idle', failures: 0, last: new Map<string, number>(), retry: undefined };
      subs.set(s.id, s);
      if (ws && ready) void subscribe(s); else void connect();
      return () => {
        if (s.retry !== undefined) clearT(s.retry);
        if (ws && ready && s.channel) ws.send(JSON.stringify({ type: 'unsubscribe', id: s.id }));
        subs.delete(s.id);
        if (subs.size === 0) { if (reconnectTimer !== undefined) { clearT(reconnectTimer); reconnectTimer = undefined; } if (kaTimer !== undefined) clearT(kaTimer); const w = ws; ws = null; ready = false; try { w?.close(); } catch { /* ignore */ } }
      };
    },
    /** One subscription per (project, audience). Returns the unsubscribe function. */
    subscribeProject(sp: ProjectSubscription): Unsubscribe {
      const mine: Sub[] = sp.audiences.map((audience) => ({ id: `s${++seq}-${audience}`, sp, audience, channel: null, state: 'idle' as const, failures: 0, last: new Map<string, number>(), retry: undefined }));
      for (const s of mine) subs.set(s.id, s);
      if (ws && ready) for (const s of mine) void subscribe(s); else void connect();
      return () => {
        for (const s of mine) {
          if (s.retry !== undefined) clearT(s.retry);
          if (ws && ready && s.channel) ws.send(JSON.stringify({ type: 'unsubscribe', id: s.id }));
          subs.delete(s.id);
        }
        if (subs.size === 0) { if (reconnectTimer !== undefined) { clearT(reconnectTimer); reconnectTimer = undefined; } if (kaTimer !== undefined) clearT(kaTimer); const w = ws; ws = null; ready = false; try { w?.close(); } catch { /* ignore */ } }
      };
    },
  };
}
