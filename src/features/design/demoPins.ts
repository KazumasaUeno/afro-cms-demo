/**
 * デモ（GitHub Pages）のピン（本番の画面と同じ部品に渡す DesignPinsPort のデモ実装。通信しない。Firebase を使わない）。
 * ピンはブラウザの localStorage（案件ごとの 1 キー）に持つ。権限・状態の判定は本番と同じ pinPolicy（src/shared/ai/designPins.ts・読むだけ）を使う
 */
import { PIN_LIMITS, parsePinInput, pinPolicy, type PinCallInput, type PinRole, type PinStatus, type PinSide } from '@/shared/ai/designPins';
import { previousRevisions } from '@/features/studioAi/pins/pinDocs';
import type { DesignPinsPort } from '@/features/studioAi/pins/pinPort';
import type { PinView } from '@/features/studioAi/pins/pinGeometry';

export interface DemoPinRec extends PinView { authorKey: string }
type Storage1 = Pick<Storage, 'getItem' | 'setItem'>;

/** デモ用の sha（hex64）。本物の sha256 ではなく、同じ HTML なら同じ値になる決定的な指紋（FNV-1a を 8 回） */
export function demoHtmlSha(html: string): string {
  let out = '';
  for (let k = 0; k < 8; k++) {
    let h = (0x811c9dc5 ^ (k * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < html.length; i++) { h ^= html.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}
const idOf = (seed: string): string => demoHtmlSha(seed).slice(0, 32);

export interface DemoPinStore {
  all(): readonly DemoPinRec[];
  put(r: DemoPinRec): void;
  remove(id: string): void;
  subscribe(fn: () => void): () => void;
  /** 変わるたびに増える（useSyncExternalStore のスナップショット） */
  version(): number;
}

export function createDemoPinStore(storage: Storage1 | null, key: string): DemoPinStore {
  let list: DemoPinRec[] = [];
  try { const raw = storage?.getItem(key); const v = raw ? JSON.parse(raw) : []; if (Array.isArray(v)) list = v as DemoPinRec[]; } catch { list = []; }
  let ver = 0;
  const subs = new Set<() => void>();
  const commit = () => { ver++; try { storage?.setItem(key, JSON.stringify(list)); } catch { /* 容量などで保存できなくても画面の中では動く */ } subs.forEach((f) => f()); };
  return {
    all: () => list,
    put(r) { const i = list.findIndex((x) => x.id === r.id); list = i < 0 ? [...list, r] : list.map((x, j) => (j === i ? r : x)); commit(); },
    remove(id) { list = list.filter((x) => x.id !== id); commit(); },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    version: () => ver,
  };
}

export interface DemoVersionInfo { status: 'requested' | 'approved' | 'other'; current: boolean }
export interface DemoPortArgs {
  store: DemoPinStore;
  projectId: string;
  role: PinRole;
  /** 版（r1）の今の状態（承認の依頼・承認済みなど）。呼ぶたびに最新を返す */
  versionInfo: () => DemoVersionInfo;
  /** 版の ctx（r{N}）・ページ・案 → 画面が出している版の案の sha（デモの版の目録から）。無ければ null */
  versionSha: (ctx: string, pageKey: string, variant: string) => string | null;
  /** 「前の版のピン」を読む最新の版の番号（本番の previousUpTo と同じ。null なら無し） */
  previousUpTo: number | null;
  now?: () => number;
}
const fail = (reason: string): Error => Object.assign(new Error(reason), { reason });

export function createDemoPinsPort(a: DemoPortArgs): DesignPinsPort {
  const now = a.now ?? (() => Date.now());
  const myKey = `demo:${a.role}`;
  const view = (r: DemoPinRec): PinView => { const { authorKey, ...v } = r; return { ...v, mine: authorKey === myKey }; };
  const at = (ctx: string, pageKey: string, variant: string, device: string) => a.store.all().filter((p) => p.ctx === ctx && p.pageKey === pageKey && p.variant === variant && p.device === device);
  const byTime = (x: DemoPinRec, y: DemoPinRec) => x.createdAt - y.createdAt || x.id.localeCompare(y.id);
  return {
    async list(q) { return at(q.ctx, q.pageKey, q.variant, q.device).sort(byTime).map(view); },
    async listPrevious(q) { return a.store.all().filter((p) => p.ctx !== 'work' && p.pageKey === q.pageKey && p.variant === q.variant && p.device === q.device && previousRevisions(a.previousUpTo).some((n) => p.ctx === `r${n}`)).sort(byTime).map(view); },
    async call(raw: PinCallInput) {
      const parsed = parsePinInput(raw);
      if (!parsed.ok) throw fail('invalid');
      const i = parsed.value;
      const version = i.ctx === 'work' ? undefined : { customerVisible: true, ...a.versionInfo() };
      const rec = i.op === 'create' ? undefined : a.store.all().find((p) => p.id === i.pinId && p.ctx === i.ctx);
      if (i.op !== 'create' && !rec) throw fail('denied');
      const pol = pinPolicy({ op: i.op, role: a.role, mode: 'on', ctx: i.ctx, archived: false, version, pin: rec ? { status: rec.status, mine: rec.authorKey === myKey } : undefined });
      if (!pol.ok) throw fail(pol.reason ?? 'denied');
      const t = now();
      if (i.op === 'create') {
        const id = idOf(`${a.projectId}:${myKey}:${i.requestId}`);
        if (a.store.all().some((p) => p.id === id)) return; // 同じ requestId の再送は何もしない
        if (a.store.all().filter((p) => p.ctx === i.ctx && p.pageKey === i.pageKey && p.variant === i.variant && p.device === i.device).length >= PIN_LIMITS.readVersion) throw fail('limit');
        a.store.put({ id, pageKey: i.pageKey!, variant: i.variant!, device: i.device!, ctx: i.ctx, htmlSha: i.ctx === 'work' ? (i.expectHtmlSha ?? '0'.repeat(64)) : (a.versionSha(i.ctx, i.pageKey!, i.variant!) ?? '0'.repeat(64)), x: i.x!, y: i.y!, text: i.text!, status: 'open', authorSide: pol.side as PinSide, mine: true, seq: 1, createdAt: t, authorKey: myKey });
        return;
      }
      const r = rec as DemoPinRec;
      if (r.seq !== i.baseSeq) throw fail('conflict');
      if ((i.op === 'resolve' && r.status === 'resolved') || (i.op === 'reopen' && r.status !== 'resolved')) throw fail('state');
      if (i.op === 'delete') { a.store.remove(r.id); return; }
      const next: DemoPinRec = { ...r, seq: r.seq + 1 };
      if (i.op === 'edit') next.text = i.text!;
      else next.status = (i.op === 'resolve' ? 'resolved' : 'open') as PinStatus;
      a.store.put(next);
    },
  };
}

/** ページごとの未解決の件数（全 ctx）。本番の designPinStats の byPage と同じ形 */
export function demoOpenByPage(store: DemoPinStore): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of store.all()) if (p.status === 'open') out[p.pageKey] = (out[p.pageKey] ?? 0) + 1;
  return out;
}
