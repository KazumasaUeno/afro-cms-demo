/**
 * スタジオ AI の worker 本体（IMPL_PLAN U4・DATA §6。1 タスク＝1 段: brief か 1 案）。Secret は index.ts の studioAiTask だけ（M3）。
 * - 実行権: TX で token と lease を取る。書き込みの TX は run の token・世代（runSeq）・管理者・archived を確かめる
 * - AI を呼ぶ前に台帳（studioBook）で予約。外部へ送る文字は redactForAi の 1 か所を通る（T-07）
 * - 保存は buildAfterHtml の出力だけ（リンクは #・unsafeAfterHtml と checkStudioAiHtml で再検査・≤300KB）。a/b スロット＋ cur/prev を 1 つの TX で
 * - ログは ID・段・種別のコードだけ（T-12）
 */
import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { requirementsForDesign } from '../ai/designPayload';
import { errorCodeOf, type AiLogger } from '../ai/log';
import { knownNameMatcher, NAMES_UNAVAILABLE, reportKnownNames } from '../ai/knownNames';
import type { NameMatcher } from '../ai/shared/nameMask';
import { sha256Hex } from '../ai/shared/answersHash';
import { PRESENT_LEASE_MS, isPresentPersona, presentMonthKey, presentUsagePath, resolvePresentPersona, type PresentBrief } from '../ai/shared/presentContract';
import { resolvePresentVariantPalettes } from '../ai/shared/presentPalette';
import { STUDIO_AI_COLLECTIONS as C, STUDIO_CAPS, studioTaskKey, type StudioAiTaskPayload } from '../ai/shared/studioAiContract';
import { STUDIO_AI_HTML_MAX_BYTES, checkStudioAiHtml } from '../ai/shared/studioAiSaved';
import { STUDIO_AI_DIRECTIONS, STUDIO_AI_VARIANT_IDS, isStudioAiVariantId, type StudioAiVariantId } from '../ai/shared/studioAiVariants';
import { buildAfterHtml, unsafeAfterHtml, type CompileCss } from '../present/afterHtml';
import { chargeOpenInTx, closeClaudeReservation, createFirestoreLedger } from '../present/cost';
import type { ClaudeAdapter, StitchGenerator } from '../present/ports';
import { presentAfterBuildOptions, type PresentPricing } from '../present/task';
import type { PresentSiteImage } from '../present/ports';
import { LIVE, PURGE_LOCK_ID, closeRun as closeRunTx, extendLockInTx, isLive, metaRef, num, obj, pageRef, type Doc } from './common';
import { studioAiEnabled, studioImagesEnabled, type StudioAiFlags, type StudioImagesMode } from './flags';
import { STUDIO_IMAGE_LIMITS, STUDIO_IMAGE_ROLES, isStudioImageSha, type StudioImageRef } from '../ai/shared/studioAiImages';
import { assignStudioImages, fetchStudioSiteImages, gcStudioImages, saveStudioImages, studioImagePath, type SaveGuard, type SiteImageDeps, type SiteImageStatus, type StudioImageBlob } from './images';
import type { StudioTaskQueue } from './handlers';
import { STUDIO_DAY_JPY_ALERT, studioBook, studioDayKey, studioRunPath, studioUsagePath } from './ledger';
import { fetchStudioPageText, maskNamesOnly, neutralizeFormControls, neutralizeLinks, redactForAi, type StudioFetchOnce } from './page';

/** present の Stitch の案 index への対応（minimal=明るい地・premium=暗い地・creative=ポップ。present の役割の配色と方向を合わせる） */
export const STUDIO_STITCH_INDEX: Record<StudioAiVariantId, 0 | 1 | 2> = { minimal: 0, premium: 1, creative: 2 };

export interface StudioRuntime { claude: ClaudeAdapter; stitch: StitchGenerator; pricing: PresentPricing; compileAfterCss?: CompileCss; /** image2html の出口: AI のデザインの data-i2h 印を残す（present の ownDesign と同じ） */ ownDesign?: boolean }
export interface StudioWorkerDeps {
  db: Firestore; now: () => number; newToken: () => string; log: AiLogger; flags: () => StudioAiFlags; tasks: StudioTaskQueue;
  /** null = 設定の誤り・出口なし（段を unavailable で失敗にする） */
  runtime: () => Promise<StudioRuntime | null>;
  fetchPage: StudioFetchOnce;
  /** 画像（F1。IMPL_PLAN_STUDIO_IMAGES_PINS U3）。無ければ画像は動かさない（今まで通り）。mode が off でも動かさない */
  images?: { mode: () => StudioImagesMode; site: SiteImageDeps };
}
/** 画像の関門が開いているか（STUDIO_AI_IMAGES が on かつ スタジオ AI が有効）。off・不明・deps 無しは false＝取得・保存を一切しない（AC-I-20） */
const imagesOn = (deps: StudioWorkerDeps): boolean => !!deps.images && studioImagesEnabled(deps.flags(), deps.images.mode());

const briefRef = (db: Firestore, pid: string, k: string) => db.doc(`projects/${pid}/${C.pages}/${k}/studioAiParts/brief`);
const TERMINAL = new Set(['ready', 'failed']);
/** 保存済みの brief を使い回してよい前提の項目（style は brief に影響しないので入れない） */
// 使い回しの条件は start の受け入れ条件（handlers.ts）と同じ「ページ単位」の項目だけ。サイトマップ全体の版・ハッシュは入れない（別ページの編集で brief だけ作り直さない）
// maskVersion: 既知名マスクを掛ける前に作った brief（名前入りかもしれない）は使い回さず作り直す（SO-SEC-12。マスクの規則を変えたら上げる）
export const STUDIO_MASK_VERSION = 1;
const BRIEF_BASIS_KEYS = ['nodeHash', 'reqRevision', 'answersSeq', 'maskVersion'] as const;
/** 案件の accent も brief の色も無いときの型の色（固定。ページごとに配色が変わらないための最後の砦） */
export const STUDIO_FALLBACK_SEED = '#3B5BA9';
/** 承認済みの要件定義書（approvals の proposal）→ 送る文字（designPayload の requirementsForDesign を再利用。個人名のマスクは redactForAi の側） */
function requirementsText(proposal: unknown): string {
  const r = requirementsForDesign(proposal);
  if (!r) return '';
  return r.version === 3 ? r.items.map((i) => `${i.label || i.id}: ${i.text}`).join('\n') : [`概要: ${r.summary}`, `目的: ${r.goal}`, `対象: ${r.target}`, `内容: ${r.contents}`].join('\n');
}
/**
 * この案件の既知名の matcher（SO-SEC-13）。案件が無い・出所が 1 つでも読めない・例外 → null（呼び出し側は AI を呼ばずに止める。fail-closed）。
 * 名前はログに出さない（件数だけ）
 */
async function namesOf(deps: StudioWorkerDeps, pid: string, project: { exists: boolean; data(): unknown }, approval: unknown, ctx: Record<string, unknown>): Promise<NameMatcher | null> {
  try {
    if (!project.exists) { deps.log.warn('studio.names.unavailable', { event: 'studio.names', pid, ...ctx, reason: 'no-project' }); return null; }
    const known = await knownNameMatcher(deps.db, pid, project.data(), approval);
    if (reportKnownNames(known, (level, status, extra) => deps.log[level]('studio.names', { event: 'studio.names', pid, ...ctx, status, ...extra }))) return null;
    return known.matcher;
  } catch (e) {
    deps.log.error('studio.names.error', { event: 'studio.names', pid, ...ctx, errorCode: errorCodeOf(e) });
    return null;
  }
}

