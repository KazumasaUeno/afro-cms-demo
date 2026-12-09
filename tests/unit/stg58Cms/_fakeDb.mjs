// stg58Cms の単体テスト用の最小の Firestore 代役（callables.ts の runSave / runTransition / runDeliver / runTick を動かすため）。
// 本物との差: Index・Rules・複数 TX の競合は再現しない（それはエミュレータ側 tests/functions/stg58-cms-emu.test.mjs）。
// 本物に合わせた点: TX は「読み取り → 書き込み」の順を守らないと throw／create は既存で失敗（code 6）／書き込みは TX の終わりにまとめて反映
import { createRequire } from 'node:module';
const req = createRequire(new URL('../../../functions/package.json', import.meta.url));
const { FieldValue } = req('firebase-admin/firestore');
const DEL = FieldValue.delete();
const isDel = (v) => v && typeof v === 'object' && typeof v.isEqual === 'function' && v.isEqual(DEL);

const split = (p) => p.split('/').filter(Boolean);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

export function fakeDb() {
  const store = new Map();
  const alreadyExists = (p) => Object.assign(new Error(`ALREADY_EXISTS ${p}`), { code: 6 });

  function refOf(path) {
    const parts = split(path);
    if (parts.length % 2) throw new Error(`not a doc path: ${path}`);
    const id = parts[parts.length - 1];
    const collPath = parts.slice(0, -1).join('/');
    const parent = collRef(collPath);
    return {
      path: parts.join('/'), id, parent, _isDoc: true,
      get: async () => snap(parts.join('/')),
      set: async (d) => { store.set(parts.join('/'), clone(d)); },
      create: async (d) => { if (store.has(parts.join('/'))) throw alreadyExists(path); store.set(parts.join('/'), clone(d)); },
      update: async (d) => applyUpdate(parts.join('/'), d),
      delete: async () => { store.delete(parts.join('/')); },
    };
  }
  function collRef(path) {
    const parts = split(path);
    const name = parts[parts.length - 1];
    return {
      path: parts.join('/'), id: name, _isColl: true,
      get parent() { return parts.length > 1 ? refOf(parts.slice(0, -1).join('/')) : null; },
      doc: (id) => refOf(`${parts.join('/')}/${id ?? `auto${Math.random().toString(36).slice(2, 12)}`}`),
      ...queryOf(() => [...store.keys()].filter((k) => { const kp = split(k); return kp.length === parts.length + 1 && k.startsWith(`${parts.join('/')}/`); }), []),
    };
  }
  function collGroup(name) {
    return queryOf(() => [...store.keys()].filter((k) => { const kp = split(k); return kp.length % 2 === 0 && kp[kp.length - 2] === name; }), []);
  }
  function snap(path) {
    const d = store.get(path);
    return { exists: d !== undefined, id: split(path).pop(), ref: refOf(path), data: () => clone(d) };
  }
  function applyUpdate(path, d) {
    const cur = store.get(path);
    if (cur === undefined) throw new Error(`NOT_FOUND ${path}`);
    const next = clone(cur);
    for (const [k, v] of Object.entries(d)) {
      const keys = k.split('.'); let o = next;
      for (const kk of keys.slice(0, -1)) o = (o[kk] ??= {});
      if (isDel(v)) delete o[keys[keys.length - 1]]; else o[keys[keys.length - 1]] = clone(v);
    }
    store.set(path, next);
  }
  const OPS = {
    '==': (a, b) => a === b, '<=': (a, b) => a !== undefined && a <= b, '<': (a, b) => a !== undefined && a < b,
    'array-contains': (a, b) => Array.isArray(a) && a.includes(b),
  };
  function queryOf(keysFn, filters, lim = Infinity, order = null) {
    const q = {
      _isQuery: true,
      where: (f, op, v) => queryOf(keysFn, [...filters, [f, op, v]], lim, order),
      orderBy: (f) => queryOf(keysFn, filters, lim, f),
      limit: (n) => queryOf(keysFn, filters, n, order),
      get: async () => {
        let ks = keysFn().filter((k) => filters.every(([f, op, v]) => OPS[op](store.get(k)?.[f], v)));
        if (order) ks = ks.sort((a, b) => String(store.get(a)[order]).localeCompare(String(store.get(b)[order])));
        const docs = ks.slice(0, lim).map((k) => snap(k));
        return { docs, size: docs.length, empty: docs.length === 0 };
      },
    };
    return q;
  }

  const db = {
    _store: store,
    doc: (p) => refOf(p),
    collection: (p) => collRef(p),
    collectionGroup: (n) => collGroup(n),
    /** テスト用: パス → データを入れる／読む */
    put: (p, d) => { store.set(split(p).join('/'), clone(d)); },
    read: (p) => clone(store.get(split(p).join('/'))),
    list: (prefix) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort(),
    async runTransaction(fn) {
      const writes = []; let wrote = false;
      const tx = {
        get: async (x) => { if (wrote) throw new Error('Firestore transactions require all reads to be executed before all writes'); return x._isDoc ? snap(x.path) : x.get(); },
        set: (r, d) => { wrote = true; writes.push(() => store.set(r.path, clone(d))); },
        create: (r, d) => { wrote = true; writes.push(() => { if (store.has(r.path)) throw alreadyExists(r.path); store.set(r.path, clone(d)); }); },
        update: (r, d) => { wrote = true; writes.push(() => applyUpdate(r.path, d)); },
        delete: (r) => { wrote = true; writes.push(() => store.delete(r.path)); },
      };
      const out = await fn(tx);
      // 全部成功か全部巻き戻し（途中で create が失敗したら元に戻す）
      const backup = new Map([...store].map(([k, v]) => [k, clone(v)]));
      try { for (const w of writes) w(); } catch (e) { store.clear(); for (const [k, v] of backup) store.set(k, v); throw e; }
      return out;
    },
  };
  return db;
}

export const authOf = (uid) => ({ uid, token: { email: `${uid}@example.invalid`, email_verified: true } });
export const seedProject = (db, pid = 'p1', o = {}) => {
  db.put(`projects/${pid}`, { archived: false, memberUids: ['dev1'], requirements: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'approved' }, quality: { status: 'completed', done: 3, total: 3 }, operation: { reviewCount: 0 }, ...o } /* 実データと同じ: stage フィールドは無い */);
  const acct = (uid, role, extra = {}) => db.put(`accounts/${uid}`, { status: 'active', role, email: `${uid}@example.invalid`, name: uid, ...extra });
  acct('client1', 'client', { projectId: pid }); acct('dev1', 'developer'); acct('admin1', 'admin');
};
