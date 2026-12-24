// @ts-nocheck
// VENDORED from afro-cms-demo functions/src/ai/shared/studioRefine.ts @ 8e94c35afafce90b32d36bd75419b03b43b4c61c (pure, no Firebase). Do not edit by hand: re-copy from the source commit.
/**
 * 採用デザインの手直し（HTML 書き出し → 取り込み → お客様の再承認）の共有契約（IMPL_PLAN_STUDIO_HTML_IO U0。REQ_STUDIO_HTML_IO・DATA_STUDIO_HTML_IO・THREAT_STUDIO_HTML_IO）。
 * 純関数・定数・型だけ（React・Firebase を import しない）。画面・デモ・callable が同じ関数を通る（P-2）。
 * 正はこのファイル。functions へは scripts/gen-ai-shared.mjs が写す
 */
import { STUDIO_AI_HTML_MAX_BYTES } from './studioAiSaved.ts';
import { designVersionSource } from './studioDesignVersion.ts';

export const REFINE_SCHEMA_VERSION = 1;

/** 上限・性能の目標（REQ §5.1・§6・§7.2・DATA §2・THREAT SO-SEC-HIO-07） */
export const REFINE_LIMITS = {
  /** 1 ページの手直しの版（cur）の上限。超えたら history-full（段階 1 では戻り道が無い） */
  maxHistory: 50,
  /** 版の番号の上限（common.ts の DESIGN_MAX_REVISION と同じ値。3 案の依頼・旧方式・再承認で共有） */
  maxRevision: 50,
  /** 取り込みの元ファイル（画像を埋め込んだ書き出しを読み戻せる大きさ。画面の B-2） */
  fileBytes: 10 * 1024 * 1024,
  /** 正規化後の HTML（STUDIO_AI_HTML_MAX_BYTES と同じ） */
  htmlBytes: STUDIO_AI_HTML_MAX_BYTES,
  /** 1 案件 10 分に 20 回（取り込み・戻す） */
  rateWindowMs: 10 * 60 * 1000,
  rateMax: 20,
  /** 正規化＋検査の目標時間（最悪形 4 種 × 300KB。HIO-TEST-07） */
  parseTargetMs: 2000,
  /** 残りがこの数以下なら依頼の区画に「あと n 回」を出す（P-19） */
  revisionsLeftWarn: 5,
} as const;

export type RefineMode = 'off' | 'internal' | 'on';
export type RefineOp = 'status' | 'export' | 'import' | 'revert' | 'submit' | 'withdraw' | 'approve' | 'proxyApprove';

/** reason の語彙（REQ §5.1・§7.5・§9A.3・§12.1 ＋ history-full・too-complex・disabled・request-reuse） */
export const REFINE_REASONS = [
  // §5.1
  'not-approved', 'legacy-version', 'base-not-approved', 'refine-pending', 'archived', 'build-locked', 'permission-denied', 'state-moved', 'disabled', 'rate-limited',
  // §7.5（取り込みの検査）
  'shape', 'too-large', 'too-complex', 'not-confirmed', 'unsafe-html', 'no-csp', 'image-new', 'image-missing',
  // §9A.3 / §12.1（再承認）
  'no-changes', 'pages-not-ready', 'checks-unacknowledged', 'sitemap-changed', 'state', 'revision-limit', 'design-refine-pending', 'not-customer-visible',
  // 追加（DATA）
  'history-full', 'request-reuse',
] as const;
export type RefineReason = (typeof REFINE_REASONS)[number];
export const isRefineReason = (v: unknown): v is RefineReason => typeof v === 'string' && (REFINE_REASONS as readonly string[]).includes(v);

/* ---------- 版の番号（DF-1・P-7） ---------- */

const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX64 = /^[0-9a-f]{64}$/;

/** 要約 design.refine が持つ版の番号（無い・壊れていれば 0。status が 'none' でも残る番号） */
export function refineRevisionOf(design: unknown): number {
  const r = isObj(design) ? design.refine : undefined;
  return isObj(r) && isPosInt(r.revision) ? r.revision : 0;
}

/** 次に作る版の番号: max(design.revision, design.refine.revision) + 1。3 つの依頼（新旧 AI・旧方式・再承認）が同じ式を使う。refine が無ければ今と同じ（revision + 1） */
export function nextDesignRevision(design: unknown): number {
  const cur = isObj(design) && typeof design.revision === 'number' && Number.isInteger(design.revision) && design.revision >= 0 ? design.revision : 0;
  return Math.max(cur, refineRevisionOf(design)) + 1;
}

