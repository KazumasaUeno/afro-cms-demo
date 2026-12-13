/**
 * デザインスタジオのページごと AI 3 案（段階 1）の画面の純関数（React・Firebase を import しない。単体テストが直接読む）。
 * 正: docs/design/DATA_STUDIO_AI_DESIGN.md §2・§4・§9、REQ_STUDIO_AI_DESIGN.md（AC-03・07〜14・21・33・39・45）。
 * ここの判定は表示の出し分けだけ。権限・上限・前提の照合の正は callable（サーバーの TX）と Firestore Rules
 */
import { STUDIO_AI_VARIANT_IDS, studioDirectionOf, type StudioAiVariantId } from '@/shared/ai/studioAiVariants';
import { STUDIO_CAPS } from '@/shared/ai/studioAiContract';
import { isStudioAiPageKey, studioTargetOn, studioDefaultOn } from '@/shared/ai/studioAiPage';
import { frameAttrs, FRAME_SANDBOX, FRAME_CSP } from '@/features/present/live/presentLiveModel';

/* ---------- 保存された文書（読み取り。DATA §2。知らない項目・欠けた項目は既定で扱う） ---------- */

export type StudioAiPageStatus = 'running' | 'ready' | 'partial' | 'failed';
export type StudioAiVariantLast = 'queued' | 'generating' | 'checking' | 'ready' | 'failed';

export interface StudioAiBasisDoc {
  sitemapRevision: number | null;
  nodeHash: string | null;
  reqRevision: number | null;
  answersSeq: number | null;
  styleVersion: number | null;
  siteText: 'read' | 'none' | 'failed' | null;
}

export interface StudioAiVariantMeta {
  cur: 'a' | 'b' | null;
  prev: 'a' | 'b' | null;
  last: StudioAiVariantLast;
  errorCode: string | null;
  leaseUntil: number | null;
}

export interface StudioAiPageDoc {
  pageKey: string;
  status: StudioAiPageStatus;
  runSeq: number;
  basis: StudioAiBasisDoc;
  variants: Partial<Record<StudioAiVariantId, StudioAiVariantMeta>>;
  lastRunJpy: number | null;
}

export interface StudioAiTargetsDoc { overrides: Record<string, boolean>; seq: number }
export interface StudioAiStyleDoc { version: number }
export interface StudioAiLockDoc { lockUntil: number | null }
/** worker が案と一緒に保存する Claude チェックの結果（REQ §11.8。値は present の PresentCheck と同じ形） */
export interface StudioAiCheckResult { reflects: 'ok' | 'partial'; concerns: string[]; unknownFacts: string[] }
export interface StudioAiVariantDoc {
  variant: StudioAiVariantId; slot: 'a' | 'b'; html: string; bytes: number; htmlSha256: string;
  /** ok＝チェックできた／failed＝できなかった／null＝保存されていない（古い文書）。未実施を成功に見せない */
  checkStatus: 'ok' | 'failed' | null;
  checkCodes: string[];
  check: StudioAiCheckResult | null;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const intOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const slotOrNull = (v: unknown): 'a' | 'b' | null => (v === 'a' || v === 'b' ? v : null);
/** Firestore の Timestamp（toMillis を持つ）か、ms の数値 */
const msOrNull = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const o = obj(v) as { toMillis?: () => number } | null;
  return o && typeof o.toMillis === 'function' ? o.toMillis() : null;
};

const LASTS: readonly StudioAiVariantLast[] = ['queued', 'generating', 'checking', 'ready', 'failed'];

export function parseStudioAiTargets(d: unknown): StudioAiTargetsDoc {
  const o = obj(d);
  const ov: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(obj(o?.overrides) ?? {})) if (isStudioAiPageKey(k) && typeof v === 'boolean') ov[k] = v;
  return { overrides: ov, seq: intOrNull(o?.seq) ?? 0 };
}

export function parseStudioAiStyle(d: unknown): StudioAiStyleDoc | null {
  const v = intOrNull(obj(d)?.version);
  return v === null ? null : { version: v };
}

