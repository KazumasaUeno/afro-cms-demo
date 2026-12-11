/**
 * designPin（onCall。デザインのピンメモ。docs/design/PLAN_DESIGN_PINS.md §4.1・§4.2、DESIGN_PINS_DATA §5、DESIGN_PINS_THREAT MUST）
 * 1 本で op（create / edit / resolve / delete）を分ける。入力は strictInput（未知キーは invalid-argument。side・by*・pinNo・editSeq の偽申告も未知キー）
 * - 認可: お客様（role client）→ assertProjectClient、それ以外 → assertDesignEditor だけ（admin か所属を問わず担当の開発者＝UD-9。所属のガードは持たない）。side は通った方で決める
 * - 順序: 入力の形（DB を読まない）→ TX で project・account → 認可 → archived → 状態（requested / approved だけ）→ 版（前の版のピンは version-changed）→ op
 * - 1 op = 1 TX。ピン・版ごとの集計・記録・回数がそろって書かれる。要約（projects/{pid}.design）・版文書・承認の文書には書かない（MUST-A6）
 * - 冪等: create の記録 designPinEvents/c-{sha256(uid:requestId) 先頭 32 hex} が冪等表を兼ねる。edit は baseEditSeq、resolve は目標の値、delete は not-found
 * - 回数: designPinRate/current に 1 人 30 回/分・案件 600 回/日（JST）。成功した書き込みだけ数える（no-op・拒否は数えない）
 * - ログ・details に本文・座標・pageKey を出さない。TX の競合で尽きたら aborted{conflict}（internal にしない）
 */