/** 同じ依頼の再送の判定に使う「前に画面が見ていた番号」: max(expectRevision, refine.revision)。再送は curRev === この値 + 1 */
export const expectedRevisionBase = (design: unknown, expectRevision: number): number => Math.max(expectRevision, refineRevisionOf(design));

/** 版の上限の残り（P-19）: 50 - (nextDesignRevision - 1)。0 以下なら新しい版を作れない */
export const refineRevisionsLeft = (design: unknown): number => REFINE_LIMITS.maxRevision - (nextDesignRevision(design) - 1);

/* ---------- 要約 design.refine の形（DATA §3） ---------- */

export interface DesignRefineRequested { status: 'requested'; revision: number; requestedAt: unknown; contentHash: string; changedPages: string[] }
export interface DesignRefineNone { status: 'none'; revision: number }
export type DesignRefine = DesignRefineRequested | DesignRefineNone;
/** 要約 design.refine に置いてよいキー（許可リスト。依頼者の uid・ack・系列の番号・rootRevision を入れない＝SO-SEC-HIO-11） */
export const REFINE_SUMMARY_KEYS = ['status', 'revision', 'requestedAt', 'contentHash', 'changedPages'] as const;

/**
 * 要約の refine の形の検査。許可リストのキーだけを返し（余計なキーは捨てる）、形が違えば null。
 * 無い・undefined・null は null（＝再承認の履歴なし）。status 'none' は revision を持つ（取り下げ・承認の後も番号を残す）
 */
export function designRefineOf(raw: unknown): DesignRefine | null {
  if (!isObj(raw) || !isPosInt(raw.revision)) return null;
  if (raw.status === 'none') return { status: 'none', revision: raw.revision };
  if (raw.status !== 'requested') return null;
  if (typeof raw.contentHash !== 'string' || !HEX64.test(raw.contentHash)) return null;
  if (!Array.isArray(raw.changedPages) || raw.changedPages.length > 60 || raw.changedPages.some((k) => typeof k !== 'string' || k.length === 0 || k.length > 200)) return null;
  return { status: 'requested', revision: raw.revision, requestedAt: raw.requestedAt ?? null, contentHash: raw.contentHash, changedPages: [...(raw.changedPages as string[])] };
}

/** 依頼中の再承認があるか（status が requested のとき。形が壊れていても requested ならば true＝閉じる側へ倒す） */
export const designRefineIsRequested = (design: unknown): boolean => isObj(design) && isObj(design.refine) && design.refine.status === 'requested';

/**
 * 版のピンの状態（DF-7）。今の判定（承認された版 → approved・要約が requested → requested・他は other／current は要約の revision と同じ）に、
 * 再承認の依頼中の版（refine.requested の revision）を requested・current として足す。それ以外は今と同じ結果
 */
export function versionPinStatus(design: unknown, rev: number): { status: 'approved' | 'requested' | 'other'; current: boolean } {
  const d = isObj(design) ? design : {};
  const refine = designRefineOf(d.refine);
  if (refine && refine.status === 'requested' && refine.revision === rev && d.approvedRevision !== rev) return { status: 'requested', current: true };
  return {
    status: d.approvedRevision === rev ? 'approved' : d.status === 'requested' ? 'requested' : 'other',
    current: d.revision === rev,
  };
}

/* ---------- 根の版（C-08） ---------- */

/**
 * 承認版の目録（designVersions/r{approvedRevision} の文書）→ 手直しの系列の根の番号。
 * 3 案から承認された AI 版（kind 無し）はその版の番号、再承認の版（kind 'refine'）は rootRevision。旧方式（テンプレ）・未知の版・未知の kind は legacy-version、番号が壊れていれば not-approved
 */
export function refineRootOf(manifest: unknown): { ok: true; root: number } | { ok: false; reason: 'legacy-version' | 'not-approved' } {
  const src = designVersionSource(manifest);
  if (src !== 'studio-ai') return { ok: false, reason: 'legacy-version' };
  const m = manifest as Record<string, unknown>;
  if (m.kind === undefined) return isPosInt(m.revision) ? { ok: true, root: m.revision } : { ok: false, reason: 'not-approved' };
  if (m.kind !== 'refine') return { ok: false, reason: 'legacy-version' };
  return isPosInt(m.rootRevision) ? { ok: true, root: m.rootRevision } : { ok: false, reason: 'not-approved' };
}