export function parseStudioAiLock(d: unknown): StudioAiLockDoc {
  return { lockUntil: msOrNull(obj(d)?.lockUntil) };
}

export function parseStudioAiPage(id: string, d: unknown): StudioAiPageDoc | null {
  const o = obj(d);
  if (!o || !isStudioAiPageKey(id)) return null;
  const status = o.status;
  if (status !== 'running' && status !== 'ready' && status !== 'partial' && status !== 'failed') return null;
  const b = obj(o.basis) ?? {};
  const sx = b.siteText;
  const variants: StudioAiPageDoc['variants'] = {};
  const vs = obj(o.variants) ?? {};
  for (const vid of STUDIO_AI_VARIANT_IDS) {
    const v = obj(vs[vid]);
    if (!v) continue;
    variants[vid] = {
      cur: slotOrNull(v.cur), prev: slotOrNull(v.prev),
      last: (LASTS as readonly unknown[]).includes(v.last) ? (v.last as StudioAiVariantLast) : 'failed',
      errorCode: typeof v.errorCode === 'string' ? v.errorCode : null,
      leaseUntil: msOrNull(v.leaseUntil),
    };
  }
  return {
    pageKey: id, status, runSeq: intOrNull(o.runSeq) ?? 0,
    basis: {
      sitemapRevision: intOrNull(b.sitemapRevision), nodeHash: typeof b.nodeHash === 'string' ? b.nodeHash : null,
      reqRevision: intOrNull(b.reqRevision), answersSeq: intOrNull(b.answersSeq), styleVersion: intOrNull(b.styleVersion),
      siteText: sx === 'read' || sx === 'none' || sx === 'failed' ? sx : null,
    },
    variants, lastRunJpy: intOrNull(o.lastRunJpy),
  };
}

/** 案の 1 文書（studioAiVariants/{variant}-{a|b}）。形が違えば null（表示しない） */
export function parseStudioAiVariant(d: unknown): StudioAiVariantDoc | null {
  const o = obj(d);
  if (!o) return null;
  const slot = slotOrNull(o.slot);
  if (!slot || typeof o.html !== 'string' || typeof o.bytes !== 'number' || typeof o.htmlSha256 !== 'string') return null;
  if (!(STUDIO_AI_VARIANT_IDS as readonly unknown[]).includes(o.variant)) return null;
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 20) : []);
  const c = obj(o.check);
  const check: StudioAiCheckResult | null = c ? { reflects: c.reflects === 'ok' ? 'ok' : 'partial', concerns: strs(c.concerns), unknownFacts: strs(c.unknownFacts) } : null;
  return {
    variant: o.variant as StudioAiVariantId, slot, html: o.html, bytes: o.bytes, htmlSha256: o.htmlSha256,
    checkStatus: o.checkStatus === 'ok' ? 'ok' : o.checkStatus === 'failed' ? 'failed' : null, checkCodes: strs(o.checkCodes), check,
  };
}

/* ---------- Claude チェックの指摘（REQ §11.8。社内の画面だけ。お客様には出さない） ---------- */

/** worker が付ける指摘コード → 画面の文言。知らないコードは出さずに汎用の文言へ（コードの文字列をそのまま見せない） */
export const STUDIO_AI_CHECK_CODE_LABEL: Record<string, string> = {
  partial: '要件の反映が一部だけです。内容を確認してください',
  'unknown-facts': '入力に無い内容（数字・制度・連絡先など）が含まれている可能性があります。公開前に事実か確認してください',
};
export const STUDIO_AI_CHECK_TEXT = {
  failed: 'AI チェックができませんでした。内容を目で確認してください',
  notDone: 'AI チェックは行われていません。内容を目で確認してください',
  unknownCode: 'AI が気になる点を見つけました',
  concern: '気になる点：',
  unknownFact: '入力に無い内容：',
  clean: 'AI チェック：指摘なし',
} as const;

