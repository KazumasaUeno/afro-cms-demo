/**
 * ライブ営業プレゼンの Stitch 呼び出し（PRESENT_LIVE_PLAN §3・§5・§7・§8 U3。ports.ts StitchGenerator の本物）。
 * SDK なし: MCP JSON-RPC（Streamable HTTP）を fetch で送る（U0 PRESENT_STITCH_SPIKE.md K-1〜K-6 と prototypes/present-stitch-spike/stitch-mcp.mjs の形）。
 *
 * §15（2026-12-01 決定）: 表示は**スクリーンショット画像が主**。画像が取れない案は stitch-failed（step no-screenshot）。HTML は副（PDF・将来用。安全化 + CSP は維持）
 * 1 案 = initialize → create_project → generate_screen_from_text →（画面が無ければ list_screens で回収）→（screenType が DESIGN でなければ 1 回だけ作り直し）
 *   →（HTML・画像の URL がどちらも無いときだけ get_screen。失敗しても致命にしない）→ HTML・画像の取得（画像は {imageMetadata,dataString} の包みを外す）。
 * - live run 2026-12-02（PRESENT_STITCH_SPIKE.md §6 L-1〜L-6）の事実に合わせた
 * - 予算は 1 案 PRESENT_TIMEOUTS.stitchPerVariantMs（取得・待ちを含む）。超えたら ai-timeout
 * - **tools/call を 1 回送る前に必ず hooks.reserveUnit**（AC10。ok でなければ送らずそのコードで終える）
 * - generate は再試行しない（K-4）。接続が切れたら list_screens で回収（案ごとに新しいプロジェクトなので、そのプロジェクトの画面＝この案）
 * - キー（X-Goog-Api-Key）は https かつ host === 'stitch.googleapis.com' のときだけ付ける。リダイレクトは追わない（§7 SEC-H2）
 * - ダウンロードは完全一致の allowlist のホストだけ。素の GET を先に、401/403 のときだけ、かつ host が stitch.googleapis.com のときだけ鍵付きで取り直す
 * - 返す・記録するのは固定コード・HTTP 状態・JSON-RPC の code・所要時間だけ（err.message・本文・URL・キーを出さない。§7 SEC-M6）
 */
import type { AiLogger } from '../ai/log';
import { PRESENT_SIZE_LIMITS, PRESENT_TIMEOUTS, sniffImageMime, type PresentImageMime } from '../ai/shared/presentContract';
import { stitchWorstJpyPerCall, type PresentCostParams } from './cost';
import type { ReserveResult, StitchGenerator, StitchInput, StitchResult, StitchScreen } from './ports';
import { buildStitchPrompt } from './prompts';
import { parseTailwindConfig } from './afterHtml';
import { sanitizeStitchHtml, visibleTextOf } from './stitchHtml';

export const STITCH_HOST = 'stitch.googleapis.com';
export const STITCH_MCP_URL = `https://${STITCH_HOST}/mcp`;
export const MCP_PROTOCOL_VERSION = '2025-06-18';

/**
 * ダウンロードしてよいホスト（完全一致）。
 * [FACT live run 2026-12-02 L-1] htmlCode / screenshot の downloadUrl はどちらも stitch.googleapis.com だけ（素の GET 401・鍵付き 200・application/json）。
 * ほかのホストは足さない。足す場合もそのホストへ**鍵は送らない**（鍵は keyAllowedFor = stitch.googleapis.com だけ）
 */
export const STITCH_DOWNLOAD_HOSTS: readonly string[] = Object.freeze([STITCH_HOST]);

/** 生 HTML の取得の上限（{dataString} の包みを含む。安全化後は variantHtmlBytes で切る） */
export const STITCH_HTML_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024;
/** 1 回の JSON-RPC 応答の上限 */
export const STITCH_RPC_MAX_BYTES = 1024 * 1024;
export const STITCH_POLL_INTERVAL_MS = 15_000;
/**
 * スクリーンショットの復号後の上限（縮小前。これを超える包みは復号しない）。
 * [FACT live run 2026-12-02 L-5] DESKTOP 2560px 幅で復号後 4.6〜8.7 MB・スマホ 780px 幅で 2.4 MB まで。契約の上限 PRESENT_SIZE_LIMITS.imageBytes（4 MiB）とは別。
 * [FACT 本番の 1 回目 2026-12-02] 包みの本文が旧上限（12 MiB → 取得約 16 MiB）を超える縦長の DESKTOP があった → 32 MiB（0.57.1）
 */