import { Timestamp, type DocumentReference, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import {
  checkPinText, DESIGN_PIN_CREATED_TOTAL_MAX, DESIGN_PIN_DEVICES, DESIGN_PIN_ID_RE, DESIGN_PIN_INPUT_KEYS, DESIGN_PIN_LIMIT_PER_KEY,
  DESIGN_PIN_LIMIT_PER_REV, DESIGN_PIN_MAX_SCREEN, DESIGN_PIN_PAGE_KEY_RE, DESIGN_PIN_RATE_PER_PROJECT_DAY, DESIGN_PIN_RATE_PER_USER_MIN,
  DESIGN_PIN_REQUEST_ID_RE, DESIGN_PIN_VARIANTS, pinDocOf, pinKeyOf, pinPositionOk,
  type DesignPinDevice, type DesignPinDoc, type DesignPinInput, type DesignPinOp, type DesignPinOutput, type DesignPinSide, type DesignPinVariant,
} from '../ai/shared/designPins';
import {
  accountRef, assertDesignEditor, assertProjectClient, conflict, failureFields, invalid, isObj, precondition, projectIdOf, projectRef,
  seqOf, strictInput, tokenEmail, versionRef, type Actor, type DesignDeps, type DesignProject,
} from './common';

/** designPinRate/current と designPinRevs に書き込みが集まる（R-5）ため、既定の 5 回より多く再試行する。尽きたら aborted{conflict} */
const TX_MAX_ATTEMPTS = 20;
const OPS: readonly DesignPinOp[] = ['create', 'edit', 'resolve', 'delete'];
type EventKind = 'created' | 'edited' | 'resolved' | 'unresolved' | 'deleted';

/* ---------- 参照（ID はサーバーが組む） ---------- */

const pinsCol = (db: DesignDeps['db'], pid: string) => db.collection(`projects/${pid}/designPins`);
const pinRef = (db: DesignDeps['db'], pid: string, pinId: string) => db.doc(`projects/${pid}/designPins/${pinId}`);
const revsRef = (db: DesignDeps['db'], pid: string, rev: number) => db.doc(`projects/${pid}/designPinRevs/r${rev}`);
const eventsCol = (db: DesignDeps['db'], pid: string) => db.collection(`projects/${pid}/designPinEvents`);
const eventRef = (db: DesignDeps['db'], pid: string, id: string) => db.doc(`projects/${pid}/designPinEvents/${id}`);
const rateRef = (db: DesignDeps['db'], pid: string) => db.doc(`projects/${pid}/designPinRate/current`);

/* ---------- 入力（DB を読まない） ---------- */

const isEnum = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

function textOf(d: Record<string, unknown>): string {
  const t = checkPinText(d.text);
  if (t.ok) return t.text;
  throw invalid({ field: 'text', code: t.code === 'bad-chars' ? 'invalid' : t.code === 'type' ? 'shape' : t.code });
}

export function parseDesignPin(data: unknown): DesignPinInput {
  if (!isObj(data) || !isEnum(OPS, data.op)) throw invalid({ field: 'op', code: 'shape' });
  const op = data.op;
  const keys = DESIGN_PIN_INPUT_KEYS[op];
  const d = strictInput(data, keys, keys);
  const projectId = projectIdOf(d);
  if (op === 'create') {
    if (typeof d.requestId !== 'string' || !DESIGN_PIN_REQUEST_ID_RE.test(d.requestId)) throw invalid({ field: 'requestId', code: 'shape' });
    if (typeof d.revision !== 'number' || !Number.isSafeInteger(d.revision) || d.revision < 1) throw invalid({ field: 'revision', code: 'shape' });
    if (!isEnum(DESIGN_PIN_VARIANTS, d.variant)) throw invalid({ field: 'variant', code: 'shape' });
    if (!isEnum(DESIGN_PIN_DEVICES, d.device)) throw invalid({ field: 'device', code: 'shape' });
    if (typeof d.pageKey !== 'string' || !DESIGN_PIN_PAGE_KEY_RE.test(d.pageKey)) throw invalid({ field: 'pageKey', code: 'shape' });
    for (const f of ['x', 'y'] as const) if (typeof d[f] !== 'number' || !Number.isInteger(d[f])) throw invalid({ field: f, code: 'shape' });
    if (!pinPositionOk(d.device, d.x, 0)) throw invalid({ field: 'x', code: 'range' });
    if (!pinPositionOk(d.device, 0, d.y)) throw invalid({ field: 'y', code: 'range' });
    return { op, projectId, requestId: d.requestId, revision: d.revision, variant: d.variant, pageKey: d.pageKey, device: d.device, x: d.x as number, y: d.y as number, text: textOf(d) };
  }
  if (typeof d.pinId !== 'string' || !DESIGN_PIN_ID_RE.test(d.pinId)) throw invalid({ field: 'pinId', code: 'shape' });
  const pinId = d.pinId;
  if (op === 'edit') return { op, projectId, pinId, baseEditSeq: seqOf(d, 'baseEditSeq'), text: textOf(d) };
  if (op === 'resolve') {
    if (typeof d.resolved !== 'boolean') throw invalid({ field: 'resolved', code: 'shape' });
    return { op, projectId, pinId, resolved: d.resolved };
  }
  return { op: 'delete', projectId, pinId };
}

/* ---------- 回数（成功した書き込みだけ。DATA §7） ---------- */

/** JST の日付 YYYYMMDD */
export const jstDayOf = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');

/** 回数の文書の次の値。超過なら resource-exhausted{rate}（何も書かない）。users は今の分の項目だけ残す（map が増え続けない） */
function nextRate(cur: Record<string, unknown> | undefined, uid: string, nowMs: number, ts: Timestamp): Record<string, unknown> {
  const day = jstDayOf(nowMs);
  const minute = Math.floor(nowMs / 60_000);
  const dayCount = cur && cur.day === day && typeof cur.dayCount === 'number' ? cur.dayCount : 0;
  const users: Record<string, { m: number; n: number }> = {};
  const prev = cur && isObj(cur.users) ? cur.users : {};
  for (const [k, v] of Object.entries(prev)) {
    if (isObj(v) && v.m === minute && typeof v.n === 'number') users[k] = { m: minute, n: v.n };
  }
  const n = (users[uid]?.n ?? 0) + 1;
  if (dayCount + 1 > DESIGN_PIN_RATE_PER_PROJECT_DAY || n > DESIGN_PIN_RATE_PER_USER_MIN) throw exhausted('rate');
  users[uid] = { m: minute, n };
  return { schemaVersion: 1, day, dayCount: dayCount + 1, users, updatedAt: ts };
}

function exhausted(reason: 'pin-limit' | 'pin-limit-key' | 'rate'): HttpsError {
  return new HttpsError('resource-exhausted', reason, { reason });
}

/* ---------- 文書の組み立て（丸ごと set。不明なキーを残さない） ---------- */

const pinBody = (p: DesignPinDoc, patch: Partial<DesignPinDoc>): Record<string, unknown> => {
  const m = { ...p, ...patch };
  const o: Record<string, unknown> = {
    schemaVersion: 1, revision: m.revision, variant: m.variant, pageKey: m.pageKey, screen: m.screen, pageLabel: m.pageLabel, device: m.device,
    x: m.x, y: m.y, pinNo: m.pinNo, text: m.text, resolved: m.resolved, side: m.side, createdAt: m.createdAt, updatedAt: m.updatedAt,
    editSeq: m.editSeq, textSide: m.textSide, textAt: m.textAt,
  };
  if (m.resolvedSide !== undefined) { o.resolvedSide = m.resolvedSide; o.resolvedAt = m.resolvedAt; }
  return o;
};

interface RevState { nextPinNo: number; activeCount: number; byKey: Record<string, number>; deletedCount: number; deletedBy: { afro: number; client: number }; createdTotal: number }
const num = (v: unknown, min = 0): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= min ? v : min);