export interface StudioAiCheckNote {
  tone: 'ok' | 'warn';
  /** 常に見せる行（要約。コード由来の文言。無ければ件数の見出し） */
  summary: string[];
  /** 折りたたむ個別の指摘（気になる点・入力に無い内容） */
  items: string[];
  /** 折りたたみの見出し（items が空なら null） */
  toggle: string | null;
  /** summary + items（従来の全行） */
  lines: string[];
}

function note(tone: 'ok' | 'warn', summary: string[], items: string[]): StudioAiCheckNote {
  const s = [...new Set(summary)]; const it = [...new Set(items)].filter((x) => !s.includes(x));
  return { tone, summary: s, items: it, toggle: it.length ? studioAiCheckToggle(it) : null, lines: [...s, ...it] };
}
/** 折りたたみの見出し: 「気になる点 N 件・入力に無い内容 M 件を見る」（0 件の側は省く） */
export function studioAiCheckToggle(items: string[]): string {
  const c = items.filter((t) => t.startsWith(STUDIO_AI_CHECK_TEXT.concern)).length;
  const u = items.filter((t) => t.startsWith(STUDIO_AI_CHECK_TEXT.unknownFact)).length;
  const parts = [c ? `気になる点 ${c} 件` : '', u ? `入力に無い内容 ${u} 件` : ''].filter(Boolean);
  return `${parts.length ? parts.join('・') : `指摘 ${items.length} 件`}を見る`;
}

/** 1 案のチェック結果 → 表示する行。失敗・未実施は warn（成功に見せない）。指摘なしだけ ok。要約は常に、個別の指摘は折りたたみ */
export function studioAiCheckNote(v: Pick<StudioAiVariantDoc, 'checkStatus' | 'checkCodes' | 'check'>): StudioAiCheckNote {
  if (v.checkStatus === 'failed') return note('warn', [STUDIO_AI_CHECK_TEXT.failed], []);
  if (v.checkStatus !== 'ok') return note('warn', [STUDIO_AI_CHECK_TEXT.notDone], []);
  const summary = v.checkCodes.map((code) => STUDIO_AI_CHECK_CODE_LABEL[code] ?? STUDIO_AI_CHECK_TEXT.unknownCode);
  const items = [
    ...(v.check?.concerns ?? []).map((t) => `${STUDIO_AI_CHECK_TEXT.concern}${t}`),
    ...(v.check?.unknownFacts ?? []).map((t) => `${STUDIO_AI_CHECK_TEXT.unknownFact}${t}`),
  ];
  return summary.length || items.length ? note('warn', summary, items) : note('ok', [STUDIO_AI_CHECK_TEXT.clean], []);
}

/**
 * 使用量（getStudioAiStatus）を取り直す合図。作成が終わったページ（ready / partial / failed）の runSeq と状態を並べた文字列。
 * 変わったら 1 回だけ取り直す（作成中は含めない。ポーリングしない）
 */
export function studioAiTerminalKey(pages: readonly Pick<StudioAiPageDoc, 'pageKey' | 'runSeq' | 'status'>[]): string {
  return pages.filter((p) => p.status !== 'running').map((p) => `${p.pageKey}:${p.runSeq}:${p.status}`).sort().join(',');
}

/* ---------- ページの状態（none / running / ready / partial / failed ＋ stale の印。AC-11・AC-21） ---------- */

export type StudioAiShownStatus = 'none' | StudioAiPageStatus;

/** 前提の今の値（画面が持っている承認版・回答・案の型から作る） */
export interface StudioAiNowBasis {
  sitemapApproved: boolean;
  nodeHash: string | null;
  reqRevision: number | null;
  answersSeq: number | null;
  styleVersion: number | null;
}

/**
 * 古い（stale）か（DATA §4。保存しない・画面で判定）。ページのラベル・パス・kind・理由・つながり（nodeHash）、要件定義書の承認版、
 * デザイン要件定義の回答、案の型のどれかが変わった、またはサイトマップの承認が外れている。
 * **サイトマップ全体の revision・contentHash の違いだけでは stale にしない**（AC-13: 他のページの変更で stale にならない）。
 * 今の値が分からない（null）項目は比べない（読み込み前に stale と誤表示しない）。生成時に値が無い（null）項目も比べない
 */