/** brief の文字列の項目だけにマスクを掛ける（色・列挙は触らない）。Claude の出力でも保存済みでも、外へ出す直前に呼ぶ（保存物を信用しない） */
function maskBrief(b: PresentBrief, names: NameMatcher): PresentBrief {
  const t = (x: unknown) => redactForAi(x, Number.POSITIVE_INFINITY, names);
  const l = (xs: unknown) => (Array.isArray(xs) ? xs.map(t) : []);
  return { ...b, summary: t(b.summary), goal: t(b.goal), audience: t(b.audience), mustKeep: l(b.mustKeep), impressions: l(b.impressions), sections: l(b.sections), directions: l(b.directions) as PresentBrief['directions'] };
}
const callKeyOf = (taskKey: string, call: string) => `${taskKey}:${call}`.replace(/:/g, '_');
const ledgerOf = (deps: StudioWorkerDeps, pid: string) => createFirestoreLedger(deps.db, { book: studioBook(pid), logger: deps.log });

/** 管理者・案件・フラグの再判定（worker でも。T-01）。書き込みの TX は同じ読みをもう一度行う */
async function stillAllowed(deps: StudioWorkerDeps, pid: string, by: string): Promise<'ok' | 'disabled' | 'not-admin' | 'archived'> {
  if (!studioAiEnabled(deps.flags(), pid)) return 'disabled';
  const [a, p] = await Promise.all([deps.db.doc(`accounts/${by}`).get(), deps.db.doc(`projects/${pid}`).get()]);
  if (a.data()?.status !== 'active' || a.data()?.role !== 'admin') return 'not-admin';
  if (!p.exists || p.data()?.archived === true) return 'archived';
  return 'ok';
}

/** run の失敗終了: open の予約を最悪値で計上・lock 解放・ページを前の状態へ（共有の closeRun。run が既に終わっていれば何も書かない）。states を渡すとその状態のときだけ */
export const closeRun = (deps: StudioWorkerDeps, pid: string, runId: string, errorCode: string, states?: readonly string[]): Promise<void> => closeRunTx(deps.db, pid, runId, errorCode, states ? { states } : {});

export async function handleStudioTask(data: unknown, deps: StudioWorkerDeps): Promise<void> {
  const p = data as Partial<StudioAiTaskPayload> | undefined;
  if (!p || typeof p.pid !== 'string' || typeof p.runId !== 'string' || (p.stage !== 'brief' && p.stage !== 'variant') || !Number.isInteger(p.attempt)
    || (p.stage === 'variant' && !isStudioAiVariantId(p.variant))) { deps.log.warn('studio.task.invalid', { event: 'studio.task', status: 'invalid' }); return; }
  const payload = p as StudioAiTaskPayload;
  const base = { event: 'studio.task', pid: payload.pid, runId: payload.runId, stage: payload.stage, variant: payload.variant };
  const started = deps.now();
  try {
    if (payload.stage === 'brief') await runBrief(payload, deps); else await runVariant(payload, deps);
    deps.log.info('studio.task.done', { ...base, durationMs: deps.now() - started });
  } catch (e) {
    deps.log.error('studio.task.error', { ...base, errorCode: errorCodeOf(e), durationMs: deps.now() - started });
    // 閉じるのは brief 段のまま（queued・brief）の run だけ。もう variants へ進んだ run は、遅れて出た brief 段の例外で全体を failed にしない（各案が自分で終わる・取りこぼしは lease の片付けが拾う）
    if (payload.stage === 'brief') await closeRun(deps, payload.pid, payload.runId, 'unavailable', ['queued', 'brief']).catch((err) => deps.log.error('studio.task.close-failed', { ...base, errorCode: errorCodeOf(err) }));
  }
}

async function reserve(deps: StudioWorkerDeps, pid: string, runId: string, taskKey: string, call: string, worstJpy: number, units: number) {
  const callKey = callKeyOf(taskKey, call);
  const r = await ledgerOf(deps, pid).reserve({ runId, callKey, worstJpy, stitchUnits: units, nowMs: deps.now() });
  return r.ok ? { ok: true as const, callKey } : { ok: false as const, code: r.code };
}
const isDrop = (code: string) => code === 'not-found' || code === 'deleting' || code === 'bad-state';

/* ---------------- brief ---------------- */