/* ---------- 使える状態と権限（REQ §5.1・§5.2・§9A.3・§9A.7。サーバーが TX の値で判定する純関数） ---------- */

export interface RefinePolicyInput {
  op: RefineOp;
  /** TX で読んだ accounts の役割（caller.role） */
  role: 'admin' | 'developer' | 'client' | 'none' | string;
  /** TX で読んだ accounts.affiliation（トークンの主張を使わない）。'internal' だけが社内 */
  affiliation?: unknown;
  /** developer が案件の担当か（memberUids） */
  assigned?: boolean;
  /** STUDIO_HTML_IO */
  mode: RefineMode;
  /** STUDIO_AI_MODE */
  studioMode: RefineMode;
  archived?: boolean;
  design: { status?: unknown; refine?: unknown };
  /** 承認版の source（designVersionSource）。AI 版以外は legacy-version */
  approvedSource?: 'template' | 'studio-ai' | 'unknown' | null;
  /** build.status。requested / approved は build-locked */
  buildStatus?: unknown;
  /** 系列の根が今の承認の根と同じか（false＝下書きに戻した後の古い系列） */
  baseApproved?: boolean;
  /** 対象ページが承認版の pages[] にあるか（false → permission-denied。存在を区別しない） */
  pageKnown?: boolean;
  /** 画面が見ていた今の手直しと同じか（expectCurSha） */
  expectCurMatches?: boolean;
  historyFull?: boolean;
  rateLimited?: boolean;
  /** submit: 版の上限の残り（refineRevisionsLeft） */
  revisionsLeft?: number;
  /** submit: 承認版と違うページの数・全ページの再検査・ack・サイトマップの前提 */
  changedCount?: number;
  pagesReady?: boolean;
  allAcked?: boolean;
  sitemapSame?: boolean;
  /** approve: 版の customerVisible */
  customerVisible?: boolean;
}
export type RefinePolicyResult = { ok: true } | { ok: false; reason: RefineReason };

const deny = (reason: RefineReason): RefinePolicyResult => ({ ok: false, reason });
const OK: RefinePolicyResult = { ok: true };

/**
 * 判定の順序（固定）: 役割（permission-denied）→ 対象ページ（permission-denied）→ 機能の関門（disabled）→ 状態。
 * - status は誰でも（admin・担当の開発者＝協力会社を含む）呼べ、関門で止まらない（画面が mode を知るため）
 * - 協力会社・担当外・お客様・無効は import / revert / submit / export / withdraw で permission-denied（D-HIO-7）。approve はお客様だけ・proxyApprove は admin だけ
 * - **withdraw だけは関門 off でも通る**（P-21。依頼中の再承認が制作を止め続けないため）。他の op は mode が off、または STUDIO_AI_MODE が off で disabled
 * - export は読むだけの操作: archived・build・依頼中・古い系列でも出せる（承認版が AI 版であること・要約が approved であることだけ要る）
 * - 取り込み・戻す・依頼は「依頼中（refine-pending）」「制作の依頼中・承認済み（build-locked）」「archived」で止まる
 */