export function studioAiStale(basis: StudioAiBasisDoc, now: StudioAiNowBasis): boolean {
  if (!now.sitemapApproved) return true;
  const differs = (a: number | string | null, b: number | string | null) => a !== null && b !== null && a !== b;
  return differs(basis.nodeHash, now.nodeHash) || differs(basis.reqRevision, now.reqRevision)
    || differs(basis.answersSeq, now.answersSeq) || differs(basis.styleVersion, now.styleVersion);
}

/** 実行中のまま lease が切れたら、文書が変わらなくても失敗として出す（AC-21）。lease の時刻は各案の leaseUntil の最大、無ければ案件の lock */
export function studioAiRunExpired(page: StudioAiPageDoc, nowMs: number, lockUntil: number | null): boolean {
  if (page.status !== 'running') return false;
  const leases = STUDIO_AI_VARIANT_IDS
    .map((id) => page.variants[id])
    .filter((v): v is StudioAiVariantMeta => !!v && (v.last === 'queued' || v.last === 'generating' || v.last === 'checking') && v.leaseUntil !== null)
    .map((v) => v.leaseUntil as number);
  const until = leases.length > 0 ? Math.max(...leases) : lockUntil;
  return until !== null && until < nowMs;
}

export interface StudioAiPageState {
  status: StudioAiShownStatus;
  stale: boolean;
  /** lease 切れで失敗として出している */
  expired: boolean;
}

export function studioAiPageState(page: StudioAiPageDoc | null, nowMs: number, lockUntil: number | null, now: StudioAiNowBasis): StudioAiPageState {
  if (!page) return { status: 'none', stale: false, expired: false };
  const expired = studioAiRunExpired(page, nowMs, lockUntil);
  return { status: expired ? 'failed' : page.status, expired, stale: studioAiStale(page.basis, now) };
}

export const STUDIO_AI_STATUS_LABEL: Record<StudioAiShownStatus, string> = {
  none: 'AI 案なし', running: '作成中', ready: '3 案そろっています', partial: '一部の案だけできました', failed: '作れませんでした',
};
export const STUDIO_AI_STALE_LABEL = '前提が変わっています';

export const STUDIO_AI_VARIANT_LAST_LABEL: Record<StudioAiVariantLast, string> = {
  queued: '順番待ち', generating: '作成中', checking: '確認中', ready: 'できました', failed: '作れませんでした',
};

/** 案 id → 画面の名前（方向の固定 mood を添える。案 id はピン・メモの鍵のまま） */
export const STUDIO_AI_VARIANT_NAME: Record<StudioAiVariantId, string> = { minimal: 'ミニマル', creative: 'クリエイティブ', premium: 'プレミアム' };

export function studioAiVariantMood(id: StudioAiVariantId): string {
  return studioDirectionOf(id)?.mood ?? '';
}

/* ---------- 失敗コード → 画面の文言（サーバーの errorCode は短いコード。本文・URL は出さない） ---------- */

const ERROR_TEXT: Record<string, string> = {
  'lease-expired': '時間内に終わりませんでした', 'cap-run': '1 回あたりの費用の上限に達しました', 'cap-stitch-month': '今月の AI デザインの上限に達しました',
  'too-large': '案が大きすぎて保存できませんでした', archived: '案件が保管されたため中止しました', unavailable: '作成を始められませんでした',
  'unsafe-html': '安全の確認を通らなかったため出していません',
};
export function studioAiErrorText(code: string | null): string {
  return (code && ERROR_TEXT[code]) || '作れませんでした。もう一度お試しください';
}

/* ---------- 画面の出し分け ---------- */

export type StudioAiRole = 'admin' | 'developer' | 'client' | string;