async function runBrief(p: StudioAiTaskPayload, deps: StudioWorkerDeps): Promise<void> {
  const { db, log } = deps; const { pid, runId } = p;
  const rRef = db.doc(studioRunPath(pid, runId)); const token = deps.newToken();
  const run = await db.runTransaction(async (tx) => {
    const [rs, lk] = await Promise.all([tx.get(rRef), tx.get(metaRef(db, pid, 'lock'))]);
    const r = rs.data();
    if (!r || r.state !== 'queued' || r.execToken) return null;
    tx.update(rRef, { state: 'brief', execToken: token, leaseUntil: deps.now() + PRESENT_LEASE_MS.brief });
    extendLockInTx(tx, db, pid, runId, String(r.pageKey), lk.data(), deps.now());
    return r;
  });
  if (!run) { log.warn('studio.task.skip', { event: 'studio.task', status: 'not-claimed', pid, runId }); return; }
  const verdict = await stillAllowed(deps, pid, String(run.by));
  if (verdict !== 'ok') { log.warn('studio.task.denied', { event: 'studio.task', pid, runId, reason: verdict }); await closeRun(deps, pid, runId, verdict === 'archived' ? 'archived' : 'not-allowed'); return; }
  const rt = await deps.runtime();
  if (!rt) { log.error('studio.task.unavailable', { event: 'studio.task', pid, runId }); await closeRun(deps, pid, runId, 'unavailable'); return; }
  const pageKey = String(run.pageKey); const basis = obj(run.basis);
  const [pSnap, vSnap, aSnap, rqSnap, bSnap] = await Promise.all([
    db.doc(`projects/${pid}`).get(), db.doc(`projects/${pid}/sitemapVersions/r${num(basis.sitemapRevision)}`).get(),
    db.doc(`projects/${pid}/approvals/requirements-r${num(basis.reqRevision)}-approve`).get(), db.doc(`projects/${pid}/design/requirements`).get(),
    briefRef(db, pid, pageKey).get(),
  ]);
  // 前提の確認（P2-1）: 開始時に数えたデザイン要件定義の版（answersSeq）と今の版（editSeq）が違えば、外へ送る前に閉じる（古い前提で生成しない）
  if (num(rqSnap.data()?.editSeq) !== num(basis.answersSeq)) {
    log.warn('studio.task.basis-changed', { event: 'studio.task', pid, runId, reason: 'answers-seq' });
    await closeRun(deps, pid, runId, 'basis-changed'); return;
  }
  // 失敗した案だけの作り直し（scope=failed）は、保存済みの brief の前提が同じなら使い回す（同じ型・同じ前提。REQ §11.4）。サイトの取得も brief の呼び出しもしない
  const stored = obj(bSnap.data()); const sb = obj(stored.basis);
  const basisNow: Doc = { ...basis, maskVersion: STUDIO_MASK_VERSION };
  const reuse = run.scope === 'failed' && !!stored.brief && BRIEF_BASIS_KEYS.every((k) => sb[k] === basisNow[k]);
  // 失敗分だけの作り直しで、保存済みの brief が使えない（前提が違う・無い）なら、新しい brief を作らず（外へ送る前に）閉じる。残す成功案と入力が混ざらないように
  if (run.scope === 'failed' && !reuse) {
    log.warn('studio.task.basis-changed', { event: 'studio.task', pid, runId, reason: 'brief-not-reusable' });
    await closeRun(deps, pid, runId, 'basis-changed'); return;
  }
  // 既知名（SO-SEC-13）: 読めない出所があれば、外へ送る前（予約の前）に閉じる。使い回しの経路にも同じマスクを掛ける
  const names = await namesOf(deps, pid, pSnap, aSnap.data(), { runId, stage: 'brief' });
  if (!names) { await closeRun(deps, pid, runId, NAMES_UNAVAILABLE); return; }
  let brief: PresentBrief; let siteText: string; let siteStatus: string; let kidsOut: string[]; let siteTextAt: number | null;
  // 画像の関門が閉じていれば何も足さない（brief 文書は今まで通り。AC-I-20）
  let imgFields: Doc = {};
  if (reuse) {
    brief = maskBrief(stored.brief as PresentBrief, names); siteText = typeof stored.siteText === 'string' ? redactForAi(stored.siteText, Number.POSITIVE_INFINITY, names) : '';
    siteStatus = typeof stored.siteStatus === 'string' ? stored.siteStatus : siteText ? 'read' : 'none';
    kidsOut = Array.isArray(stored.kids) ? (stored.kids as unknown[]).filter((k): k is string => typeof k === 'string').map((k) => redactForAi(k, 60, names)) : [];
    siteTextAt = typeof stored.siteTextAt === 'number' ? stored.siteTextAt : null;
    log.info('studio.brief.reused', { event: 'studio.brief', pid, runId });
    if (imagesOn(deps)) imgFields = await reusedSiteImages(deps, pid, pageKey, stored);
  } else {
    type N = { id: string; data?: Doc }; type E = { source: string; target: string };
    const after = obj(vSnap.data()?.after) as { nodes?: N[]; edges?: E[] }; const before = obj(vSnap.data()?.before) as { nodes?: N[] };
    const node = after.nodes?.find((n) => n.id === pageKey);
    const kids = (after.edges ?? []).filter((e) => e.source === pageKey).map((e) => after.nodes?.find((n) => n.id === e.target)?.data?.label).filter((l): l is string => typeof l === 'string');
    // 今のページの本文: 現在（before）の図に同じ path があるときだけ・同一 origin・本文だけ（T-05）
    const hasBefore = !!before.nodes?.some((n) => n.data?.path === node?.data?.path);
    const page = hasBefore ? await fetchStudioPageText(pSnap.data()?.siteUrl, node?.data?.path, deps.fetchPage, names) : { status: 'none' as const, code: 'not-in-before', host: '' };
    log.info('studio.site.fetch', { event: 'studio.site', pid, runId, status: page.status, code: page.status === 'read' ? null : page.code, host: page.host });
    siteText = page.status === 'read' ? page.text : ''; siteStatus = page.status;
    // 送る入力（REQ §7）: ヒアリング・承認済みの要件定義書・当該ページ（名前・種類・理由・パス。URL は付けない）・デザイン要件定義・今のページの本文。全部 redactForAi を通す
    const reqText = Object.entries(obj(aSnap.data()?.answers)).map(([k, v]) => `${k}: ${String(v)}`).join('\n');
    const designText = Object.entries(obj(rqSnap.data()?.answers)).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
    const nd = obj(node?.data);
    const pageMeta = `名前: ${String(nd.label ?? '')}\n種類: ${String(nd.kind ?? '')}\n理由: ${String(nd.reason ?? '')}\nパス: ${String(nd.path ?? '')}`;
    const outline = {
      title: redactForAi(nd.label, 200, names), headings: kids.map((k) => redactForAi(k, 120, names)).slice(0, 20), nav: [] as string[],
      body: redactForAi(`【要件】\n${redactForAi(reqText, 3_000, names)}\n【要件定義書】\n${redactForAi(requirementsText(aSnap.data()?.proposal), 4_000, names)}\n【このページ】\n${redactForAi(pageMeta, 800, names)}\n【デザインの要望】\n${redactForAi(designText, 2_500, names)}\n【今のページ】\n${siteText}`, 12_000, names),
    };
    const taskKey = studioTaskKey(p);
    const res = await reserve(deps, pid, runId, taskKey, 'claude-brief', rt.pricing.claudeWorstJpy('brief'), 0);
    if (!res.ok) { await closeRun(deps, pid, runId, res.code); return; }
    const out = await rt.claude.brief({ outline, answers: {} }).catch(() => ({ ok: false as const, code: 'brief-failed' as const, sent: true, httpStatus: null, durationMs: 0 }));
    await closeClaudeReservation(ledgerOf(deps, pid), { runId, callKey: res.callKey }, out, (m) => rt.pricing.claudeActualJpy(m));
    log.info('studio.ai.claude', { event: 'studio.ai', call: 'brief', pid, runId, ok: out.ok, code: out.ok ? null : out.code });
    if (!out.ok) { await closeRun(deps, pid, runId, 'brief-failed'); return; }
    brief = out.value; kidsOut = kids.slice(0, 20).map((k) => redactForAi(k, 60, names)); siteTextAt = siteText ? deps.now() : null;
    // 今のサイトの画像（hasBefore が真のときだけ取る。AC-I-04）。画像の失敗で brief を失敗にしない
    if (imagesOn(deps)) imgFields = await briefSiteImages(deps, pid, runId, pageKey, hasBefore ? { siteUrl: pSnap.data()?.siteUrl, path: node?.data?.path } : null);
  }
  const now = deps.now();
  const queued = await db.runTransaction(async (tx) => {
    const [rs, ss, ps, ac, pj, lk] = await Promise.all([tx.get(rRef), tx.get(metaRef(db, pid, 'style')), tx.get(pageRef(db, pid, pageKey)), tx.get(db.doc(`accounts/${run.by}`)), tx.get(db.doc(`projects/${pid}`)), tx.get(metaRef(db, pid, 'lock'))]);
    const cur = rs.data();
    if (!cur || cur.state !== 'brief' || cur.execToken !== token || num(ps.data()?.runSeq) !== num(cur.gen)) return null;
    if (ac.data()?.status !== 'active' || ac.data()?.role !== 'admin' || pj.data()?.archived === true) return null;
    // 案の型: 無い・作り直し直後（variants:null）のときだけ作る。あれば最初のページの型をそのまま使う
    const st = ss.data(); let style: Doc | undefined = st && st.variants ? st : undefined;
    if (!style) {
      // 型の色（seed）は必ず決めて固定する（P2-3）: brief の brandColor → 案件の accent → 固定の色。2 ページ目以降は、そのページの brief の brandColor でなくこの seed を使う（AC-35）
      const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v.toUpperCase() : null);
      const seed = hex(brief.brandColor) ?? hex(pj.data()?.accent) ?? STUDIO_FALLBACK_SEED;
      const pal = resolvePresentVariantPalettes({ pick: seed, brandColor: seed, siteStyle: null, kind: 'renewal' });
      style = {
        schemaVersion: 1, version: st ? num(st.version) : 1, seed, persona: resolvePresentPersona(brief, null),
        variants: Object.fromEntries(STUDIO_AI_VARIANT_IDS.map((v) => {
          const d = STUDIO_AI_DIRECTIONS[v]; const q = pal?.palettes[STUDIO_STITCH_INDEX[v]];
          return [v, { palette: q ? [q.background, q.text, q.primary, q.onPrimary, q.accent] : [], font: d.font, mood: d.mood, motion: d.motion }];
        })),
        source: { answersSeq: num(basis.answersSeq), siteStyle: 'none' }, createdAt: now, createdBy: cur.by,
      };
      tx.set(metaRef(db, pid, 'style'), style);
    }
    tx.set(briefRef(db, pid, pageKey), { runId, basis: basisNow, brief, siteText: siteText || null, siteStatus, siteTextAt, kids: kidsOut, ...imgFields, createdAt: now });
    const v = Object.fromEntries((cur.variants as string[]).map((n) => [n, { ...obj(obj(cur.v)[n]), status: 'queued', leaseUntil: now + PRESENT_LEASE_MS.variant }]));
    tx.update(rRef, { state: 'variants', execToken: null, leaseUntil: null, v, styleVersion: num(style.version), siteText: siteStatus });
    extendLockInTx(tx, db, pid, runId, pageKey, lk.data(), now);
    return cur.variants as StudioAiVariantId[];
  });
  if (!queued) { log.warn('studio.write.discarded', { event: 'studio.write', pid, runId, stage: 'brief', reason: 'guard' }); await closeRun(deps, pid, runId, 'not-allowed'); return; }
  for (const variant of queued) {
    const vp: StudioAiTaskPayload = { pid, runId, stage: 'variant', variant, attempt: 1 };
    try { if ((await deps.tasks.enqueue(vp)) === 'exists') log.warn('studio.task.exists', { event: 'studio.task', pid, runId, key: await sha256Hex(studioTaskKey(vp)) }); } catch (e) {
      log.error('studio.task.enqueue-failed', { event: 'studio.task', pid, runId, variant, errorCode: errorCodeOf(e) });
      await commit(deps, vp, null, { ok: false, code: 'unavailable' });
    }
  }
}

