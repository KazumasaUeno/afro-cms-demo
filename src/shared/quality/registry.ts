// 品質チェックリストの登録簿（NC-3）。登録が無い版は checklist-missing。v1（161 項目）は scripts/gen-quality-checklist.mjs が下の生成ブロックを書く
// 文言（checklistV1.ts）はここから import しない（案件詳細などの chunk に 70KB の文言が載らないように。C3）。ここが持つのは ID と hash だけ
// 注: Node の型・node:crypto は使わない（web の tsc に Node の型を持ち込まない）。sha256 は下の純 JS 実装（テストで node:crypto と一致を固定）

export interface Checklist { version: number; hash: string; itemIds: readonly string[] }

/** 1 回の付け外し・対象外の操作で送れる項目数の上限（サーバーと画面で同じ値を使う。v1 は 161 件） */
export const QUALITY_OPS_MAX = 200;

// <generated:checklist-v1> scripts/gen-quality-checklist.mjs が書く。手で直さない
export const CHECKLIST_V1_HASH = '5dca6d11e2010d1ba4b320e93893c373d3395047ea9e4b2af04c6f66238545ec';
export const CHECKLIST_V1_IDS: readonly string[] = [
  'QA-01-01', 'QA-01-02', 'QA-01-03', 'QA-01-04', 'QA-01-05', 'QA-01-06',
  'QA-01-07', 'QA-02-01', 'QA-02-02', 'QA-02-03', 'QA-02-04', 'QA-02-05',
  'QA-03-01', 'QA-03-02', 'QA-03-03', 'QA-03-04', 'QA-03-05', 'QA-04-01',
  'QA-04-02', 'QA-04-03', 'QA-04-04', 'QA-04-05', 'QA-04-X1', 'QA-05-01',
  'QA-05-02', 'QA-05-03', 'QA-05-04', 'QA-05-05', 'QA-05-06', 'QA-05-07',
  'QA-05-X1', 'QA-06-01', 'QA-06-02', 'QA-06-03', 'QA-06-04', 'QA-06-05',
  'QA-06-06', 'QA-06-X1', 'QA-07-01', 'QA-07-02', 'QA-07-03', 'QA-07-04',
  'QA-07-05', 'QA-07-06', 'QA-07-07', 'QA-07-08', 'QA-07-09', 'QA-07-X1',
  'QA-08-01', 'QA-08-02', 'QA-08-03', 'QA-08-04', 'QA-08-05', 'QA-08-06',
  'QA-08-07', 'QA-08-X1', 'QA-09-01', 'QA-09-02', 'QA-09-03', 'QA-09-04',
  'QA-09-05', 'QA-09-06', 'QA-10-01', 'QA-10-02', 'QA-10-03', 'QA-10-04',
  'QA-10-05', 'QA-10-06', 'QA-10-07', 'QA-10-X1', 'QA-11-01', 'QA-11-02',
  'QA-11-03', 'QA-11-04', 'QA-11-05', 'QA-11-06', 'QA-11-07', 'QA-11-08',
  'QA-12-01', 'QA-12-02', 'QA-12-03', 'QA-12-04', 'QA-12-05', 'QA-12-06',
  'QA-13-01', 'QA-13-02', 'QA-13-03', 'QA-13-04', 'QA-13-05', 'QA-13-06',
  'QA-14-01', 'QA-14-02', 'QA-14-03', 'QA-14-04', 'QA-14-05', 'QA-14-06',
  'QA-14-07', 'QA-14-08', 'QA-14-X1', 'QA-15-01', 'QA-15-02', 'QA-15-03',
  'QA-15-04', 'QA-15-05', 'QA-15-06', 'QA-15-07', 'QA-16-01', 'QA-16-02',
  'QA-16-03', 'QA-16-04', 'QA-16-05', 'QA-16-06', 'QA-16-07', 'QA-16-08',
  'QA-17-01', 'QA-17-02', 'QA-17-03', 'QA-17-04', 'QA-17-05', 'QA-17-06',
  'QA-17-07', 'QA-18-01', 'QA-18-02', 'QA-18-03', 'QA-18-04', 'QA-18-05',
  'QA-18-06', 'QA-18-X1', 'QA-19-01', 'QA-19-02', 'QA-19-03', 'QA-19-04',
  'QA-19-05', 'QA-19-06', 'QA-19-07', 'QA-19-08', 'QA-20-01', 'QA-20-02',
  'QA-20-03', 'QA-20-04', 'QA-20-05', 'QA-20-06', 'QA-20-07', 'QA-20-08',
  'QA-20-09', 'QA-21-01', 'QA-21-02', 'QA-21-03', 'QA-21-04', 'QA-21-05',
  'QA-21-06', 'QA-21-07', 'QA-21-08', 'QA-21-09', 'QA-21-10', 'QA-21-11',
  'QA-22-01', 'QA-22-02', 'QA-22-03', 'QA-22-04', 'QA-23-X1',
];
// </generated:checklist-v1>

/** 登録簿。版は不変（文言を直すときは版を足す。v1 は消さない。F-2） */
export const CHECKLISTS: Record<number, Checklist> = {
  1: { version: 1, hash: CHECKLIST_V1_HASH, itemIds: CHECKLIST_V1_IDS },
};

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

/** 項目の文言から版の hash を作る（生成器と単体テストが使う。起動時には計算しない）。version と全欄を入れる＝1 字変われば別の版 */
export function checklistHashOf(version: number, items: readonly Record<string, unknown>[]): string {
  return sha256Hex(canon({ version, items }));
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

export interface DigestMarks { afro?: { uid: string; at: string }; client?: { uid: string; at: string }; na?: { uid: string; at: string; reason: string } }

/**
 * 完了用の digest（ST-14）。サーバー（transition.ts）と画面（LiveQualityData）が同じ入力から同じ hash を作るための 1 か所。
 * 対象外の項目は {na:{uid, at, reason}}、それ以外は {afro:{uid,at}, client:{uid,at}}（対象外 0 件なら従来と同じ形）。
 * itemIds の重複は除く（先に出た順）
 */
export function checksDigest(items: Record<string, DigestMarks | undefined>, itemIds: readonly string[]): Record<string, unknown> {
  const digest: Record<string, unknown> = {};
  for (const k of new Set(itemIds)) {
    const m = items[k];
    if (m?.na) digest[k] = { na: { uid: m.na.uid, at: m.na.at, reason: m.na.reason } };
    else digest[k] = { afro: { uid: m?.afro?.uid, at: m?.afro?.at }, client: { uid: m?.client?.uid, at: m?.client?.at } };
  }
  return digest;
}