/**
 * 印の操作の権限（H3・AC-03）。admin と担当の社内開発者だけが変えられる。協力会社の開発者は見るだけ。お客様・不明な役割は出さない。
 * enabled は getStudioAiStatus の応答（フラグ・許可リスト。画面にフラグを持たせない）。canEditTargets もサーバーの応答で、両方が真のときだけ操作できる
 */
export type StudioAiTargetAccess = 'edit' | 'view' | 'hidden';
export function studioAiTargetAccess(a: {
  role: StudioAiRole; affiliation?: 'internal' | 'partner'; archived: boolean; enabled: boolean; canEditTargets: boolean;
}): StudioAiTargetAccess {
  if (!a.enabled) return 'hidden';
  if (a.role === 'admin') return !a.archived && a.canEditTargets ? 'edit' : 'view';
  if (a.role === 'developer') {
    const inHouse = a.affiliation !== 'partner';
    return inHouse && !a.archived && a.canEditTargets ? 'edit' : 'view';
  }
  return 'hidden';
}

/** 印の変更の送り値: 既定と同じ値は null（既定へ戻す。overrides は既定と違う値だけを持つ。DATA §2.1） */
export function studioAiTargetChange(kind: unknown, pageKey: string, nextOn: boolean): { pageKey: string; on: boolean | null } {
  return { pageKey, on: nextOn === studioDefaultOn(kind) ? null : nextOn };
}

/** saveStudioAiTargets の入力（これだけを送る。サイトマップの文書・版・hash は入らない） */
export function saveTargetsInput(projectId: string, expectSeq: number, changes: { pageKey: string; on: boolean | null }[]) {
  return { projectId, expectSeq, changes };
}

export const STUDIO_AI_TARGET_TEXT = {
  label: 'デザインを作る',
  hintOn: 'このページは、デザインスタジオで AI の 3 案を作る対象です。',
  hintOff: 'このページは、デザインスタジオで AI の 3 案を作りません。',
  hintDefault: '（ページの種類からの初期値）',
  hintChanged: '（初期値から変更）',
  independent: 'この印はサイトマップの承認・版には影響しません。承認後も変えられます。',
  viewOnly: '変えられるのは管理者と社内の担当開発者だけです。',
  archived: '保管された案件では変えられません。',
} as const;

/* ---------- 今月の使用量（AC-29。getStudioAiStatus の monthJpy / stitch。admin だけ値が入る） ---------- */

export interface StudioAiStitchUsage { total: number; studio: number; ceiling: number }
export interface StudioAiUsage { monthJpy: number | null; stitch: StudioAiStitchUsage | null }
/** ok＝通常／warn＝天井の 80% 以上（注意の色）／full＝100% 以上（生成ボタンを無効） */
export type StudioAiStitchLevel = 'ok' | 'warn' | 'full';

const nonNeg = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** getStudioAiStatus の応答から使用量を読む。形が違うものは null（出さない）。天井が無い・不正ならサーバーと共通の定数（STUDIO_CAPS） */
export function parseStudioAiUsage(d: unknown): StudioAiUsage {
  const o = obj(d) ?? {};
  const st = obj(o.stitch);
  const total = st ? nonNeg(st.total) : null;
  const studio = st ? nonNeg(st.studio) : null;
  const c = st ? nonNeg(st.ceiling) : null;
  return {
    monthJpy: nonNeg(o.monthJpy),
    stitch: total !== null && studio !== null ? { total, studio, ceiling: c !== null && c > 0 ? c : STUDIO_CAPS.stitchMonthUnits } : null,
  };
}

/** 80%・100% の判定（整数の比較。total*100 >= ceiling*80） */
export function studioAiStitchLevel(u: StudioAiStitchUsage | null): StudioAiStitchLevel {
  if (!u) return 'ok';
  if (u.total >= u.ceiling) return 'full';
  return u.total * 100 >= u.ceiling * 80 ? 'warn' : 'ok';
}