/* ---------------- variant ---------------- */

/* ---------------- 画像（IMPL_PLAN_STUDIO_IMAGES_PINS U3。取得・再エンコード・保存は images.ts） ---------------- */

interface BriefSiteImage { id: number; sha: string; role: 'logo' | 'photo' | 'illustration'; w: number; h: number; bytes: number }
const isInt0 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isBriefSiteImage = (x: unknown): x is BriefSiteImage => {
  const o = obj(x);
  return isInt0(o.id) && isStudioImageSha(o.sha) && (STUDIO_IMAGE_ROLES as readonly unknown[]).includes(o.role) && isInt0(o.w) && isInt0(o.h) && isInt0(o.bytes);
};
const siteImagesOf = (brief: unknown): BriefSiteImage[] => (Array.isArray(obj(brief).siteImages) ? (obj(brief).siteImages as unknown[]).filter(isBriefSiteImage).slice(0, STUDIO_IMAGE_LIMITS.perRun) : []);
/** 画像を書いてよいか（commit と同じ照合: run が brief/variants・ページが削除中でない・runSeq と lastRunId が一致・purge の lock が無い）。false なら遅れた worker */
function imageWriteGuard(deps: StudioWorkerDeps, pid: string, runId: string, pageKey: string): SaveGuard {
  return {
    refs: [deps.db.doc(studioRunPath(pid, runId)), pageRef(deps.db, pid, pageKey), metaRef(deps.db, pid, 'lock')],
    ok: ([rs, ps, lk]) => {
      const run = rs.data(); const page = ps.data();
      if (!run || !['brief', 'variants'].includes(String(run.state)) || String(run.pageKey) !== pageKey) return false;
      if (!page || page.deleting === true || num(page.runSeq) !== num(run.gen) || page.lastRunId !== runId) return false;
      return lk.data()?.activeRunId !== PURGE_LOCK_ID;
    },
  };
}
const noSiteImages = (status: SiteImageStatus): Doc => ({ siteImages: [], siteImageStatus: status, siteLogo: null });

/** brief 段: 今のサイトの写真を取って保存し、brief に足す項目を返す。例外・保存失敗は「画像なし」（run は続ける） */
async function briefSiteImages(deps: StudioWorkerDeps, pid: string, runId: string, pageKey: string, input: { siteUrl: unknown; path: unknown } | null): Promise<Doc> {
  if (!input) return noSiteImages('none');
  try {
    const r = await fetchStudioSiteImages(input, deps.images!.site, deps.log, { pid, runId });
    if (r.images.length === 0) return noSiteImages(r.status);
    const sv = await saveStudioImages(deps.db, pid, pageKey, r.images, { now: deps.now, log: deps.log, guard: imageWriteGuard(deps, pid, runId, pageKey) }, { pid, runId });
    if (sv.failed > 0) return noSiteImages('failed');
    return { siteImages: r.images.map((i) => ({ id: i.id, sha: i.sha, role: i.role, w: i.w, h: i.h, bytes: i.bytes })), siteImageStatus: r.status, siteLogo: r.logo };
  } catch (e) {
    deps.log.error('studio.images.brief-error', { event: 'studio.images', pid, runId, errorCode: errorCodeOf(e) });
    return noSiteImages('failed');
  }
}

/** 使い回しの run（scope=failed）: 保存済みの目録の画像が今も在るかを getAll で確かめ、無いものは外す */
async function reusedSiteImages(deps: StudioWorkerDeps, pid: string, pageKey: string, stored: Doc): Promise<Doc> {
  const list = siteImagesOf(stored);
  if (list.length === 0) return noSiteImages('none');
  try {
    const snaps = await deps.db.getAll(...list.map((x) => deps.db.doc(studioImagePath(pid, pageKey, x.sha))), { fieldMask: ['createdAt'] });
    const live = list.filter((_x, i) => snaps[i].exists);
    if (live.length !== list.length) deps.log.warn('studio.images.reuse-missing', { event: 'studio.images', pid, expected: list.length, found: live.length });
    if (live.length === 0) return noSiteImages('none');
    const was = stored.siteImageStatus;
    return {
      siteImages: live, siteLogo: live.some((x) => x.role === 'logo') && (stored.siteLogo === 'page' || stored.siteLogo === 'top') ? stored.siteLogo : null,
      siteImageStatus: live.length !== list.length ? 'partial' : was === 'read' || was === 'partial' ? was : 'read',
    };
  } catch (e) {
    deps.log.error('studio.images.reuse-error', { event: 'studio.images', pid, errorCode: errorCodeOf(e) });
    return noSiteImages('failed');
  }
}

interface ImageResult { refs: StudioImageRef[]; status: 'ok' | 'partial' | 'none' | 'error'; notes: string[] }

/**
 * 1 案の HTML を作る。画像の関門が閉じていれば今まで通り（beforeImages=null・画像の項目なし＝同じ HTML）。
 * 開いていれば brief の目録を buildAfterHtml へ渡し、画像は今のサイトの写真（site）だけを入れる（F2: Stitch の画像は使わない）。画像の例外は画像なしの HTML に倒す（imageStatus=error）
 */
