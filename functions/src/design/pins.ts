/**
 * designPin（onCall。デザインのピン。DATA_STUDIO_IMAGES_PINS §6.4・REQ §7・THREAT SO2-SEC-17〜26。U8a）
 * op: create / edit / resolve / reopen / delete。ピンはメモ（saveDesignMemo。U8b で書き込み拒否）の置き換え。
 * - 置き場: 作業中 projects/{pid}/designPins/{pinId}（ctx=work）・版 projects/{pid}/designVersions/r{rev}/designPins/{pinId}（ctx=r{rev}）。鍵＝ページ × 案 × 端末 ＋ htmlSha
 * - htmlSha はサーバーが決める（work＝ページ文書 variants.{v}.curSha・版＝目録 pages[].html[v].sha）。クライアントの expectHtmlSha は照合だけ（work の create は必須）
 * - 作成者は authorKey = sha256("{pid}:{uid}")（uid を文書に出さない）。冪等: pinId = sha256("{pid}:{uid}:{requestId}") の先頭 32 桁（同じ作成者なら何も書かず既存を返す）
 * - 1 TX: project・account・（work）ページ文書 /（版）版文書・ピン・stats・meta・rate を読み、ピン・stats・meta・rate・event（＋ revs）を書く。承認（design 要約）と直列化される
 * - 認可・状態は pinPolicy（pinsContract.ts）。mode はサーバーの設定値（deps.flags）。協力会社は全拒否・お客様は mode on かつ版が requested のときだけ
 * - ログは op・status・pid・pinId・件数・コードだけ（本文・座標を出さない＝SO2-SEC-26）
 */
import { createHash } from 'node:crypto';
import { Timestamp, type DocumentSnapshot, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { isStudioAiPageKey } from '../ai/shared/studioAiPage';
import { PURGE_LOCK_ID, metaRef as studioMetaRef, pageRef } from '../studioAi/common';
import {
  accountRef, assertActiveAccount, conflict, failureFields, invalid, isObj, projectIdOf, projectRef, seqOf, strictInput, summaryStatus, tokenEmail, versionRef,
  type DesignDeps, type DesignProject, type Obj,
} from './common';
import {
  HEX64_RE, PIN_CTX_RE, PIN_DEVICES, PIN_ID_RE, PIN_LIMITS, PIN_OPS, PIN_REQUEST_ID_RE, PIN_VARIANTS, jstDay, normalizePinPoint, normalizePinText, pinPolicy,
  type PinDevice, type PinMode, type PinOp, type PinRole, type PinVariant,
} from './pinsContract';

export interface DesignPinDeps extends DesignDeps { flags: { mode?: unknown } }
export interface DesignPinOutput { pinId: string; seq: number; status: 'open' | 'resolved' | 'deleted'; deduped?: boolean }

interface Input {
  op: PinOp; projectId: string; ctx: string;
  create?: { pageKey: string; variant: PinVariant; device: PinDevice; x: number; y: number; text: string; requestId: string; expectHtmlSha: string | null };
  pinId?: string; baseSeq?: number; text?: string;
}

const KEYS = {
  create: { all: ['op', 'projectId', 'ctx', 'pageKey', 'variant', 'device', 'x', 'y', 'text', 'requestId', 'expectHtmlSha'], req: ['op', 'projectId', 'ctx', 'pageKey', 'variant', 'device', 'x', 'y', 'text', 'requestId'] },
  edit: { all: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq', 'text'], req: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq', 'text'] },
  resolve: { all: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'], req: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'] },
  reopen: { all: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'], req: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'] },
  delete: { all: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'], req: ['op', 'projectId', 'ctx', 'pinId', 'baseSeq'] },
} as const;