export interface StudioAiRunButtons {
  /** 「AI でこのページの 3 案を作る」を出す */
  show: boolean;
  disabled: boolean;
  /** 押せない理由（出す・出さない） */
  reason: string | null;
  /** 作り直す（確認ダイアログが要る）か、初回か */
  kind: 'create' | 'recreate';
  /** 失敗した案だけやり直せる（前提が同じ・partial か failed で今の案がある） */
  canRetryFailed: boolean;
  canDelete: boolean;
}

/**
 * 生成・削除ボタン（AC-01・03・06・12・19・20・46）。admin だけ。判定の正はサーバーなので、ここは押せない理由を先に見せるだけ。
 * anyRunning: 案件のどこかのページが実行中（同時 1 ページ。AC-20）
 */
export function studioAiRunButtons(a: {
  role: StudioAiRole; archived: boolean; enabled: boolean; canGenerate: boolean; sitemapApproved: boolean; targetOn: boolean;
  state: StudioAiPageState; anyRunning: boolean; busy: boolean; nodeExists: boolean;
  /** Stitch の今月の使用が天井の 100% 以上（AC-29） */
  stitchFull?: boolean;
}): StudioAiRunButtons {
  const none: StudioAiRunButtons = { show: false, disabled: true, reason: null, kind: 'create', canRetryFailed: false, canDelete: false };
  if (!a.enabled || a.role !== 'admin') return none;
  const has = a.state.status !== 'none';
  const running = a.state.status === 'running';
  const kind = has ? 'recreate' : 'create';
  const canDelete = has && !a.archived && !running;
  let reason: string | null = null;
  if (a.archived) reason = '保管された案件では作れません';
  else if (!a.canGenerate) reason = 'いまは作れません（設定で止まっています）';
  else if (a.stitchFull) reason = STUDIO_AI_TEXT.usageFullReason;
  else if (!a.sitemapApproved) reason = 'サイトマップがお客様に承認されると作れます';
  else if (!a.nodeExists) reason = 'サイトマップにないページは作れません';
  else if (!a.targetOn) reason = 'サイトマップで「デザインを作る」をオンにすると作れます';
  else if (running) reason = 'このページは作成中です';
  else if (a.anyRunning) reason = '他のページを作成中です。終わってから作れます';
  const disabled = reason !== null || a.busy;
  const canRetryFailed = !disabled && !a.state.stale && (a.state.status === 'partial' || a.state.status === 'failed');
  return { show: true, disabled, reason, kind, canRetryFailed, canDelete };
}

/** startStudioAiRun の入力（requestId はクリックごと） */
export function startRunInput(a: {
  projectId: string; pageKey: string; requestId: string; scope: 'all' | 'failed'; sitemapRevision: number; styleVersion: number | null;
}) {
  return {
    projectId: a.projectId, pageKey: a.pageKey, requestId: a.requestId, scope: a.scope,
    expect: { sitemapRevision: a.sitemapRevision, styleVersion: a.styleVersion },
  };
}

/** callable のエラー → 画面の文言（判定順は DATA §9。コードは message か details.reason か code の末尾に載る前提で全部見る） */
const CALL_ERROR_TEXT: [string, string][] = [
  ['feature-disabled', 'この機能はいま使えません'],
  ['permission-denied', 'この操作は管理者だけができます'],
  ['archived', '保管された案件では操作できません'],
  ['sitemap-not-approved', 'サイトマップがお客様に承認されていません'],
  ['page-not-found', 'このページは今のサイトマップにありません'],
  ['page-not-target', 'このページは「デザインを作る」がオフです'],
  ['page-running', 'このページは作成中です'],
  ['project-busy', '他のページを作成中です。終わってからもう一度お試しください'],
  ['basis-changed', '前提が変わっています。「全部作り直す」をお試しください'],
  ['rate-limited', '短時間に作りすぎです。しばらくしてからお試しください'],
  ['cost-params-invalid', '費用の設定が正しくないため作れません'],
  ['conflict', '別の人が先に変更しました。画面を開き直してください'],
  ['nothing-to-retry', 'やり直す案はありません。すべて作成済みです'],
  ['cap-stitch-month', '今月の作成の上限に達しました。来月またはお問い合わせください'],
  ['failed-precondition', 'いまの状態では操作できません。画面を開き直してください'],
];
export function studioAiCallError(e: unknown): string {
  const o = obj(e) ?? {};
  const det = obj(o.details);
  const hay = [o.code, o.message, det?.reason, det?.code].filter((x): x is string => typeof x === 'string').join(' ');
  for (const [code, text] of CALL_ERROR_TEXT) if (hay.includes(code)) return text;
  return '操作できませんでした。接続を確かめてください';
}