async function buildVariantHtml(deps: StudioWorkerDeps, p: StudioAiTaskPayload, variant: StudioAiVariantId, rt: StudioRuntime, brief: unknown, sendBrief: PresentBrief, stitchHtml: string, cfg: Parameters<typeof buildAfterHtml>[1], _pageKey: string): Promise<{ html: string | null; img: ImageResult | null }> {
  const { pid, runId } = p;
  // F2: image2html の出口（ownDesign）は present と同じ options（allowI2h で data-i2h-crop / photo の印を残す）。他の出口は従来どおり
  const opts = () => (rt.ownDesign ? { allowI2h: true, ...(rt.compileAfterCss ? { compileCss: rt.compileAfterCss } : {}) } : presentAfterBuildOptions(STUDIO_STITCH_INDEX[variant], sendBrief, true, rt.compileAfterCss, null));
  if (!imagesOn(deps)) return { html: (await buildAfterHtml(stitchHtml, cfg, null, opts())).html, img: null };
  const site = siteImagesOf(brief);
  try {
    const built = (await buildAfterHtml(stitchHtml, cfg, site.map(({ id, role, w, h, bytes }) => ({ id, role, w, h, bytes })), opts())).html;
    if (built === null) return { html: null, img: null };
    const notes: string[] = [];
    const st = obj(brief).siteImageStatus;
    if (st === 'partial') notes.push('site-partial'); else if (st === 'failed') notes.push('site-failed');
    // F2: Stitch を使わないので、画像は今のサイトの写真（site）だけ。生成 HTML の画像スロットは外部 URL を取らない（stitch=空・raw=null）
    const a = assignStudioImages({ built, raw: null, site, stitch: new Map<string, StudioImageBlob>(), allow: [] });
    return { html: a.html, img: { refs: a.refs, status: a.refs.length === 0 ? 'none' : notes.length > 0 ? 'partial' : 'ok', notes } };
  } catch (e) {
    deps.log.error('studio.images.variant-error', { event: 'studio.images', pid, runId, variant, errorCode: errorCodeOf(e) });
    return { html: (await buildAfterHtml(stitchHtml, cfg, null, opts())).html, img: { refs: [], status: 'error', notes: [] } };
  }
}

/** F2: brief の目録（site の写真）の実体を保存先から読んで、image2html が添付できる形にする。読めない・無いものは飛ばす（画像なしに倒す）。イラストは送らない */
async function loadStudioSiteImages(deps: StudioWorkerDeps, pid: string, pageKey: string, brief: unknown): Promise<PresentSiteImage[]> {
  const list = siteImagesOf(brief).filter((x) => x.role === 'logo' || x.role === 'photo').slice(0, 7);
  if (list.length === 0) return [];
  try {
    const snaps = await deps.db.getAll(...list.map((x) => deps.db.doc(studioImagePath(pid, pageKey, x.sha))));
    const out: PresentSiteImage[] = [];
    snaps.forEach((sn, i) => {
      const x = list[i]; const d = sn.data();
      if (!d || !x || !d.data || (d.mime !== 'image/png' && d.mime !== 'image/jpeg' && d.mime !== 'image/webp')) return;
      out.push({ id: x.id, role: x.role as 'logo' | 'photo', w: x.w, h: x.h, mime: d.mime, bytes: new Uint8Array(d.data as Uint8Array) });
    });
    return out;
  } catch (e) {
    deps.log.warn('studio.images.attach-failed', { event: 'studio.images', pid, errorCode: errorCodeOf(e) });
    return [];
  }
}

/** run が終わったとき: そのページの作業中の画像のうち、6 スロットの images[] と brief の siteImages のどちらにも無く、作成から猶予を過ぎたものを消す（best effort） */
async function gcRunImages(deps: StudioWorkerDeps, pid: string, pageKey: string, runId: string): Promise<void> {
  try {
    const [vs, bs] = await Promise.all([deps.db.collection(`projects/${pid}/${C.pages}/${pageKey}/studioAiVariants`).select('images').get(), briefRef(deps.db, pid, pageKey).get()]);
    const refd = new Set<string>();
    for (const d of vs.docs) for (const x of Array.isArray(d.get('images')) ? (d.get('images') as unknown[]) : []) if (isStudioImageSha(obj(x).sha)) refd.add(String(obj(x).sha));
    for (const x of siteImagesOf(bs.data())) refd.add(x.sha);
    await gcStudioImages(deps.db, pid, pageKey, refd, { now: deps.now, log: deps.log }, { pid, runId });
  } catch (e) { deps.log.warn('studio.images.gc-failed', { event: 'studio.images', pid, runId, errorCode: errorCodeOf(e) }); }
}

type Check = { status: 'ok' | 'failed'; codes: string[]; value: unknown };
type Outcome = { ok: true; html: string; check: Check; img?: ImageResult | null } | { ok: false; code: string };

async function runVariant(p: StudioAiTaskPayload, deps: StudioWorkerDeps): Promise<void> {
  const { db, log } = deps; const { pid, runId } = p; const variant = p.variant as StudioAiVariantId;
  const rRef = db.doc(studioRunPath(pid, runId)); const token = deps.newToken();
  const run = await db.runTransaction(async (tx) => {
    const [rs, lk] = await Promise.all([tx.get(rRef), tx.get(metaRef(db, pid, 'lock'))]);
    const r = rs.data(); const v = obj(obj(r?.v)[variant]);
    if (!r || r.state !== 'variants' || v.status !== 'queued' || v.execToken || num(v.attempt) !== p.attempt) return null;
    tx.update(rRef, { [`v.${variant}.status`]: 'generating', [`v.${variant}.execToken`]: token, [`v.${variant}.leaseUntil`]: deps.now() + PRESENT_LEASE_MS.variant });
    extendLockInTx(tx, db, pid, runId, String(r.pageKey), lk.data(), deps.now());
    return r;
  });
  if (!run) { log.warn('studio.task.skip', { event: 'studio.task', status: 'not-claimed', pid, runId, variant }); return; }
  // 実行権を取った後の例外は、この案を unavailable で確定させる（通常の確定の経路。run が最後の案で終われる）。open の予約は最悪値で計上。確定できなければ lease の片付けが拾う
  try {
    await generateVariant(p, deps, run, token);
  } catch (e) {
    log.error('studio.variant.error', { event: 'studio.variant', pid, runId, variant, errorCode: errorCodeOf(e) });
    await commit(deps, p, token, { ok: false, code: 'unavailable' }).catch((err) => log.error('studio.variant.commit-failed', { event: 'studio.variant', pid, runId, variant, errorCode: errorCodeOf(err) }));
    await ledgerOf(deps, pid).chargeOpen(runId, { taskKey: studioTaskKey(p) }).catch((err) => log.error('studio.variant.charge-failed', { event: 'studio.variant', pid, runId, variant, errorCode: errorCodeOf(err) }));
    throw e;
  }
}

