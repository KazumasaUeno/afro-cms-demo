// 品質チェックリストの登録簿（NC-3）。版は空で始める＝どの版も checklist-missing（項目の中身はユーザー確認後に登録する）
// 注: Node の型・node:crypto は使わない（web の tsc に Node の型を持ち込まない）。sha256 は下の純 JS 実装（テストで node:crypto と一致を固定）

export interface Checklist { version: number; hash: string; itemIds: readonly string[] }

/** 登録簿。空（NC-3）。項目の確定後に版ごとに足す */
export const CHECKLISTS: Record<number, Checklist> = {};

export type ResolveChecklist = { ok: true; checklist: Checklist } | { ok: false; code: 'checklist-missing' };
export function resolveChecklist(version: number): ResolveChecklist {
  const c = Object.prototype.hasOwnProperty.call(CHECKLISTS, version) ? CHECKLISTS[version] : undefined;
  return c ? { ok: true, checklist: c } : { ok: false, code: 'checklist-missing' };
}

/** AC-Q14: 版に無い項目 ID は拒否（空も拒否） */
export function validateItemIds(cl: Pick<Checklist, 'itemIds'>, ids: readonly string[]): { ok: true } | { ok: false; unknown: string[] } {
  const known = new Set(cl.itemIds);
  const unknown = ids.filter((i) => !known.has(i));
  return unknown.length === 0 && ids.length > 0 ? { ok: true } : { ok: false, unknown };
}

export interface ChecksHashInput { projectId: string; revision: number; checklistVersion: number; checklistHash: string; items: Record<string, unknown> }

const ISO_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** 正規化 JSON。素のオブジェクト・配列・文字列・有限数・boolean・null だけ（undefined・Date・クラスのインスタンス等は throw。`at` は ISO 文字列だけ） */
const canon = (v: unknown, key?: string): string => {
  if (key === 'at' && !(typeof v === 'string' && ISO_AT.test(v))) throw new Error('checksHash: at must be an ISO string');
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('checksHash: non-finite number'); return JSON.stringify(v); }
  if (Array.isArray(v)) return `[${v.map((x) => canon(x)).join(',')}]`;
  if (typeof v === 'object') {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) throw new Error('checksHash: non-plain object');
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k], k)}`).join(',')}}`;
  }
  throw new Error(`checksHash: unsupported value (${typeof v})`);
};

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** sha256（hex）。UTF-8 → 64 バイトブロック */
export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const total = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor((msg.length * 8) / 0x100000000));
  dv.setUint32(total - 4, (msg.length * 8) >>> 0);
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(o + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + w[t]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
}

/** ST-14: sha256(canonicalJSON({projectId, revision, checklistVersion, checklistHash, items}))。キー順に依存しない */
export function checksHash(i: ChecksHashInput): string {
  const { projectId, revision, checklistVersion, checklistHash, items } = i;
  return sha256Hex(canon({ projectId, revision, checklistVersion, checklistHash, items }));
}