/* ---------- ページ一覧（AC-09・AC-11。サイトマップの順・印 on。対象外・サイトマップに無いページは既存の AI 案があるものだけ） ---------- */

export interface StudioAiAfterNode { id: string; data: { label?: unknown; path?: unknown; kind?: unknown } }
export interface StudioAiAfterEdge { source: string; target: string }

export interface StudioAiPageRow {
  pageKey: string;
  label: string;
  path: string;
  kind: string;
  /** on＝印 on（作れる）／off＝対象外（既存の AI 案だけ見られる）／orphan＝サイトマップに無い */
  target: 'on' | 'off' | 'orphan';
}

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** トップから接続をたどる順（深さ優先・接続の並び順）。たどれなかったノードは配列の順で後ろに */
export function studioAiNodeOrder(after: { nodes: readonly StudioAiAfterNode[]; edges: readonly StudioAiAfterEdge[] }): string[] {
  const ids = new Set(after.nodes.map((n) => n.id));
  const hasParent = new Set(after.edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => e.target));
  const roots = after.nodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  // トップ（a-home）を先頭に
  roots.sort((a, b) => (a === 'a-home' ? -1 : b === 'a-home' ? 1 : 0));
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id) || !ids.has(id)) return;
    seen.add(id);
    out.push(id);
    for (const e of after.edges) if (e.source === id) visit(e.target);
  };
  for (const r of roots) visit(r);
  for (const n of after.nodes) visit(n.id);
  return out;
}

export function studioAiPageRows(
  after: { nodes: readonly StudioAiAfterNode[]; edges: readonly StudioAiAfterEdge[] } | null,
  overrides: unknown,
  existingKeys: readonly string[],
): StudioAiPageRow[] {
  const rows: StudioAiPageRow[] = [];
  const inMap = new Set<string>();
  if (after) {
    const byId = new Map(after.nodes.map((n) => [n.id, n] as const));
    for (const id of studioAiNodeOrder(after)) {
      const n = byId.get(id);
      if (!n || !isStudioAiPageKey(id)) continue;
      inMap.add(id);
      const on = studioTargetOn(n.data.kind, id, overrides);
      if (!on && !existingKeys.includes(id)) continue;
      rows.push({ pageKey: id, label: s(n.data.label) || id, path: s(n.data.path), kind: s(n.data.kind), target: on ? 'on' : 'off' });
    }
  }
  for (const k of existingKeys) {
    if (!inMap.has(k) && isStudioAiPageKey(k)) rows.push({ pageKey: k, label: k, path: '', kind: '', target: 'orphan' });
  }
  return rows;
}

/* ---------- 案の表示（T-08 C-08d・e: LiveFrame kind="after" だけ。sandbox は空文字、CSP は PRESENT_AFTER_CSP） ---------- */

/** 案の iframe に付く属性（LiveFrame と同じ frameAttrs）。テストで sandbox="" と CSP を固定する */
export function studioAiFrameAttrs(html: string, title: string) {
  return frameAttrs('after', html, title);
}
export const STUDIO_AI_FRAME_SANDBOX = FRAME_SANDBOX.after;
export const STUDIO_AI_FRAME_CSP = FRAME_CSP.after;

/** 画面側の最後の防御（C-08e）: script を含む HTML は、保存形の検査を通っていても出さない */
export function studioAiHtmlRenderable(html: string): boolean {
  return html.length > 0 && !/<script\b/i.test(html);
}