const normName = (x: string): string => x.normalize('NFKC').toLowerCase().trim();
const GENERIC_SITE_NAMES = ['採用サイト', '採用情報', '求人サイト', '求人情報', '公式サイト', 'ホームページ', 'コーポレートサイト', 'サイト', '求人', '採用', 'トップページ'];
const CORP_SUFFIX = /^(株式会社|有限会社|合同会社|合資会社|一般社団法人|一般財団法人|社会福祉法人|医療法人|特定非営利活動法人)|(株式会社|有限会社|合同会社|\(株\)|\(有\))$/g;
/** 「入力に無い」指摘から外す既知の名前（会社名は AI へ送らないため）。過剰に外さない: clientName は 3 字以上、siteName は 4 字以上かつ一般語でないときだけ。法人格を除いた形は残りが 3 字以上のときだけ */
export function knownNameTerms(clientName: unknown, siteName: unknown): string[] {
  const out = new Set<string>();
  const c = typeof clientName === 'string' ? normName(clientName) : '';
  if (c.length >= 3) { out.add(c); const bare = c.replace(CORP_SUFFIX, '').trim(); if (bare !== c && bare.length >= 3) out.add(bare); }
  const sn = typeof siteName === 'string' ? normName(siteName) : '';
  if (sn.length >= 4 && !GENERIC_SITE_NAMES.some((g) => sn === normName(g))) out.add(sn);
  return [...out];
}

async function generateVariant(p: StudioAiTaskPayload, deps: StudioWorkerDeps, run: Doc, token: string): Promise<void> {
  const { db, log } = deps; const { pid, runId } = p; const variant = p.variant as StudioAiVariantId;
  const verdict = await stillAllowed(deps, pid, String(run.by));
  if (verdict !== 'ok') { log.warn('studio.task.denied', { event: 'studio.task', pid, runId, variant, reason: verdict }); await commit(deps, p, token, { ok: false, code: verdict === 'archived' ? 'archived' : 'not-allowed' }); return; }
  const rt = await deps.runtime();
  const pageKey = String(run.pageKey);
  const [bSnap, sSnap] = await Promise.all([briefRef(db, pid, pageKey).get(), metaRef(db, pid, 'style').get()]);
  const brief = bSnap.data()?.brief as PresentBrief | undefined; const sv = obj(obj(sSnap.data()?.variants)[variant]);
  if (!rt || !brief) { await commit(deps, p, token, { ok: false, code: 'unavailable' }); return; }
  // 外へ送る直前のマスク（SO-SEC-12・13）: 保存済みの brief・本文・見出しは信用せず、ここで既知名を伏せる。出所が読めなければ AI を呼ばない（予約もしない）
  const [pjSnap, apSnap] = await Promise.all([db.doc(`projects/${pid}`).get(), db.doc(`projects/${pid}/approvals/requirements-r${num(obj(run.basis).reqRevision)}-approve`).get()]);
  const names = await namesOf(deps, pid, pjSnap, apSnap.data(), { runId, stage: 'variant', variant });
  if (!names) { await commit(deps, p, token, { ok: false, code: NAMES_UNAVAILABLE }); return; }
  const sendBrief = maskBrief(brief, names);
  const taskKey = studioTaskKey(p); const ledger = ledgerOf(deps, pid);
  const reserved: { callKey: string; call: number }[] = []; let dropped = false;
  const dir = STUDIO_AI_DIRECTIONS[variant];
  // 型の主の色: seed（型を作るときに必ず固定）。無い古い型は保存した配色の主の色。ページの brief の brandColor より優先する（AC-35。stitchVariantPalette の pick が先）
  const hexOf = (v: unknown) => (typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v : null);
  const seed = hexOf(sSnap.data()?.seed) ?? (Array.isArray(sv.palette) ? hexOf(sv.palette[2]) : null);
  // F2: image2html は今のサイトのロゴ・写真（最大 7 枚）を添付する（present と同じ。法務 AI-SCOPE: present-image2html を 12-21 ユーザー決定でスタジオにも適用）。画像の関門が開いているときだけ
  const siteImgs = rt.stitch.sendsPhotoImages && imagesOn(deps) ? await loadStudioSiteImages(deps, pid, pageKey, bSnap.data()) : [];
  let st;
  try {
    st = await rt.stitch.generate({
      index: STUDIO_STITCH_INDEX[variant], brief: sendBrief, outlineText: redactForAi(bSnap.data()?.siteText ?? '', 12_000, names), currentSections: ((bSnap.data()?.kids as string[] | undefined) ?? []).map((k) => redactForAi(k, 60, names)),
      siteStyle: { bg: null, text: null, primary: null, accent: null, fontKind: (sv.font as 'sans' | 'serif' | 'rounded') ?? dir.font },
      ...(seed ? { design: { primaryColor: seed, styleNote: null } } : {}),
      // 案3 の Mood の行は型に固定した性格で決める（AC-35。ページの brief の語で変えない）。無い古い型だけ brief から
      ...(isPresentPersona(sSnap.data()?.persona) ? { persona: sSnap.data()?.persona } : {}),
      ...(siteImgs.length > 0 ? { siteImages: siteImgs } : {}),
    }, {
      reserveUnit: async (call) => {
        const r = await reserve(deps, pid, runId, taskKey, `stitch-${call}`, rt.pricing.stitchJpyPerCall(call), rt.pricing.stitchUnitsPerCall());
        if (r.ok) { reserved.push({ callKey: r.callKey, call }); return { ok: true, reused: false }; }
        if (isDrop(r.code)) dropped = true;
        return { ok: false, code: r.code };
      },
    });
  } catch { st = { ok: false as const, code: 'stitch-failed' as const, sent: reserved.length > 0, httpStatus: null, units: 0, durationMs: 0 }; }
  // 外へ出たか: 成功か、送信後の失敗（sent）。reserved.length > 0 は予約した＝このループに入った時点で常に真なので使わない（旧: release が到達不能だった）。
  // 予約したが送る前に失敗した（sent=false）ときは release（予約と Stitch 単位を戻す）。例外で st を作る経路は sent=予約あり（送ったかもしれない＝最悪値）
  const wentOut = st.ok || st.sent;
  for (const { callKey, call } of reserved) {
    if (st.ok) await ledger.settle({ runId, callKey, actualJpy: rt.pricing.stitchJpyPerCall(call) });
    else if (wentOut) await ledger.chargeWorst({ runId, callKey });
    else await ledger.release({ runId, callKey });
  }
  log.info('studio.ai.stitch', { event: 'studio.ai', call: 'stitch', pid, runId, variant, ok: st.ok, code: st.ok ? null : st.code, units: st.units });
  if (!st.ok) { if (!dropped) await commit(deps, p, token, { ok: false, code: st.code }); return; }
  if (st.screen.html === null) { await commit(deps, p, token, { ok: false, code: 'stitch-failed' }); return; }
  let built: string | null = null; let img: ImageResult | null = null;
  try { ({ html: built, img } = await buildVariantHtml(deps, p, variant, rt, bSnap.data(), sendBrief, st.screen.html, st.screen.tailwindConfig ?? null, pageKey)); } catch { built = null; img = null; }
  if (built === null) { await commit(deps, p, token, { ok: false, code: 'build-failed' }); return; }
  // 入力の部品を飾りにしてから検査する（検査は緩めない。12-14）
  const html = neutralizeFormControls(neutralizeLinks(built));
  const codes = checkStudioAiHtml(html);
  if (unsafeAfterHtml(html) || codes.length) { log.warn('studio.html.rejected', { event: 'studio.html', pid, runId, variant, codes }); await commit(deps, p, token, { ok: false, code: 'unsafe-html' }); return; }
  if (Buffer.byteLength(html, 'utf8') > STUDIO_AI_HTML_MAX_BYTES) { await commit(deps, p, token, { ok: false, code: 'too-large' }); return; }
  // Claude チェック（失敗しても案は出す。指摘は画面に出す）
  let check: Check = { status: 'failed', codes: [], value: null };
  const cr = await reserve(deps, pid, runId, taskKey, 'claude-check', rt.pricing.claudeWorstJpy('check'), 0);
  if (cr.ok) {
    const known = redactForAi([String(bSnap.data()?.siteText ?? ''), sendBrief.summary, ...sendBrief.mustKeep, ...sendBrief.sections].join('\n'), Number.POSITIVE_INFINITY, names);
    const c = await rt.claude.check({ brief: sendBrief, visibleText: maskNamesOnly(st.screen.visibleText, names).slice(0, 4_000), knownText: known }).catch(() => ({ ok: false as const, code: 'check-failed' as const, sent: true, httpStatus: null, durationMs: 0 }));
    await closeClaudeReservation(ledger, { runId, callKey: cr.callKey }, c, (m) => rt.pricing.claudeActualJpy(m));
    if (c.ok) {
      // 会社名・サイト名は AI へ送らない（THREAT S-16 / C-07b）。代わりに、AI が「入力に無い」と指摘した項目のうち会社名を含むものだけをここで外す（既知の語。誤指摘）
      const pj = obj(pjSnap.data());
      const nameTerms = knownNameTerms(pj.clientName, pj.siteName);
      const facts = c.value.unknownFacts.filter((f) => { const t = normName(f); return !nameTerms.some((n) => t.includes(n)); });
      if (facts.length !== c.value.unknownFacts.length) log.info('studio.check.known-name', { event: 'studio.check', pid, runId, variant, dropped: c.value.unknownFacts.length - facts.length });
      const value = { ...c.value, unknownFacts: facts };
      check = { status: 'ok', codes: [...(value.reflects === 'partial' ? ['partial'] : []), ...(facts.length ? ['unknown-facts'] : [])], value };
    }
  } else if (isDrop(cr.code)) return;
  await commit(deps, p, token, { ok: true, html, check, img });
}