/** 入力の検査（DB を読まない）。余分なキー（htmlSha・uid・role・時刻など）は invalid-argument */
export function parseDesignPin(data: unknown): Input {
  if (!isObj(data)) throw invalid({ field: 'input', code: 'shape' });
  const op = data.op;
  if (typeof op !== 'string' || !(PIN_OPS as readonly string[]).includes(op)) throw invalid({ field: 'op', code: 'shape' });
  const k = KEYS[op as PinOp];
  const d: Obj = strictInput(data, k.all, k.req);
  const projectId = projectIdOf(d);
  if (typeof d.ctx !== 'string' || !PIN_CTX_RE.test(d.ctx)) throw invalid({ field: 'ctx', code: 'shape' });
  const base = { op: op as PinOp, projectId, ctx: d.ctx };
  if (op === 'create') {
    if (typeof d.pageKey !== 'string' || !isStudioAiPageKey(d.pageKey)) throw invalid({ field: 'pageKey', code: 'shape' });
    if (typeof d.variant !== 'string' || !(PIN_VARIANTS as readonly string[]).includes(d.variant)) throw invalid({ field: 'variant', code: 'shape' });
    if (typeof d.device !== 'string' || !Object.prototype.hasOwnProperty.call(PIN_DEVICES, d.device)) throw invalid({ field: 'device', code: 'shape' });
    const device = d.device as PinDevice;
    const pt = normalizePinPoint(d.x, d.y, device);
    if (!pt) throw invalid({ field: typeof d.y === 'number' && normalizePinPoint(d.x, 0, device) ? 'y' : 'x', code: 'range' });
    const t = normalizePinText(d.text);
    if (!t.ok) throw invalid({ field: 'text', code: t.code });
    if (typeof d.requestId !== 'string' || !PIN_REQUEST_ID_RE.test(d.requestId)) throw invalid({ field: 'requestId', code: 'shape' });
    let expectHtmlSha: string | null = null;
    if ('expectHtmlSha' in d) {
      if (typeof d.expectHtmlSha !== 'string' || !HEX64_RE.test(d.expectHtmlSha)) throw invalid({ field: 'expectHtmlSha', code: 'shape' });
      expectHtmlSha = d.expectHtmlSha;
    }
    if (d.ctx === 'work' && expectHtmlSha === null) throw invalid({ field: 'expectHtmlSha', code: 'required' });
    return { ...base, create: { pageKey: d.pageKey, variant: d.variant as PinVariant, device, x: pt.x, y: pt.y, text: t.text, requestId: d.requestId, expectHtmlSha } };
  }
  if (typeof d.pinId !== 'string' || !PIN_ID_RE.test(d.pinId)) throw invalid({ field: 'pinId', code: 'shape' });
  const baseSeq = seqOf(d, 'baseSeq');
  const out: Input = { ...base, pinId: d.pinId, baseSeq };
  if (op === 'edit') {
    const t = normalizePinText(d.text);
    if (!t.ok) throw invalid({ field: 'text', code: t.code });
    out.text = t.text;
  }
  return out;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
export const pinAuthorKey = (pid: string, uid: string) => sha256(`${pid}:${uid}`);
export const pinIdFor = (pid: string, uid: string, requestId: string) => sha256(`${pid}:${uid}:${requestId}`).slice(0, 32);
const denied = () => new HttpsError('permission-denied', 'not allowed');
const failedPre = (reason: string) => new HttpsError('failed-precondition', reason, { reason });
const exhausted = (reason: 'limit' | 'rate') => new HttpsError('resource-exhausted', reason, { reason });

export const pinCollectionPath = (pid: string, ctx: string) => (ctx === 'work' ? `projects/${pid}/designPins` : `projects/${pid}/designVersions/${ctx}/designPins`);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 呼び出し者の役割（TX で読んだ project・accounts から。トークンの主張を使わない）。無関係な人は permission-denied */
function roleInProject(caller: { uid: string; role: string }, email: string, pid: string, pSnap: DocumentSnapshot, accSnap: DocumentSnapshot): PinRole {
  if (!pSnap.exists) throw denied();
  const actor = assertActiveAccount(caller as Parameters<typeof assertActiveAccount>[0], email, accSnap);
  const acc = accSnap.data() ?? {};
  if (actor.role === 'admin') return 'admin';
  if (actor.role === 'client') {
    if (acc.projectId !== pid) throw denied();
    return 'client';
  }
  const members = (pSnap.data() as DesignProject).memberUids;
  if (actor.role === 'developer' && Array.isArray(members) && members.includes(caller.uid)) return acc.affiliation === 'internal' ? 'internal' : 'partner';
  throw denied();
}

export async function handleDesignPin(req: { auth?: AuthLike | null; data: unknown }, deps: DesignPinDeps): Promise<DesignPinOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.pin' };
  let input: Input;
  try {
    input = parseDesignPin(req.data);
  } catch (e) {
    deps.log.info('design.pin', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId: pid, op, ctx } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  const mode: PinMode = deps.flags.mode === 'on' || deps.flags.mode === 'internal' ? deps.flags.mode : 'off';
  try {
    const out = await db.runTransaction((tx) => runPin(tx as unknown as Tx, db, deps, input, caller, email, mode));
    deps.log.info('design.pin', { ...base, status: out.deduped ? 'deduped' : 'done', op, projectId: pid, uid: caller.uid, pinId: out.pinId, ctxKind: ctx === 'work' ? 'work' : 'version', durationMs: deps.now() - started });
    return out;
  } catch (e) {
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.pin', {
      ...base, status: 'rejected', op, projectId: pid, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not save pin');
  }
}

type Tx = FirebaseFirestore.Transaction;

/** 作業中の案の「今の HTML の sha」: ページ文書の variants.{v}.curSha（hex64）。12-13 より前のページは無いので、今の枠（variants.{v}.cur）の文書の htmlSha256 を使う（1 回余分に読む）。無ければ null */
async function workCurrentSha(tx: Tx, db: Firestore, pid: string, pageKey: string, variant: string): Promise<{ exists: boolean; deleting: boolean; sha: string | null }> {
  const ps = await tx.get(pageRef(db, pid, pageKey));
  const v = isObj(ps.data()?.variants) ? ((ps.data()?.variants as Obj)[variant]) : null;
  let cur: unknown = isObj(v) ? v.curSha : null;
  if (!(typeof cur === 'string' && HEX64_RE.test(cur)) && isObj(v) && (v.cur === 'a' || v.cur === 'b')) {
    const slot = await tx.get(db.doc(`${pageRef(db, pid, pageKey).path}/studioAiVariants/${variant}-${v.cur}`));
    cur = slot.exists ? slot.data()?.htmlSha256 : null;
  }
  return { exists: ps.exists, deleting: ps.data()?.deleting === true, sha: typeof cur === 'string' && HEX64_RE.test(cur) ? cur : null };
}

/** stats / meta の計数を delta で進める（create・delete・ページ削除で同じ意味にする。負になるときは design.invariant を error で出す＝無音で丸めない） */
export function nextPinCounts(log: DesignDeps['log'], pid: string, pageKey: string, i: { stats: Obj; keyName: string; pinSide: string; openDelta: number; keyDelta: number; total: number; totalDelta: number }): { open: number; openClient: number; keyCount: number; total: number } {
  const keys = isObj(i.stats.keys) ? i.stats.keys : {};
  const fixed = (name: string, cur: number, delta: number): number => {
    const n = cur + delta;
    if (n < 0) { log.error('design.invariant', { event: 'design.invariant', what: name, projectId: pid, pageKey }); return 0; }
    return n;
  };
  return {
    open: fixed('stats.open', num(i.stats.open), i.openDelta),
    openClient: fixed('stats.openClient', num(i.stats.openClient), i.pinSide === 'client' ? i.openDelta : 0),
    keyCount: fixed('stats.keys', num(keys[i.keyName]), i.keyDelta),
    total: fixed('meta.total', i.total, i.totalDelta),
  };
}

/**
 * ページ削除から呼ぶ: 作業中のピン 1 件を、revs・ピン・stats・meta ごと 1 TX で消す（designPin の delete と同じ計数）。
 * ピンが既に無ければ何もしない（再実行・designPin の delete との競合でも二重に引かない）。版（r{rev}）のピンの計数は触らない（stats の鍵が分かれる）
 */
export async function deleteWorkPinForPageDelete(db: Firestore, log: DesignDeps['log'], pid: string, pinId: string): Promise<boolean> {
  const pinRef = db.doc(`${pinCollectionPath(pid, 'work')}/${pinId}`);
  const metaRef = db.doc(`projects/${pid}/designPinMeta/project`);
  return db.runTransaction(async (tx) => {
    const pinSnap = await tx.get(pinRef);
    if (!pinSnap.exists) return false;
    const pin = pinSnap.data() as Obj;
    const pageKey = String(pin.pageKey);
    const statsRef = db.doc(`projects/${pid}/designPinStats/${pageKey}`);
    const [statsSnap, metaSnap, revs] = await Promise.all([tx.get(statsRef), tx.get(metaRef), tx.get(pinRef.collection('revs'))]);
    const wasOpen = pin.status !== 'resolved';
    const nx = nextPinCounts(log, pid, pageKey, {
      stats: (statsSnap.data() ?? {}) as Obj, keyName: `work|${String(pin.variant)}|${String(pin.device)}`, pinSide: String(pin.authorSide),
      openDelta: wasOpen ? -1 : 0, keyDelta: -1, total: num((metaSnap.data() ?? {}).total), totalDelta: -1,
    });
    for (const r of revs.docs) tx.delete(r.ref);
    tx.delete(pinRef);
    if (statsSnap.exists) tx.set(statsRef, { open: nx.open, openClient: nx.openClient, keys: { [`work|${String(pin.variant)}|${String(pin.device)}`]: nx.keyCount }, updatedAt: Timestamp.fromMillis(Date.now()) }, { merge: true });
    if (metaSnap.exists) tx.set(metaRef, { total: nx.total, updatedAt: Timestamp.fromMillis(Date.now()) }, { merge: true });
    return true;
  });
}

async function runPin(tx: Tx, db: Firestore, deps: DesignPinDeps, input: Input, caller: { uid: string; role: string }, email: string, mode: PinMode): Promise<DesignPinOutput> {
  const { projectId: pid, op, ctx } = input;
  const isWork = ctx === 'work';
  const c = input.create;
  const pinId = op === 'create' ? pinIdFor(pid, caller.uid, (c as NonNullable<typeof c>).requestId) : (input.pinId as string);
  const pinRef = db.doc(`${pinCollectionPath(pid, ctx)}/${pinId}`);
  const rev = isWork ? 0 : Number(ctx.slice(1));
  // 読み（TX の先頭に集める）。stats の pageKey は create なら入力、それ以外はピンの文書から決まるので、ピンを先に読む
  const metaRef = db.doc(`projects/${pid}/designPinMeta/project`);
  const rateRef = db.doc(`projects/${pid}/designPinRate/${caller.uid}`);
  const [pSnap, accSnap, pinSnap, verSnap, metaSnap, rateSnap, lockSnap] = await Promise.all([
    tx.get(projectRef(db, pid)), tx.get(accountRef(db, caller.uid)), tx.get(pinRef),
    isWork ? Promise.resolve(null) : tx.get(versionRef(db, pid, rev)), tx.get(metaRef), tx.get(rateRef), tx.get(studioMetaRef(db, pid, 'lock')),
  ]);
  const role = roleInProject(caller, email, pid, pSnap, accSnap);
  // purge の最中はピンを書かせない（purge がピンのコレクションを消している間に作る・直すのを防ぐ。TX で読むので purge の lock 取得と直列化される）
  // lockUntil は見ない: 他の経路（start・deletePage・worker の関門）も purging は lockUntil に関わらず拒否する（途中で落ちた purge は再実行で閉じる）。purge 開始側だけが切れた残骸を引き継げる
  if (lockSnap.data()?.activeRunId === PURGE_LOCK_ID) throw failedPre('purging');
  const p = pSnap.data() as DesignProject;
  const pin = pinSnap.exists ? (pinSnap.data() as Obj) : null;
  if (op !== 'create' && (!pin || pin.ctx !== ctx)) throw denied(); // 他案件・存在しない・置き場違い（区別しない）
  const authorKey = pinAuthorKey(pid, caller.uid);
  const dsg = isObj(p.design) ? p.design : {};
  const verStatus = summaryStatus(p);
  const version = isWork ? undefined : {
    customerVisible: verSnap?.exists === true && (verSnap.data() as Obj).customerVisible === true,
    status: dsg.approvedRevision === rev ? 'approved' as const : verStatus === 'requested' ? 'requested' as const : 'other' as const,
    current: dsg.revision === rev,
  };
  if (!isWork && !verSnap?.exists) throw denied();
  // 作業中のピンで htmlSha が今の案と違う（作り直し後の「前の版のピン」）は、編集・削除できない（解決・未解決に戻すだけ。版の古いピンと同じ）。今の sha が分からないときも古い扱い
  let stale = false;
  if (isWork && pin && (op === 'edit' || op === 'delete')) stale = (await workCurrentSha(tx, db, pid, String(pin.pageKey), String(pin.variant))).sha !== pin.htmlSha;
  const pol = pinPolicy({
    op, role, mode, ctx, archived: p.archived === true, version,
    pin: pin ? { status: pin.status === 'resolved' ? 'resolved' : 'open', mine: pin.authorKey === authorKey, stale } : undefined,
  });
  if (!pol.ok) throw pol.code === 'permission-denied' ? denied() : failedPre(pol.reason ?? 'not-open');
  if (mode === 'off') throw failedPre('not-open'); // 機能が止まっている間は誰も書けない（共有の判定はお客様だけを止めるので、サーバーで全員に）

  // 冪等: 同じ requestId で同じ作成者の作成は、何も書かず既存を返す（計数を増やさない）
  if (op === 'create' && pin) {
    if (pin.authorKey !== authorKey) throw denied();
    return { pinId, seq: num(pin.seq), status: pin.status === 'resolved' ? 'resolved' : 'open', deduped: true };
  }

  // 作成: htmlSha をサーバーが決める。work＝ページ文書の curSha・版＝目録の pages[].html[variant].sha
  let htmlSha = '';
  if (op === 'create') {
    const cc = c as NonNullable<typeof c>;
    if (isWork) {
      const w = await workCurrentSha(tx, db, pid, cc.pageKey, cc.variant);
      if (!w.exists) throw invalid({ field: 'pageKey', code: 'unknown' });
      if (w.deleting) throw failedPre('deleting'); // ページ削除の最中は作らせない（削除がピンを消すので）
      if (w.sha === null || w.sha !== cc.expectHtmlSha) throw failedPre('html-changed');
      htmlSha = w.sha;
    } else {
      const pages = Array.isArray((verSnap?.data() as Obj).pages) ? ((verSnap?.data() as Obj).pages as unknown[]) : [];
      const pg = pages.find((x) => isObj(x) && x.pageKey === cc.pageKey) as Obj | undefined;
      const h = pg && isObj(pg.html) ? (pg.html as Obj)[cc.variant] : null;
      const sha = isObj(h) ? h.sha : null;
      if (typeof sha !== 'string' || !HEX64_RE.test(sha)) throw invalid({ field: 'pageKey', code: 'unknown' });
      if (cc.expectHtmlSha !== null && cc.expectHtmlSha !== sha) throw failedPre('html-changed');
      htmlSha = sha;
    }
  }
  const pageKey = op === 'create' ? (c as NonNullable<typeof c>).pageKey : String(pin?.pageKey);
  const variant = op === 'create' ? (c as NonNullable<typeof c>).variant : String(pin?.variant);
  const device = op === 'create' ? (c as NonNullable<typeof c>).device : String(pin?.device);
  if (!isStudioAiPageKey(pageKey)) throw denied();
  const statsRef = db.doc(`projects/${pid}/designPinStats/${pageKey}`);
  const statsSnap = await tx.get(statsRef);
  const stats = (statsSnap.data() ?? {}) as Obj;
  const keyName = `${ctx}|${variant}|${device}`;
  const keys = isObj(stats.keys) ? stats.keys : {};
  const now = deps.now();
  const ts = Timestamp.fromMillis(now);

  // 上限: 鍵・案件の総数・当日の作成（create）／Revs（edit）。超過は resource-exhausted limit
  const meta = (metaSnap.data() ?? {}) as Obj;
  const today = jstDay(now);
  const dayCreates = meta.day === today ? num(meta.dayCreates) : 0;
  let total = num(meta.total);
  if (op === 'create') {
    if (num(keys[keyName]) >= PIN_LIMITS.perKeyMax || total >= PIN_LIMITS.projectTotalMax || dayCreates >= PIN_LIMITS.projectDayCreatesMax) throw exhausted('limit');
  }
  const revCount = num(pin?.revCount);
  if (op === 'edit' && revCount >= PIN_LIMITS.revsMax) throw exhausted('limit');
  // rate: 同じ uid 1 分 30 件（書き込みの操作すべて）
  const rate = (rateSnap.data() ?? {}) as Obj;
  const inWindow = num(rate.windowStart) > 0 && now - num(rate.windowStart) < PIN_LIMITS.rateWindowMs && now >= num(rate.windowStart);
  const rateCount = inWindow ? num(rate.count) : 0;
  if (rateCount >= PIN_LIMITS.perUserPerMinute) throw exhausted('rate');
  // 楽観ロック
  if (op !== 'create' && num(pin?.seq) !== input.baseSeq) throw conflict();
  if ((op === 'resolve' && pin?.status === 'resolved') || (op === 'reopen' && pin?.status !== 'resolved')) throw failedPre('state');

  // 書き込み
  const side = pol.side;
  const wasOpen = pin?.status !== 'resolved';
  const pinSide = pin ? String(pin.authorSide) : side;
  let openDelta = 0; // stats.open の増減（authorSide=client は openClient も）
  let keyDelta = 0;
  let totalDelta = 0;
  let seq = num(pin?.seq);
  let status: DesignPinOutput['status'] = 'open';
  if (op === 'create') {
    const cc = c as NonNullable<typeof c>;
    tx.create(pinRef, {
      schemaVersion: 1, pageKey, variant, device, ctx, htmlSha, x: cc.x, y: cc.y, text: cc.text, status: 'open', authorSide: side, authorKey,
      seq: 1, revCount: 0, createdAt: ts, updatedAt: ts, resolvedAt: null,
    });
    openDelta = 1; keyDelta = 1; totalDelta = 1; seq = 1;
  } else if (op === 'edit') {
    tx.create(db.doc(`${pinRef.path}/revs/${seq}`), { schemaVersion: 1, seq, text: String(pin?.text ?? ''), byUid: caller.uid, at: ts });
    tx.update(pinRef, { text: input.text, seq: seq + 1, revCount: revCount + 1, updatedAt: ts });
    seq += 1; status = pin?.status === 'resolved' ? 'resolved' : 'open';
  } else if (op === 'resolve') {
    tx.update(pinRef, { status: 'resolved', resolvedAt: ts, seq: seq + 1, updatedAt: ts });
    openDelta = -1; seq += 1; status = 'resolved';
  } else if (op === 'reopen') {
    tx.update(pinRef, { status: 'open', resolvedAt: null, seq: seq + 1, updatedAt: ts });
    openDelta = 1; seq += 1;
  } else {
    // delete: ピンと revs を同じ TX で消す（本文を残さない＝SO2-SEC-24）。event に本文は入れない
    const revs = await tx.get(pinRef.collection('revs'));
    for (const r of revs.docs) tx.delete(r.ref);
    tx.delete(pinRef);
    openDelta = wasOpen ? -1 : 0; keyDelta = -1; totalDelta = -1; status = 'deleted';
  }
  const nx = nextPinCounts(deps.log, pid, pageKey, { stats, keyName, pinSide, openDelta, keyDelta, total, totalDelta });
  const { open, openClient, keyCount } = nx;
  total = nx.total;
  tx.set(statsRef, { schemaVersion: 1, open, openClient, keys: { [keyName]: keyCount }, updatedAt: ts }, { merge: true });
  tx.set(metaRef, { schemaVersion: 1, total, day: today, dayCreates: dayCreates + (op === 'create' ? 1 : 0), updatedAt: ts }, { merge: true });
  tx.set(rateRef, { schemaVersion: 1, windowStart: inWindow ? num(rate.windowStart) : now, count: rateCount + 1 });
  tx.create(db.collection(`projects/${pid}/designPinEvents`).doc(), { schemaVersion: 1, pinId, op, byUid: caller.uid, side, pageKey, ctx, at: ts });
  return { pinId, seq, status };
}