export const STUDIO_AI_TEXT = {
  sectionTitle: 'AI デザイン案（ページごと）',
  sectionLead: '承認済みサイトマップの「デザインを作る」がオンのページごとに、AI が 3 案（ミニマル・クリエイティブ・プレミアム）を作ります。お客様にはまだ見えません。',
  external: '作成のために、ページの情報と今のサイトの本文（連絡先・URL は除きます）を AI サービス（Anthropic・Stitch）へ送ります。',
  stitchRemains: 'AI サービス（Stitch）側に送った内容は、当社の削除では消えません。',
  noAi: 'まだ AI 案がありません',
  noAiTemplate: '上の今までのデザイン案（テンプレート）はそのまま見られます。',
  create: 'AI でこのページの 3 案を作る',
  recreate: 'AI で作り直す',
  retryFailed: '失敗した案だけやり直す',
  deletePage: 'このページの AI 案を消す',
  resetStyle: '案の型を作り直す',
  running: 'AI が 3 案を作っています。数分かかります。この画面は開いたままでも閉じても構いません。',
  stale: '要件・サイトマップ・回答・案の型のどれかが変わっています。この案は前の前提で作ったものです（自動では作り直しません）。',
  siteTextNone: '今のページを読めなかったため、本文なしで作りました。',
  confirmRecreateTitle: 'AI で作り直しますか？',
  confirmRecreateBody: '新しく 3 案を作ります。できた案から差し替わり、直前の案が前回の案として 1 世代だけ残ります。AI の利用料がかかります。',
  confirmDeleteTitle: 'このページの AI 案を消しますか？',
  confirmDeleteBody: '当社に保存している AI 案・取得した本文・実行の記録を消します。使用額の記録は残ります。',
  confirmResetTitle: '案の型を作り直しますか？',
  confirmResetBody: '次に作るときに、色・書体・雰囲気の型を作り直します。いまある全ページの AI 案は「前提が変わっています」の表示になります。',
  variantNone: 'この案はまだありません',
  invalidVariant: 'この案は安全の確認を通らなかったため表示しません',
  prevNote: '前回の案を表示しています',
  offTarget: '対象外（「デザインを作る」がオフ）。作った案は見られます',
  orphan: 'サイトマップにないページ',
  usageTitle: 'この案件の今月の AI 使用額',
  usageJpy: (n: number) => `${n.toLocaleString('ja-JP')} 円（予約中を含む）`,
  usageStitch: (total: number, ceiling: number, studio: number) => `今月の Stitch 使用 ${total} / ${ceiling}（うちスタジオ ${studio}）`,
  usageWarn: 'Stitch の今月の上限に近づいています。',
  usageFullReason: 'Stitch の今月の上限に達したため作れません。来月またはお問い合わせください',
  purgeButton: 'この案件の AI デザイン案をすべて削除',
  confirmPurgeTitle: 'この案件の AI デザイン案をすべて削除しますか？',
  confirmPurgeBody: 'この案件の AI 案・印・案の型・取得した本文・実行の記録をすべて消します。元に戻せません。使用額の記録は残ります。案件の削除や契約終了のときに使います。',
  purgeInputLabel: '確認のため、案件の ID を入力してください',
  purgeInputHelp: (pid: string) => `「${pid}」と入力すると削除できます`,
} as const;

/** 「案件の AI 案をすべて削除」を出す人（管理者だけ。サーバーも管理者だけ。アーカイブ済みの案件でも出す＝削除はむしろその後に行う） */
export const studioAiCanPurge = (role: string): boolean => role === 'admin';

/** 削除の確認: 入力が案件の ID と（前後の空白を除いて）完全に一致したときだけ実行できる（サーバーも confirm === projectId を要求する） */
export const studioAiPurgeConfirmOk = (typed: string, projectId: string): boolean => projectId.length > 0 && typed.trim() === projectId;