/** 1 案の確定（TX）。token・runSeq の世代・管理者・archived が合うときだけ書く。最後の案なら run・ページを仕上げて lock を解放 */
async function commit(deps: StudioWorkerDeps, p: StudioAiTaskPayload, token: string | null, o: Outcome): Promise<{ ok: boolean; finished: boolean }> {
  const r = await commitTx(deps, p, token, o);
  // run が終わったときだけ作業中の画像の GC（M-4。画像の関門が開いているときだけ）
  if (r.ok && r.finished && imagesOn(deps)) await gcRunImages(deps, p.pid, r.pageKey, p.runId);
  return { ok: r.ok, finished: r.ok && r.finished };
}

async function commitTx(deps: StudioWorkerDeps, p: StudioAiTaskPayload, token: string | null, o: Outcome): Promise<{ ok: false } | { ok: true; finished: boolean; pageKey: string }> {
  const { db, log } = deps; const { pid, runId } = p; const variant = p.variant as StudioAiVariantId;
  const rRef = db.doc(studioRunPath(pid, runId)); const now = deps.now(); const flagsOk = studioAiEnabled(deps.flags(), pid);
  const done = await db.runTransaction(async (tx) => {
    const run = (await tx.get(rRef)).data();
    if (!run) return { ok: false as const, why: 'no-run' };
    const pk = String(run.pageKey);
    const [ps, ac, pj, lk] = await Promise.all([tx.get(pageRef(db, pid, pk)), tx.get(db.doc(`accounts/${run.by}`)), tx.get(db.doc(`projects/${pid}`)), tx.get(metaRef(db, pid, 'lock'))]);
    const page = ps.data(); const mine = obj(obj(run.v)[variant]);
    if (run.state !== 'variants' || (mine.execToken ?? null) !== token || num(mine.attempt) !== p.attempt) return { ok: false as const, why: 'token' };
    if (!page || num(page.runSeq) !== num(run.gen) || page.lastRunId !== runId) return { ok: false as const, why: 'stale-runSeq' };
    const allowed = flagsOk && ac.data()?.status === 'active' && ac.data()?.role === 'admin' && pj.exists && pj.data()?.archived !== true;
    const out: Outcome = o.ok && !allowed ? { ok: false, code: pj.data()?.archived === true ? 'archived' : 'not-allowed' } : o;
    const pv = obj(obj(page.variants)[variant]);
    let pageVariant: Doc = { ...pv, last: 'failed', errorCode: out.ok ? null : out.code, leaseUntil: null };
    if (out.ok) {
      const slot = pv.cur === 'a' ? 'b' : 'a';
      tx.set(db.doc(`projects/${pid}/${C.pages}/${pk}/studioAiVariants/${variant}-${slot}`), {
        variant, slot, gen: num(run.gen), runId, html: out.html, bytes: Buffer.byteLength(out.html, 'utf8'), htmlSha256: createHash('sha256').update(out.html).digest('hex'),
        checkStatus: out.check.status, checkCodes: out.check.codes, check: out.check.value, basis: run.basis, styleVersion: run.styleVersion ?? null, createdAt: now, createdBy: run.by,
        // 画像の項目は関門が開いているときだけ（閉じていれば今まで通りの文書）。参照の正は HTML。images[] は派生の目録（DATA §3.2）
        ...(out.img ? { images: out.img.refs, imageStatus: out.img.status, imageNotes: out.img.notes } : {}),
      });
      pageVariant = { cur: slot, prev: pv.cur ?? null, curGen: num(run.gen), curSha: createHash('sha256').update(out.html).digest('hex'), prevGen: pv.curGen ?? null, last: 'ready', errorCode: null, checkStatus: out.check.status, leaseUntil: null };
    }
    const vNow = { ...obj(run.v), [variant]: { ...mine, status: out.ok ? 'ready' : 'failed', errorCode: out.ok ? null : out.code, execToken: null, leaseUntil: null } } as Record<string, Doc>;
    const states = (run.variants as string[]).map((n) => String(vNow[n]?.status));
    const finished = states.every((s) => TERMINAL.has(s)); const readyN = states.filter((s) => s === 'ready').length;
    const runState = !finished ? 'variants' : readyN === states.length ? 'ready' : readyN > 0 ? 'partial' : 'failed';
    tx.update(rRef, { [`v.${variant}`]: vNow[variant], ...(finished ? { state: runState, execToken: null, leaseUntil: null, errorCode: readyN > 0 ? null : (Object.values(vNow).map((x) => x.errorCode).find(Boolean) ?? 'failed') } : {}) });
    const pagePatch: Doc = { [`variants.${variant}`]: pageVariant, updatedAt: now };
    if (finished) {
      Object.assign(pagePatch, { status: runState === 'failed' ? (run.prevPageStatus ?? 'failed') : runState, lastRunJpy: num(run.spentJpy) });
      if (readyN > 0 && run.scope === 'all') pagePatch.basis = { ...obj(run.basis), styleVersion: run.styleVersion ?? null, siteText: run.siteText ?? 'none' };
      if (lk.data()?.activeRunId === runId) tx.set(metaRef(db, pid, 'lock'), { activeRunId: null, activePageKey: null, lockUntil: null });
    }
    tx.update(pageRef(db, pid, pk), pagePatch);
    return { ok: true as const, finished, pageKey: pk };
  });
  if (!done.ok) { log.warn('studio.write.discarded', { event: 'studio.write', pid, runId, variant, reason: done.why }); return { ok: false }; }
  return done;
}