export const STITCH_SHOT_DECODED_MAX_BYTES = 32 * 1024 * 1024;
/** スクリーンショットの取得の上限（{imageMetadata,dataString} の包み込み。base64 で 4/3 倍 + JSON の分 ≈ 42.7 MiB） */
export const STITCH_SHOT_DOWNLOAD_MAX_BYTES = Math.ceil(STITCH_SHOT_DECODED_MAX_BYTES / 3) * 4 + 64 * 1024;
/** 縮小に回す残り時間の下限。これ未満なら縮小せず ai-timeout（step resize-budget）にする */
export const STITCH_RESIZE_MIN_REMAINING_MS = 2_000;
/** screenType が DESIGN でないときの作り直しに要る残り時間（generate 1 回の実測 83〜116 秒 + 取得） */
export const STITCH_REGEN_MIN_REMAINING_MS = 120_000;

/** true は https://stitch.googleapis.com/...（完全一致・ポートなし・userinfo なし）だけ */
export function keyAllowedFor(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && u.host === STITCH_HOST && !u.username && !u.password;
}

export function downloadAllowedFor(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && STITCH_DOWNLOAD_HOSTS.includes(u.host) && !u.username && !u.password;
}

type FetchLike = (url: string, init: { method?: string; headers: Record<string, string>; body?: string; redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;

export interface StitchGeneratorDeps {
  /** Secret STITCH_API_KEY の値。ログ・文書・他のホストへ出さない */
  apiKey: string;
  costParams: PresentCostParams;
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  logger?: AiLogger;
  /** テスト用（既定 PRESENT_TIMEOUTS.stitchPerVariantMs / STITCH_POLL_INTERVAL_MS） */
  budgetMs?: number;
  pollIntervalMs?: number;
  /**
   * 復号後 imageBytes を超える画像の縮小（F5。本番は resize.ts の createImageResizer＝sharp 0.35.6。index.ts の resolveLiveAdapters が渡す）。
   * 渡さなければ imageBytes を超える画像は失敗（step screenshot-oversize）。opts.timeoutMs は 1 案の残り時間（縮小の締め切りはこれと自分の上限の小さい方）。
   * 返した画像も magic byte と imageBytes で確かめ直す。失敗・締め切り超えは step screenshot-resize
   */
  resizeImage?: (bytes: Uint8Array, mime: PresentImageMime, opts?: { timeoutMs?: number }) => Promise<{ bytes: Uint8Array; mime: PresentImageMime }>;
}

type FailCode = Extract<StitchResult, { ok: false }>['code'];

/** 内部の失敗（固定コードと状態だけ。message は持たない） */
class StitchStop {
  constructor(
    readonly code: FailCode,
    readonly httpStatus: number | null = null,
    readonly step: string = '',
    readonly rpcCode: number | null = null,
  ) {}
}

const BARE_ID = /^[0-9A-Za-z_-]{1,64}$/;
const bareProjectId = (v: unknown): string | null => {
  const s = String(v ?? '').replace(/^projects\//, '');
  return BARE_ID.test(s) ? s : null;
};

/** 応答の本文を上限つきで読む（超えたら null） */
export async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(len) && len > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > max ? null : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** 応答の本文から id の JSON-RPC メッセージを取る（application/json か text/event-stream） */
export function parseRpcBody(contentType: string | null, text: string, id: number): unknown {
  const msgs: unknown[] = [];
  const push = (j: unknown) => (Array.isArray(j) ? j : [j]).forEach((m) => msgs.push(m));
  if (String(contentType ?? '').toLowerCase().includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        push(JSON.parse(data));
      } catch {
        /* JSON でない event は読み飛ばす */
      }
    }
  } else {
    try {
      push(JSON.parse(text));
    } catch {
      throw new StitchStop('stitch-failed', null, 'rpc-parse');
    }
  }
  const m = msgs.find((x) => typeof x === 'object' && x !== null && (x as { id?: unknown }).id === id) as { error?: { code?: unknown }; result?: unknown } | undefined;
  if (!m) throw new StitchStop('stitch-failed', null, 'rpc-no-id');
  if (m.error) throw new StitchStop('stitch-failed', null, 'rpc-error', typeof m.error.code === 'number' ? m.error.code : null);
  return m.result;
}

/** tools/call の結果 → 物（isError は失敗。ツールのエラー文は持たない） */
export function parseToolResult(result: unknown): Record<string, unknown> {
  const r = result as { isError?: unknown; structuredContent?: unknown; content?: unknown } | null;
  if (!r || typeof r !== 'object') throw new StitchStop('stitch-failed', null, 'tool-empty');
  if (r.isError) throw new StitchStop('stitch-failed', null, 'tool-error');
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent as Record<string, unknown>;
  const texts = Array.isArray(r.content) ? r.content.filter((c) => c?.type === 'text').map((c) => String(c.text ?? '')) : [];
  for (const t of texts) {
    try {
      const j = JSON.parse(t);
      if (j && typeof j === 'object') return j as Record<string, unknown>;
    } catch {
      /* 次へ */
    }
  }
  throw new StitchStop('stitch-failed', null, 'tool-shape');
}

type Screen = Record<string, unknown>;
export function screenFromGenerate(raw: Record<string, unknown>): Screen | null {
  const comps = (raw.outputComponents ?? raw.output_components ?? []) as unknown;
  if (!Array.isArray(comps)) return null;
  for (const c of comps) {
    const screens = (c as { design?: { screens?: unknown } })?.design?.screens;
    if (Array.isArray(screens) && screens.length && typeof screens[0] === 'object' && screens[0]) return screens[0] as Screen;
  }
  return null;
}
export function screenIdOf(s: Screen | null): string | null {
  if (!s) return null;
  if (typeof s.id === 'string' && BARE_ID.test(s.id)) return s.id;
  const m = /\/screens\/([^/]+)$/.exec(String(s.name ?? ''));
  return m && BARE_ID.test(m[1]) ? m[1] : null;
}
const fileUrl = (f: unknown): string | null => {
  const u = (f as { downloadUrl?: unknown } | null)?.downloadUrl;
  return typeof u === 'string' && u.length <= 4_096 ? u : null;
};

/** 鍵付き取得の本文 {"dataString":"<!DOCTYPE html>…"} を外す（SPIKE K-7。包みが無ければそのまま） */
export function unwrapHtml(body: string): string {
  const t = body.trimStart();
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as { dataString?: unknown };
      if (typeof j?.dataString === 'string') return j.dataString;
    } catch {
      /* 生の HTML として扱う */
    }
  }
  return body;
}