function revStateOf(snap: DocumentSnapshot): RevState {
  const r = snap.exists ? (snap.data() ?? {}) : {};
  const byKey: Record<string, number> = {};
  if (isObj(r.byKey)) for (const [k, v] of Object.entries(r.byKey)) if (typeof v === 'number' && v > 0 && Number.isSafeInteger(v)) byKey[k] = v;
  const d = isObj(r.deletedBy) ? r.deletedBy : {};
  return { nextPinNo: num(r.nextPinNo, 1), activeCount: num(r.activeCount), byKey, deletedCount: num(r.deletedCount), deletedBy: { afro: num(d.afro), client: num(d.client) }, createdTotal: num(r.createdTotal) };
}

const revBody = (rev: number, s: RevState, ts: Timestamp): Record<string, unknown> => ({
  schemaVersion: 1, revision: rev, nextPinNo: s.nextPinNo, activeCount: s.activeCount, byKey: s.byKey, deletedCount: s.deletedCount, deletedBy: s.deletedBy,
  createdTotal: s.createdTotal, updatedAt: ts,
});

interface EventInfo { kind: EventKind; pinId: string; pinNo: number; revision: number; variant: DesignPinVariant; pageKey: string; device: DesignPinDevice; pinSide: DesignPinSide; editSeq?: number }
/** 記録（本文・座標・pageLabel を入れない。MUST-L1・L2） */
const eventBody = (e: EventInfo, actor: Actor, side: DesignPinSide, status: string, ts: Timestamp): Record<string, unknown> => ({
  schemaVersion: 1, kind: e.kind, pinId: e.pinId, pinNo: e.pinNo, revision: e.revision, variant: e.variant, pageKey: e.pageKey, device: e.device,
  side, pinSide: e.pinSide, byUid: actor.uid, byRole: actor.role, ...(actor.name ? { byName: actor.name } : {}), at: ts,
  ...(e.editSeq !== undefined ? { editSeq: e.editSeq } : {}), status,
});

const infoOf = (kind: EventKind, p: DesignPinDoc, pinId: string, editSeq?: number): EventInfo => ({
  kind, pinId, pinNo: p.pinNo, revision: p.revision, variant: p.variant, pageKey: p.pageKey, device: p.device, pinSide: p.side, ...(editSeq !== undefined ? { editSeq } : {}),
});

/** ログに出す失敗の種別（field・code・reason だけ。件数 count は出さない） */
const logFailure = (e: unknown): Record<string, unknown> => { const { count: _c, ...rest } = failureFields(e); return rest; };

/* ---------- 本体 ---------- */

interface TxResult { out: DesignPinOutput; pinId?: string; revision: number; side: DesignPinSide; noop?: boolean; replayed?: boolean }