/* ---------------- lease 切れの片付け（日次ジョブから）・観測 ---------------- */

/** lease を過ぎた段を failed（lease-expired）にして open の予約を最悪値で計上・全部終われば仕上げて lock を解放。変えたら true */
/** deleting のまま残った run（削除の途中で止まった）: 猶予（deletingAt か createdAt から lockMs）を過ぎたら、open の予約を最悪値で計上してから run 文書を消す（予約は残す。DATA §6.3・§11）。消したら true */
export async function sweepDeletingRun(db: Firestore, pid: string, runId: string, now: number, log: AiLogger): Promise<boolean> {
  const rRef = db.doc(studioRunPath(pid, runId));
  const run = (await rRef.get()).data();
  if (!run || run.state !== 'deleting' || (num(run.deletingAt) || num(run.createdAt)) + STUDIO_CAPS.lockMs >= now) return false;
  await createFirestoreLedger(db, { book: studioBook(pid), logger: log }).chargeOpen(runId);
  await rRef.delete();
  log.warn('studio.delete.swept', { event: 'studio.delete', pid, runId });
  return true;
}

export async function expireStudioRun(db: Firestore, pid: string, runId: string, now: number, log: AiLogger): Promise<boolean> {
  const rRef = db.doc(studioRunPath(pid, runId));
  // open の予約の計上は run・lock・ページの更新と同じ TX で行う（別の段にすると、途中で失敗したとき run だけ終わって予約が open のまま残る。P1-3）。読みは全部先・書きは後
  const keys = await db.runTransaction(async (tx) => {
    const run = (await tx.get(rRef)).data();
    if (!run || !isLive(run.state)) return [] as string[];
    const [lk, ps] = await Promise.all([tx.get(metaRef(db, pid, 'lock')), tx.get(pageRef(db, pid, String(run.pageKey)))]);
    // ページに触るのは、ページの lastRunId がこの run のときだけ（新しい run のページを書き換えない）
    const mine = ps.exists && ps.data()?.lastRunId === runId;
    const release = () => { if (lk.data()?.activeRunId === runId) tx.set(metaRef(db, pid, 'lock'), { activeRunId: null, activePageKey: null, lockUntil: null }); };
    const stageDead = run.state === 'queued' ? num(run.createdAt) + STUDIO_CAPS.lockMs < now : run.state === 'brief' && num(run.leaseUntil) > 0 && num(run.leaseUntil) < now;
    if (stageDead) {
      await chargeOpenInTx(tx, db, runId, {}, studioBook(pid));
      tx.update(rRef, { state: 'failed', errorCode: 'lease-expired', execToken: null, leaseUntil: null });
      release();
      if (mine) tx.update(ps.ref, { status: run.prevPageStatus ?? 'failed' });
      return [''];
    }
    if (run.state !== 'variants') return [];
    const out: string[] = []; const vNow = { ...obj(run.v) } as Record<string, Doc>; const pageWrites: Doc = {};
    for (const n of run.variants as string[]) {
      const v = vNow[n] ?? {};
      if (['queued', 'generating'].includes(String(v.status)) && num(v.leaseUntil) > 0 && num(v.leaseUntil) < now) {
        vNow[n] = { ...v, status: 'failed', errorCode: 'lease-expired', execToken: null, leaseUntil: null };
        out.push(studioTaskKey({ pid, runId, stage: 'variant', variant: n as StudioAiTaskPayload['variant'], attempt: num(v.attempt) }));
        pageWrites[`variants.${n}.last`] = 'failed'; pageWrites[`variants.${n}.errorCode`] = 'lease-expired';
      }
    }
    if (out.length === 0) return out;
    await chargeOpenInTx(tx, db, runId, { taskKeys: out }, studioBook(pid));
    if (mine) tx.update(ps.ref, pageWrites);
    const states = (run.variants as string[]).map((n) => String(vNow[n]?.status));
    const finished = states.every((s) => TERMINAL.has(s)); const readyN = states.filter((s) => s === 'ready').length;
    const state = !finished ? 'variants' : readyN === states.length ? 'ready' : readyN > 0 ? 'partial' : 'failed';
    tx.update(rRef, { v: vNow, ...(finished ? { state, errorCode: readyN > 0 ? null : 'lease-expired' } : {}) });
    // 注: 作業中の画像の GC は commit の経路（gcRunImages）だけ。lease 切れでの終了はここで GC しない（残った分は次の run の commit の GC が消す）
    if (finished) { release(); if (mine) tx.update(ps.ref, { status: state === 'failed' ? (run.prevPageStatus ?? 'failed') : state }); }
    return out;
  });
  if (keys.length === 0) return false;
  log.warn('studio.lease.expired', { event: 'studio.lease', pid, runId, stages: keys.length });
  return true;
}

/** 日次の片付け（purgeAiDraftOutputs の 1 段。DATA §6.3-2）＋ 月の Stitch の観測・前日の円の合計（U7）。失敗はログに残し、ジョブは続ける */
export async function sweepStudioAiRuns(db: Firestore, now: number, log: AiLogger): Promise<{ swept: number }> {
  let swept = 0;
  try {
    const snap = await db.collectionGroup(C.runs).where('state', 'in', [...LIVE, 'deleting']).limit(50).get();
    for (const d of snap.docs) { const pid = d.ref.parent.parent?.id; if (!pid) continue; const hit = d.data().state === 'deleting' ? await sweepDeletingRun(db, pid, d.id, now, log) : await expireStudioRun(db, pid, d.id, now, log); if (hit) swept += 1; }
    log.info('studio.sweep', { event: 'studio.sweep', scanned: snap.size, swept });
  } catch (e) { log.error('studio.sweep.error', { event: 'studio.sweep', errorCode: errorCodeOf(e) }); }
  try {
    const month = presentMonthKey(now);
    const [pu, su] = await Promise.all([db.doc(presentUsagePath(month)).get(), db.doc(studioUsagePath(month)).get()]);
    const total = num(pu.data()?.stitchUnits); const studio = num(su.data()?.stitchUnits);
    const f = { event: 'ai.stitch.monthly', monthKey: month, total, studio, present: Math.max(0, total - studio), ceiling: STUDIO_CAPS.stitchMonthUnits };
    if (total >= STUDIO_CAPS.stitchMonthUnits * 0.8) log.warn('ai.stitch.monthly', f); else log.info('ai.stitch.monthly', f);
    const yesterday = studioDayKey(now - 86_400_000); const jpy = num(obj(su.data()?.jpyByDay)[yesterday]);
    if (jpy > STUDIO_DAY_JPY_ALERT) log.error('studio.cost.daily-exceeded', { event: 'studio.cost.daily-exceeded', dayKey: yesterday, jpy, threshold: STUDIO_DAY_JPY_ALERT });
  } catch (e) { log.error('studio.metrics.error', { event: 'studio.metrics', errorCode: errorCodeOf(e) }); }
  return { swept };
}