export function refinePolicy(i: RefinePolicyInput): RefinePolicyResult {
  const admin = i.role === 'admin';
  const dev = i.role === 'developer' && i.assigned === true;
  const inHouseDev = dev && i.affiliation === 'internal';
  const client = i.role === 'client';
  switch (i.op) {
    case 'status': if (!(admin || dev)) return deny('permission-denied'); break;
    case 'export': case 'import': case 'revert': case 'submit': case 'withdraw': if (!(admin || inHouseDev)) return deny('permission-denied'); break;
    case 'proxyApprove': if (!admin) return deny('permission-denied'); break;
    case 'approve': if (!client) return deny('permission-denied'); break;
    default: return deny('permission-denied');
  }
  if ((i.op === 'export' || i.op === 'import' || i.op === 'revert') && i.pageKnown === false) return deny('permission-denied');
  if (i.op === 'status') return OK;

  const flagsOn = (i.mode === 'internal' || i.mode === 'on') && (i.studioMode === 'internal' || i.studioMode === 'on');
  if (i.op !== 'withdraw' && !flagsOn) return deny('disabled');

  const approved = i.design.status === 'approved';
  const requested = designRefineIsRequested(i.design);

  if (i.op === 'withdraw') return i.archived === true ? deny('archived') : requested ? OK : deny('state');
  if (i.op === 'approve' || i.op === 'proxyApprove') {
    if (i.archived === true) return deny('archived');
    if (!approved || !requested) return deny('state');
    if (i.op === 'approve' && i.customerVisible !== true) return deny('not-customer-visible');
    return OK;
  }

  // export / import / revert / submit: 要約が approved・承認版が AI 版（REQ §5.1 の 1）
  if (!approved) return deny('not-approved');
  if (i.approvedSource !== 'studio-ai') return deny('legacy-version');
  if (i.op === 'export') return OK;

  if (i.archived === true) return deny('archived');
  if (requested) return deny('refine-pending');
  if (i.op !== 'submit' && i.baseApproved === false) return deny('base-not-approved');
  if (i.buildStatus === 'requested' || i.buildStatus === 'approved') return deny('build-locked');

  if (i.op === 'submit') {
    if (typeof i.revisionsLeft === 'number' && i.revisionsLeft <= 0) return deny('revision-limit');
    if (i.changedCount === 0) return deny('no-changes');
    if (i.pagesReady === false) return deny('pages-not-ready');
    if (i.allAcked === false) return deny('checks-unacknowledged');
    if (i.sitemapSame === false) return deny('sitemap-changed');
    return OK;
  }
  // import / revert
  if (i.historyFull === true) return deny('history-full');
  if (i.expectCurMatches === false) return deny('state-moved');
  if (i.rateLimited === true) return deny('rate-limited');
  return OK;
}

/* ---------- 書き出しの印・ファイル名（REQ §8.1。pid・会社名・uid を入れない＝SO-SEC-HIO-16） ---------- */

export const EXPORT_MARK_NAME = 'afro-studio-export';
export const EXPORT_MARK_VERSION = 'v1';
/** head の meta（取り込みの S-2 が黙って消す。属性の順・引用符の種類・大文字小文字に依らず見つける） */
export const EXPORT_MARK_TAG_RE = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*\bname\s*=\s*(?:"afro-studio-export"|'afro-studio-export'|afro-studio-export(?=[\s/>]))(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

export interface ExportMark { rootRevision: number; pageKey: string; k: number; sha: string }
const PAGE_KEY = /^a-[a-z0-9-]{1,40}$/;

/** `<meta name="afro-studio-export" content="v1;r{N};{pageKey};{k};{sha}">`。値が形に合わなければ throw（組み立てる側の誤り） */
export function buildExportMark(m: ExportMark): string {
  if (!isPosInt(m.rootRevision) || !PAGE_KEY.test(m.pageKey) || !Number.isInteger(m.k) || m.k < 0 || !HEX64.test(m.sha)) throw new Error('export mark: invalid');
  return `<meta name="${EXPORT_MARK_NAME}" content="${EXPORT_MARK_VERSION};r${m.rootRevision};${m.pageKey};${m.k};${m.sha}">`;
}

/** 書き出しの印を読む（最初の 1 つ）。無い・形が違えば null。権限の根拠にしない（取り込みの確認ダイアログだけ） */
export function parseExportMark(html: string): ExportMark | null {
  if (typeof html !== 'string') return null;
  const re = new RegExp(EXPORT_MARK_TAG_RE.source, 'i');
  const tag = re.exec(html);
  if (!tag) return null;
  const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
  const v = c ? (c[1] ?? c[2] ?? '') : '';
  const m = /^v1;r(\d{1,6});(a-[a-z0-9-]{1,40});(\d{1,6});([0-9a-f]{64})$/.exec(v);
  if (!m) return null;
  const rootRevision = Number(m[1]);
  return rootRevision >= 1 ? { rootRevision, pageKey: m[2], k: Number(m[3]), sha: m[4] } : null;
}

/** `{ページ名}_手直し{k}_{YYYYMMDD}.html`。使えない文字は `_`・会社名・サイト名は入れない（ページ名だけ。HIO-TEST-16） */
export function refineExportFileName(pageLabel: string, k: number, date: Date): string {
  const label = String(pageLabel ?? '').replace(/[\u0000-\u001F\u007F\\/:*?"<>|\s.]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'page';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${label}_手直し${Math.max(0, Math.trunc(k))}_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}.html`;
}