/** imageMetadata.mimeType（"png" / "jpeg" / "image/png" など）→ 契約の MIME。分からない値は null */
function metaMime(v: unknown): PresentImageMime | null {
  const t = String(v).toLowerCase().replace(/^image\//, '');
  if (t === 'png') return 'image/png';
  if (t === 'jpeg' || t === 'jpg') return 'image/jpeg';
  if (t === 'webp') return 'image/webp';
  return null;
}

/** 標準と URL-safe の base64（Node の Buffer はどちらも読む。それ以外の文字は拒否） */
const BASE64_RE = /^[A-Za-z0-9+/_-]*={0,2}$/;

export type UnwrapImageResult =
  | { ok: true; bytes: Uint8Array; mime: PresentImageMime }
  | { ok: false; reason: 'wrap-parse' | 'wrap-base64' | 'wrap-oversize' | 'raw-oversize' | 'magic-bytes' | 'mime-mismatch' };

/**
 * 鍵付き取得の画像本文 {"imageMetadata":{"mimeType":"png"},"dataString":"<base64>"} を外す（live run 2026-12-02 L-5。包みが無ければ生の画像として扱う）。
 * 失敗は理由の固定コードだけ（本文は持たない）。imageMetadata.mimeType がある場合は magic byte の判定と一致しなければ拒否する。
 * 復号後（包みが無ければ生の本文）の大きさは maxDecoded で切る（契約 imageBytes との比較は呼ぶ側。縮小をその間に挟むため）
 */
export function unwrapImage(body: Uint8Array, maxDecoded: number = STITCH_SHOT_DECODED_MAX_BYTES): UnwrapImageResult {
  let i = 0;
  while (i < body.length && (body[i] === 0x20 || body[i] === 0x09 || body[i] === 0x0a || body[i] === 0x0d)) i++;
  let bytes = body;
  let declared: unknown = undefined;
  if (body[i] === 0x7b /* "{" */) {
    let j: { dataString?: unknown; imageMetadata?: { mimeType?: unknown } } | null;
    try {
      j = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return { ok: false, reason: 'wrap-parse' };
    }
    if (!j || typeof j !== 'object' || typeof j.dataString !== 'string') return { ok: false, reason: 'wrap-parse' };
    const b64 = j.dataString.replace(/\s+/g, '');
    if (b64.length > Math.ceil(maxDecoded / 3) * 4) return { ok: false, reason: 'wrap-oversize' };
    if (!b64.length || !BASE64_RE.test(b64) || b64.replace(/=+$/, '').length % 4 === 1) return { ok: false, reason: 'wrap-base64' };
    bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    if (bytes.length > maxDecoded) return { ok: false, reason: 'wrap-oversize' };
    declared = j.imageMetadata && typeof j.imageMetadata === 'object' ? j.imageMetadata.mimeType : undefined;
  } else if (body.length > maxDecoded) {
    return { ok: false, reason: 'raw-oversize' };
  }
  const mime = sniffImageMime(bytes);
  if (!mime) return { ok: false, reason: 'magic-bytes' };
  if (declared !== undefined && declared !== null && metaMime(declared) !== mime) return { ok: false, reason: 'mime-mismatch' };
  return { ok: true, bytes, mime };
}

/** brief.device → generate の deviceType（F4。2026-12-02 ユーザー決定: mobile は MOBILE、pc・both は DESKTOP） */
export function stitchDeviceType(device: StitchInput['brief']['device']): 'MOBILE' | 'DESKTOP' {
  return device === 'mobile' ? 'MOBILE' : 'DESKTOP';
}

export function createStitchGenerator(deps: StitchGeneratorDeps): StitchGenerator {
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const budgetMs = deps.budgetMs ?? PRESENT_TIMEOUTS.stitchPerVariantMs;
  const pollMs = deps.pollIntervalMs ?? STITCH_POLL_INTERVAL_MS;
  const key = deps.apiKey;

  /** ヘッダ（鍵は keyAllowedFor のときだけ。ここ以外で鍵を付けない） */
  function headers(url: string, extra: Record<string, string>, withKey: boolean): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (withKey && key && keyAllowedFor(url)) h['X-Goog-Api-Key'] = key;
    return h;
  }

  async function generate(input: StitchInput, hooks: { reserveUnit: (call: number) => Promise<ReserveResult> }): Promise<StitchResult> {
    const started = now();
    const deadline = started + budgetMs;
    let units = 0;
    let callNo = 0;
    let sent = false;
    let sessionId: string | null = null;
    let nextId = 1;

    const remaining = () => deadline - now();
    const signalFor = (cap?: number) => {
      const ms = Math.min(remaining(), cap ?? Number.POSITIVE_INFINITY);
      if (ms <= 0) throw new StitchStop('ai-timeout', null, 'budget');
      return AbortSignal.timeout(ms);
    };

    async function send(url: string, init: Parameters<FetchLike>[1], step: string): Promise<Response> {
      try {
        return await fetchImpl(url, init);
      } catch (e) {
        const n = (e as { name?: unknown } | null)?.name;
        if (n === 'TimeoutError' || n === 'AbortError' || remaining() <= 0) throw new StitchStop('ai-timeout', null, step);
        throw new StitchStop('stitch-failed', null, `${step}-network`);
      }
    }

    async function post(body: unknown, step: string): Promise<Response> {
      if (!keyAllowedFor(STITCH_MCP_URL)) throw new StitchStop('stitch-failed', null, 'config');
      const extra: Record<string, string> = { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' };
      if (sessionId) {
        extra['Mcp-Session-Id'] = sessionId;
        extra['MCP-Protocol-Version'] = MCP_PROTOCOL_VERSION;
      }
      const res = await send(STITCH_MCP_URL, { method: 'POST', headers: headers(STITCH_MCP_URL, extra, true), body: JSON.stringify(body), redirect: 'manual', signal: signalFor() }, step);
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        throw new StitchStop('stitch-failed', res.status, `${step}-redirect`);
      }
      return res;
    }

    async function rpc(method: string, params: unknown, step: string): Promise<unknown> {
      const id = nextId++;
      const res = await post({ jsonrpc: '2.0', id, method, params }, step);
      const sid = res.headers.get('mcp-session-id');
      if (sid && !sessionId && /^[\x21-\x7e]{1,256}$/.test(sid)) sessionId = sid;
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new StitchStop('stitch-failed', res.status, step);
      }
      const buf = await readCapped(res, STITCH_RPC_MAX_BYTES);
      if (!buf) throw new StitchStop('stitch-failed', res.status, `${step}-oversize`);
      return parseRpcBody(res.headers.get('content-type'), new TextDecoder().decode(buf), id);
    }

    async function initialize(): Promise<void> {
      await rpc('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'afro-cms-present', version: '1.0.0' } }, 'initialize');
      const res = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'initialized');
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok && res.status !== 202) throw new StitchStop('stitch-failed', res.status, 'initialized');
    }

    /** tools/call（送る前に必ず予約する） */
    async function tool(name: string, args: Record<string, unknown>, step: string): Promise<Record<string, unknown>> {
      if (remaining() <= 0) throw new StitchStop('ai-timeout', null, 'budget');
      let r: ReserveResult;
      try {
        r = await hooks.reserveUnit(callNo++);
      } catch {
        throw new StitchStop('stitch-failed', null, 'reserve');
      }
      if (!r.ok) throw new StitchStop(r.code, null, 'reserve');
      units++;
      // 予約が通ったら、この呼び出しは外へ出たものとして数える（create_project・list_screens・get_screen も。後で失敗しても戻さない。SEC-LOW3）
      sent = true;
      return parseToolResult(await rpc('tools/call', { name, arguments: args }, step));
    }

    async function download(url: string | null, max: number, step: string): Promise<Uint8Array | null> {
      if (!url || !downloadAllowedFor(url)) {
        deps.logger?.warn('present stitch download skipped', { step, reason: 'host-not-allowlisted' });
        return null;
      }
      const get = async (withKey: boolean) => {
        const res = await send(url, { headers: headers(url, { Accept: '*/*' }, withKey), redirect: 'manual', signal: signalFor() }, step);
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          return { status: res.status, buf: null as Uint8Array | null };
        }
        return { status: res.status, buf: await readCapped(res, max) };
      };
      let r = await get(false);
      if (!r.buf && (r.status === 401 || r.status === 403) && keyAllowedFor(url)) r = await get(true);
      if (!r.buf) deps.logger?.warn('present stitch download failed', { step, httpStatus: r.status });
      return r.buf;
    }

    try {
      await initialize();
      const created = await tool('create_project', { title: `afro-present-${input.deviceType === 'MOBILE' ? 'm' : 'v'}${input.index}` }, 'create_project');
      const projectId = bareProjectId(created.projectId ?? (created.project as Screen | undefined)?.projectId ?? created.name ?? (created.project as Screen | undefined)?.name);
      if (!projectId) throw new StitchStop('stitch-failed', null, 'create_project-shape');

      const prompt = buildStitchPrompt(input);
      const args: Record<string, unknown> = { projectId, prompt };
      // F4（2026-12-02 ユーザー決定）: mobile → MOBILE、pc・both → DESKTOP。
      // K-7 の「DESKTOP は画面なしで返ることがあった」は live run 2026-12-02 の DESKTOP 3 回では再現せず（画面なしで返っても list_screens で回収する）
      // 0.66.0: スマホ案は input.deviceType='MOBILE' で固定（brief.device が both でも）
      args.deviceType = input.deviceType ?? stitchDeviceType(input.brief.device);

      /** generate 1 回 +（画面が無ければ）list_screens で回収。seen の画面（前の生成）は回収の対象にしない */
      const seen = new Set<string>();
      const generateOnce = async (): Promise<{ screen: Screen; screenId: string }> => {
        let got: Screen | null = null;
        try {
          got = screenFromGenerate(await tool('generate_screen_from_text', args, 'generate'));
        } catch (e) {
          // 予約の拒否・予算切れ・HTTP の失敗はそのまま（sent は tool() が決める: 先の create_project が出ていれば true のまま）。接続切れ・形の崩れは回収へ（K-4: 再試行しない）
          if (!(e instanceof StitchStop) || e.step === 'reserve' || e.code === 'ai-timeout' || e.httpStatus !== null) throw e;
        }
        let id = screenIdOf(got);
        if (id && seen.has(id)) id = null;
        while (!id) {
          if (remaining() <= pollMs) throw new StitchStop('ai-timeout', null, 'poll');
          await sleep(pollMs);
          const listed = await tool('list_screens', { projectId }, 'list_screens');
          const screens = Array.isArray(listed.screens) ? (listed.screens as Screen[]) : [];
          // 0.66.2: 回収できないときの切り分け（数と項目名だけ。中身・URL は出さない）
          deps.logger?.info('present stitch list', { index: input.index, count: screens.length, listedKeys: Object.keys(listed).slice(0, 10), screenKeys: screens[0] && typeof screens[0] === 'object' ? Object.keys(screens[0]).slice(0, 15) : [], remainingMs: remaining() });
          got = screens.find((s) => {
            const sid = screenIdOf(s);
            return !!sid && !seen.has(sid);
          }) ?? null;
          id = screenIdOf(got);
        }
        seen.add(id);
        return { screen: got as Screen, screenId: id };
      };

      // F2 [FACT live run 2026-12-02] screenType が "IMAGE"（写真 1 枚・htmlCode なし）の回が 6 回中 2 回 → 同じプロジェクト・同じ指示で 1 回だけ作り直す。
      // 残り時間が STITCH_REGEN_MIN_REMAINING_MS 未満、または作り直しも DESIGN でなければ失敗（step not-design）。作り直しの tools/call も reserveUnit を通る
      let { screen, screenId } = await generateOnce();
      for (let regen = 0; typeof screen.screenType === 'string' && screen.screenType !== 'DESIGN'; regen++) {
        if (regen >= 1 || remaining() < STITCH_REGEN_MIN_REMAINING_MS) throw new StitchStop('stitch-failed', null, 'not-design');
        deps.logger?.warn('present stitch regenerate', { index: input.index, step: 'not-design', screenType: screen.screenType === 'IMAGE' ? 'IMAGE' : 'other', remainingMs: remaining() });
        ({ screen, screenId } = await generateOnce());
      }

      let htmlUrl = fileUrl(screen.htmlCode);
      let shotUrl = fileUrl(screen.screenshot);
      // F3 [FACT live run 2026-12-02] 生成直後の get_screen は 9/9 回 INVALID_ARGUMENT → URL がどちらも無いときだけ呼び、ツールの失敗は致命にしない
      // （予約の拒否・予算切れはそのまま止める。HTML が無いのは構わない: 表示は画像だけ §15）
      if (!htmlUrl && !shotUrl) {
        try {
          const got = await tool('get_screen', { name: `projects/${projectId}/screens/${screenId}`, projectId, screenId }, 'get_screen');
          htmlUrl = fileUrl(got.htmlCode);
          shotUrl = fileUrl(got.screenshot);
        } catch (e) {
          if (!(e instanceof StitchStop) || e.step === 'reserve' || e.code === 'ai-timeout') throw e;
          deps.logger?.warn('present stitch get_screen failed (ignored)', { index: input.index, step: e.step, httpStatus: e.httpStatus, rpcCode: e.rpcCode });
        }
      }

      const htmlBytes = await download(htmlUrl, STITCH_HTML_DOWNLOAD_MAX_BYTES, 'html');
      const rawHtml = htmlBytes ? unwrapHtml(new TextDecoder().decode(htmlBytes)) : null;
      // 0.58.0 L1: inline の tailwind.config は sanitize で消えるので、その前に検査済みのデータだけを取る（生 HTML は外へ出さない）
      let tailwindConfig = null;
      try {
        tailwindConfig = parseTailwindConfig(rawHtml);
      } catch {
        tailwindConfig = null;
      }
      const html = rawHtml ? sanitizeStitchHtml(rawHtml) : null;
      // [FACT live run 2026-12-02 L-1/L-5] screenshot.downloadUrl も stitch.googleapis.com（鍵付きで {imageMetadata,dataString} の JSON）。大きさの指定は無い
      const shotBody = await download(shotUrl, STITCH_SHOT_DOWNLOAD_MAX_BYTES, 'screenshot');
      let shot: { mime: PresentImageMime; bytes: Uint8Array } | null = null;
      if (shotBody) {
        const u = unwrapImage(shotBody);
        if (!u.ok) {
          deps.logger?.warn('present stitch screenshot rejected', { step: 'screenshot', reason: u.reason });
        } else {
          shot = { mime: u.mime, bytes: u.bytes };
          // F5 縮小（resize.ts・sharp）。締め切りは 1 案の残り時間まで。残りが少なすぎれば縮小せず ai-timeout。縮小後も magic byte と MIME を確かめ直す
          if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes && deps.resizeImage) {
            if (remaining() < STITCH_RESIZE_MIN_REMAINING_MS) throw new StitchStop('ai-timeout', null, 'resize-budget');
            let r: { bytes: Uint8Array; mime: PresentImageMime } | null = null;
            try {
              r = await deps.resizeImage(shot.bytes, shot.mime, { timeoutMs: remaining() });
            } catch {
              r = null;
            }
            if (!r || !(r.bytes instanceof Uint8Array) || sniffImageMime(r.bytes) !== r.mime) throw new StitchStop('stitch-failed', null, 'screenshot-resize');
            shot = { mime: r.mime, bytes: r.bytes };
          }
          if (shot.bytes.length > PRESENT_SIZE_LIMITS.imageBytes) {
            // 黙って通さない（契約 imageBytes を超える画像は保存・表示の側で落ちる）
            deps.logger?.warn('present stitch screenshot rejected', { step: 'screenshot-oversize', bytes: shot.bytes.length, limit: PRESENT_SIZE_LIMITS.imageBytes });
            throw new StitchStop('stitch-failed', null, 'screenshot-oversize');
          }
        }
      }
      const screenOut: StitchScreen = {
        html,
        screenshot: shot,
        visibleText: html ? visibleTextOf(html) : rawHtml ? visibleTextOf(rawHtml) : '',
        tailwindConfig,
      };
      // §15 [DECISION] live は画像だけで見せる: スクリーンショット（PNG/JPEG/WebP・magic byte 確認済み・上限内）が無い案は失敗（HTML 表示へ落とさない）
      if (!screenOut.screenshot) throw new StitchStop('stitch-failed', null, 'no-screenshot');
      const durationMs = now() - started;
      deps.logger?.info('present stitch ok', { index: input.index, units, durationMs, htmlBytes: html ? html.length : 0, screenshot: screenOut.screenshot?.mime ?? null });
      return { ok: true, screen: screenOut, units, durationMs };
    } catch (e) {
      const s = e instanceof StitchStop ? e : new StitchStop('stitch-failed', null, 'unexpected');
      const durationMs = now() - started;
      deps.logger?.warn('present stitch failed', { index: input.index, code: s.code, step: s.step, httpStatus: s.httpStatus, rpcCode: s.rpcCode, units, sent, durationMs });
      return { ok: false, code: s.code, sent, httpStatus: s.httpStatus, units, durationMs };
    }
  }

  return {
    generate,
    worstJpyPerCall: () => stitchWorstJpyPerCall(deps.costParams),
  };
}