export async function handleDesignPin(req: { auth?: AuthLike | null; data: unknown }, deps: DesignDeps): Promise<DesignPinOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.pin' };
  let input: DesignPinInput;
  try {
    input = parseDesignPin(req.data);
  } catch (e) {
    deps.log.info('design.pin', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...logFailure(e) });
    throw e;
  }
  const { op, projectId } = input;
  const pinIdIn = input.op === 'create' ? undefined : input.pinId;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  try {
    const reqKey = input.op === 'create' ? (await sha256Hex(`${caller.uid}:${input.requestId}`)).slice(0, 32) : '';
    const r = await db.runTransaction(async (tx): Promise<TxResult> => {
      const reads: Promise<DocumentSnapshot>[] = [tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid)), tx.get(rateRef(db, projectId))];
      if (pinIdIn) reads.push(tx.get(pinRef(db, projectId, pinIdIn)));
      const [pSnap, accSnap, rateSnap, pinSnap] = await Promise.all(reads);
      // 認可。side は通った方で決める（入力・トークンの主張から決めない）
      const isClient = caller.role === 'client';
      const { p, actor } = isClient ? assertProjectClient(caller, email, projectId, pSnap, accSnap) : assertDesignEditor(caller, email, pSnap, accSnap);
      const side: DesignPinSide = isClient ? 'client' : 'afro';
      const dz: DesignProject['design'] = p.design;
      const status = dz?.status;
      const revision = dz?.revision;
      if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 || (status !== 'requested' && status !== 'approved')) throw precondition('state');
      const ts = Timestamp.fromMillis(deps.now());
      const stat = status as string;
      const done = (out: DesignPinOutput, extra: Partial<TxResult> = {}): TxResult => ({ out, revision, side, ...extra });

      if (input.op === 'create') {
        if (input.revision !== revision) throw precondition('version-changed');
        const evRef = eventRef(db, projectId, `c-${reqKey}`);
        const [evSnap, revSnap, verSnap] = await Promise.all([tx.get(evRef), tx.get(revsRef(db, projectId, revision)), tx.get(versionRef(db, projectId, revision))]);
        if (evSnap.exists) {
          const e = evSnap.data() ?? {};
          if (e.revision !== input.revision || e.variant !== input.variant || e.pageKey !== input.pageKey || e.device !== input.device
            || typeof e.pinId !== 'string' || typeof e.pinNo !== 'number') {
            throw new HttpsError('already-exists', 'request id reused', { reason: 'request-id' });
          }
          return done({ pinId: e.pinId, pinNo: e.pinNo, replayed: true }, { pinId: e.pinId, replayed: true });
        }
        // 版: offered と pageKey の実在（screen・pageLabel はサーバーが版から決める。入力しない）
        const ver = verSnap.exists ? (verSnap.data() ?? {}) : null;
        if (!ver) throw precondition('state');
        if (!Array.isArray(ver.offered) || !ver.offered.includes(input.variant) || !isObj(ver.variants) || !isObj(ver.variants[input.variant])) {
          throw invalid({ field: 'variant', code: 'not_offered' });
        }
        let screen = 0;
        let pageLabel = '';
        if (input.pageKey !== 'top') {
          const ctx = (ver.variants[input.variant] as Record<string, unknown>).ctx;
          const pages = isObj(ctx) && Array.isArray(ctx.pages) ? ctx.pages : [];
          const i = pages.findIndex((x) => isObj(x) && x.key === input.pageKey);
          if (i < 0 || i + 1 > DESIGN_PIN_MAX_SCREEN) throw invalid({ field: 'pageKey', code: 'not_in_version' });
          screen = i + 1;
          const label = (pages[i] as Record<string, unknown>).label;
          pageLabel = typeof label === 'string' ? Array.from(label).slice(0, 60).join('') : '';
        }
        const key = pinKeyOf(input.variant, input.device, screen);
        if (!key) throw invalid({ field: 'pageKey', code: 'not_in_version' });
        const rate = nextRate(rateSnap.exists ? rateSnap.data() : undefined, caller.uid, deps.now(), ts);
        const s = revStateOf(revSnap);
        if (s.activeCount >= DESIGN_PIN_LIMIT_PER_REV || s.createdTotal >= DESIGN_PIN_CREATED_TOTAL_MAX) throw exhausted('pin-limit');
        if ((s.byKey[key] ?? 0) >= DESIGN_PIN_LIMIT_PER_KEY) throw exhausted('pin-limit-key');
        const ref = pinsCol(db, projectId).doc();
        const pinNo = s.nextPinNo;
        const doc: DesignPinDoc = {
          schemaVersion: 1, revision, variant: input.variant, pageKey: input.pageKey, screen, pageLabel, device: input.device, x: input.x, y: input.y,
          pinNo, text: input.text, resolved: false, side, createdAt: ts, updatedAt: ts, editSeq: 1, textSide: side, textAt: ts,
        };
        s.nextPinNo = pinNo + 1; s.activeCount += 1; s.createdTotal += 1; s.byKey[key] = (s.byKey[key] ?? 0) + 1;
        tx.set(ref, pinBody(doc, {}));
        tx.set(revsRef(db, projectId, revision), revBody(revision, s, ts));
        tx.create(evRef, eventBody(infoOf('created', doc, ref.id), actor, side, stat, ts));
        tx.set(rateRef(db, projectId), rate);
        return done({ pinId: ref.id, pinNo, replayed: false }, { pinId: ref.id });
      }

      // edit / resolve / delete: 保存済みピン（自分の案件のパスに無ければ not-found。前の版のピンは version-changed＝C-12）
      const pinId = input.pinId;
      const pin = pinSnap && pinSnap.exists ? pinDocOf(pinSnap.data()) : null;
      if (!pin) throw new HttpsError('not-found', 'not found');
      if (pin.revision !== revision) throw precondition('version-changed');
      const pRef: DocumentReference = pinRef(db, projectId, pinId);

      if (input.op === 'edit') {
        if (pin.editSeq !== input.baseEditSeq) throw conflict();
        if (pin.text === input.text) return done({ editSeq: pin.editSeq }, { pinId, noop: true });
        const rate = nextRate(rateSnap.exists ? rateSnap.data() : undefined, caller.uid, deps.now(), ts);
        const editSeq = pin.editSeq + 1;
        tx.set(pRef, pinBody(pin, { text: input.text, editSeq, textSide: side, textAt: ts, updatedAt: ts }));
        tx.create(eventRef(db, projectId, `e-${pinId}-${editSeq}`), eventBody(infoOf('edited', pin, pinId, editSeq), actor, side, stat, ts));
        tx.set(rateRef(db, projectId), rate);
        return done({ editSeq }, { pinId });
      }

      if (input.op === 'resolve') {
        if (pin.resolved === input.resolved) return done({ resolved: pin.resolved, changed: false }, { pinId, noop: true });
        const rate = nextRate(rateSnap.exists ? rateSnap.data() : undefined, caller.uid, deps.now(), ts);
        tx.set(pRef, pinBody(pin, { resolved: input.resolved, resolvedSide: side, resolvedAt: ts, updatedAt: ts }));
        // 解決・未解決の記録は自動 ID（同じミリ秒の衝突を避ける。C-4）
        tx.create(eventsCol(db, projectId).doc(), eventBody(infoOf(input.resolved ? 'resolved' : 'unresolved', pin, pinId), actor, side, stat, ts));
        tx.set(rateRef(db, projectId), rate);
        return done({ resolved: input.resolved, changed: true }, { pinId });
      }

      // delete（Hard delete。本文・座標はどこにも残さない＝UD-2）
      const revSnap = await tx.get(revsRef(db, projectId, revision));
      const rate = nextRate(rateSnap.exists ? rateSnap.data() : undefined, caller.uid, deps.now(), ts);
      const s = revStateOf(revSnap);
      const key = pinKeyOf(pin.variant, pin.device, pin.screen);
      if (key) { const n = (s.byKey[key] ?? 0) - 1; if (n > 0) s.byKey[key] = n; else delete s.byKey[key]; }
      s.activeCount = Math.max(0, s.activeCount - 1);
      s.deletedCount += 1;
      s.deletedBy[side] += 1;
      s.nextPinNo = Math.max(s.nextPinNo, pin.pinNo + 1);
      tx.delete(pRef);
      tx.set(revsRef(db, projectId, revision), revBody(revision, s, ts));
      tx.create(eventRef(db, projectId, `d-${pinId}`), eventBody(infoOf('deleted', pin, pinId), actor, side, stat, ts));
      tx.set(rateRef(db, projectId), rate);
      return done({ deleted: true }, { pinId });
    }, { maxAttempts: TX_MAX_ATTEMPTS });
    const fields = { ...base, op, projectId, uid: caller.uid, pinId: r.pinId, revision: r.revision, side: r.side, durationMs: deps.now() - started };
    if (r.replayed) deps.log.warn('design.pin', { ...fields, status: 'replayed' }); // 冪等の握り潰しは warn 以上で残す
    else deps.log.info('design.pin', { ...fields, status: r.noop ? 'noop' : 'done' });
    return r.out;
  } catch (raw) {
    // 競合で尽きた TX は明示的な aborted に揃える（internal にしない）。Admin SDK の ABORTED は gRPC 10
    const code = errorCodeOf(raw);
    const e = !(raw instanceof HttpsError) && (code === '10' || code === 'aborted') ? conflict() : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.pin', {
      ...base, op, status: 'rejected', projectId, uid: caller.uid, pinId: pinIdIn, errorCode: known ? e.code : errorCodeOf(e), ...logFailure(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not save pin');
  }
}
