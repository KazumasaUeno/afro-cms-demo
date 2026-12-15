/**
 * ライブ提案の HTML → スクリーンショット（0.67.0。Gemini が作る HTML は画像を持たないので、サーバで描いて PNG にする）。
 * puppeteer-core 26.1.0 + @sparticuz/chromium 158.0.1（Cloud Functions 第 2 世代の Linux 用の Chromium。ユーザー承認の新規依存）。
 * - ヘッドレス Chromium を 1 回の描画ごとに起動して必ず閉じる（worker は concurrency 1・1 タスク 1 案）
 * - **JavaScript は無効**（page.setJavaScriptEnabled(false)）。描くのは安全化済みの HTML だけ（gemini.ts が Tailwind をサーバで先にコンパイルして <style> で入れる）。
 *   AI が作った生のスクリプトは実行しない（--no-sandbox の Chromium で任意 JS を走らせない）
 * - Chromium の環境変数は許可リストだけ（RENDER_ENV_ALLOW。*_API_KEY 等の秘密を継承させない）。起動引数で WebRTC・DNS 先読み・V8 のメモリを絞り、
 *   --disable-web-security は外す。新しいウィンドウ（popup）は開いた瞬間に閉じる
 * - ネットワークはリクエスト単位で遮断: 許可は fonts.googleapis.com・fonts.gstatic.com（https だけ）と data:・about:blank。
 *   それ以外（メタデータサーバ 169.254.169.254・社内 IP・任意の画像）はすべて abort
 * - 全体の締め切り timeoutMs（既定 45 秒）。超えたら Chromium を閉じて 'render-timeout' を投げる
 * - 全ページの PNG。高さは maxHeight（既定 6000 CSS px）で切る。viewport は呼ぶ側が決める（MOBILE 390・それ以外 1280）
 * - 失敗は固定のコードだけを投げる（puppeteer のエラー文・HTML・URL をログ・結果に出さない）
 * - puppeteer / chromium は初回の描画で読む（functions の全関数が同じコードを読み込むため、起動時に読まない。sharp と同じ理由。resize.ts）
 */
import type { AiLogger } from '../ai/log';

export const RENDER_ALLOWED_HOSTS: readonly string[] = Object.freeze(['fonts.googleapis.com', 'fonts.gstatic.com']);
export const RENDER_TIMEOUT_MS = 45_000;
export const RENDER_MAX_HEIGHT_PX = 6000;
/** Chromium に渡す環境変数の許可リスト（秘密を入れない。@sparticuz/chromium の展開・フォントに要るものと、ローカル確認（Windows）用の最小限） */
export const RENDER_ENV_ALLOW: readonly string[] = Object.freeze([
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'LD_LIBRARY_PATH', 'LANG', 'LC_ALL', 'TZ',
  'SystemRoot', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ComSpec', 'PATHEXT',
]);
/** 値の名前が秘密っぽいものは、許可リストに入っていても渡さない（二重の安全弁） */
const SECRET_NAME_RE = /(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)/i;
/** 起動引数（多層防御。JS 無効が本線）。WebRTC・DNS 先読みの遮断と V8 のヒープ上限 */
export const RENDER_HARDENING_ARGS: readonly string[] = Object.freeze([
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-webrtc', '--dns-prefetch-disable', '--js-flags=--max-old-space-size=256',
]);
/** 外す引数（@sparticuz/chromium の既定に入っていても渡さない） */
const DROP_ARG_RE = /^--(?:disable-web-security|allow-running-insecure-content|disable-site-isolation-trials)(?:=|$)/;

/** Chromium へ渡す環境（純関数。テスト用に公開） */
export function renderChildEnv(src: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of RENDER_ENV_ALLOW) {
    const v = src[k];
    if (typeof v === 'string' && !SECRET_NAME_RE.test(k)) out[k] = v;
  }
  return out;
}

function renderArgs(base: string[], extra: string[] | undefined): string[] {
  return [...new Set([...base, ...(extra ?? []), ...RENDER_HARDENING_ARGS])].filter((a) => !DROP_ARG_RE.test(a));
}

export type RenderErrorCode = 'render-timeout' | 'render-launch' | 'render-failed' | 'render-empty';

export class RenderError extends Error {
  constructor(readonly code: RenderErrorCode) {
    super(code);
    this.name = 'RenderError';
  }
}

export interface RenderOptions {
  /** viewport の幅（CSS px。MOBILE 390・DESKTOP 1280） */
  width: number;
  /** 1 より大きいと精細（MOBILE 2）。既定 1 */
  deviceScaleFactor?: number;
  maxHeight?: number;
  /** 呼ぶ側の残り時間。既定 RENDER_TIMEOUT_MS との小さい方 */
  timeoutMs?: number;
}

export interface PresentRenderer {
  render(html: string, opts: RenderOptions): Promise<{ bytes: Uint8Array; mime: 'image/png'; heightPx: number }>;
}

/** リクエストの URL を通してよいか（純関数。テスト用に公開） */
export function renderRequestAllowed(url: string): boolean {
  if (url.startsWith('data:') || url === 'about:blank') return true;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && RENDER_ALLOWED_HOSTS.includes(u.host) && !u.username && !u.password;
}

/** 使う範囲だけの puppeteer-core の型（型定義の巨大な依存を避ける） */
interface PptTarget { opener(): PptTarget | null; page(): Promise<{ close(): Promise<void> } | null> }
interface PptRequest { url(): string; abort(code?: string): Promise<void>; continue(): Promise<void> }
interface PptPage {
  setViewport(v: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  setJavaScriptEnabled(on: boolean): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  on(ev: 'request', fn: (r: PptRequest) => void): void;
  setContent(html: string, o: { waitUntil: string; timeout: number }): Promise<void>;
  evaluate<T>(fn: () => T): Promise<T>;
  screenshot(o: { type: 'png'; clip: { x: number; y: number; width: number; height: number }; captureBeyondViewport: boolean }): Promise<Uint8Array>;
}
interface PptBrowser {
  newPage(): Promise<PptPage>;
  close(): Promise<void>;
  process(): { kill(sig?: string): boolean } | null;
  on(ev: 'targetcreated', fn: (t: PptTarget) => void): void;
}
interface PptModule { launch(o: { args: string[]; executablePath: string; headless: boolean | 'shell'; env: Record<string, string> }): Promise<PptBrowser> }
interface ChromiumModule { args: string[]; executablePath(): Promise<string> }

export interface ChromiumRendererDeps {
  logger?: AiLogger;
  /** テスト・ローカル確認用。無ければ @sparticuz/chromium が展開した実行ファイル */
  executablePath?: string;
  /** 追加の起動引数（ローカル確認用） */
  extraArgs?: string[];
  /** テスト用: Chromium に渡す環境の元（既定 process.env） */
  env?: NodeJS.ProcessEnv;
  /** テスト用: puppeteer-core の差し替え */
  loadPuppeteer?: () => Promise<PptModule>;
}

export function createChromiumRenderer(deps: ChromiumRendererDeps = {}): PresentRenderer {
  return {
    async render(html, opts) {
      const budget = Math.max(1_000, Math.min(opts.timeoutMs ?? RENDER_TIMEOUT_MS, RENDER_TIMEOUT_MS));
      const maxHeight = opts.maxHeight ?? RENDER_MAX_HEIGHT_PX;
      const dsf = opts.deviceScaleFactor ?? 1;
      const started = Date.now();
      const held: { browser: PptBrowser | null } = { browser: null };
      let timer: ReturnType<typeof setTimeout> | undefined;
      let aborted = false;
      const work = async (): Promise<{ bytes: Uint8Array; mime: 'image/png'; heightPx: number }> => {
        let ppt: PptModule;
        let args: string[];
        let exe: string;
        try {
          if (deps.loadPuppeteer) ppt = await deps.loadPuppeteer();
          else {
            const pm = (await import('puppeteer-core')) as unknown as { default?: PptModule } & PptModule;
            ppt = pm.default ?? pm;
          }
          if (deps.executablePath) {
            exe = deps.executablePath;
            args = renderArgs(['--no-sandbox', '--disable-gpu', '--hide-scrollbars'], deps.extraArgs);
          } else {
            const mod = (await import('@sparticuz/chromium')) as unknown as { default?: ChromiumModule } & ChromiumModule;
            const chromium: ChromiumModule = mod.default ?? mod;
            exe = await chromium.executablePath();
            args = renderArgs(chromium.args, deps.extraArgs);
          }
          const launched = await ppt.launch({ args, executablePath: exe, headless: 'shell', env: renderChildEnv(deps.env ?? process.env) });
          if (aborted) {
            // 締め切り後に起動が終わった: 誰も使わないので閉じる
            await launched.close().catch(() => undefined);
            throw new RenderError('render-timeout');
          }
          held.browser = launched;
          // 新しいウィンドウ（window.open 等）は開いた瞬間に閉じる（opener がある target = popup。自分の page は opener が無い）
          launched.on('targetcreated', (t) => {
            try {
              if (!t.opener()) return;
              void t.page().then((p) => p?.close()).catch(() => undefined);
            } catch {
              /* 無視（描画は続ける） */
            }
          });
        } catch (e) {
          throw e instanceof RenderError ? e : new RenderError('render-launch');
        }
        try {
          const page = await (held.browser as PptBrowser).newPage();
          await page.setViewport({ width: opts.width, height: 900, deviceScaleFactor: dsf });
          await page.setJavaScriptEnabled(false);
          await page.setRequestInterception(true);
          page.on('request', (r) => {
            // 許可外は abort（失敗しても描画を続ける。URL はどこにも出さない）
            (renderRequestAllowed(r.url()) ? r.continue() : r.abort('blockedbyclient')).catch(() => undefined);
          });
          const left = () => Math.max(1_000, budget - (Date.now() - started));
          await page.setContent(html, { waitUntil: 'networkidle0', timeout: Math.min(left(), 30_000) });
          // フォントの読み込みを締め切りの中で待つ（日本語の豆腐を避ける。JS 無効でもフォントは読む。待てなければそのまま描く）
          let fontTimer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            page.evaluate(() => document.fonts.ready.then(() => true)),
            new Promise<void>((r) => { fontTimer = setTimeout(r, Math.min(left(), 8_000)); }),
          ]).catch(() => undefined);
          if (fontTimer) clearTimeout(fontTimer);
          const full = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
          const heightPx = Math.max(1, Math.min(Math.ceil(Number(full) || 0), maxHeight));
          const bytes = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: opts.width, height: heightPx }, captureBeyondViewport: true });
          if (!bytes || bytes.length < 8) throw new RenderError('render-empty');
          return { bytes: new Uint8Array(bytes), mime: 'image/png', heightPx };
        } catch (e) {
          if (e instanceof RenderError) throw e;
          throw new RenderError('render-failed');
        }
      };
      const deadline = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new RenderError('render-timeout')), budget);
      });
      try {
        return await Promise.race([work(), deadline]);
      } catch (e) {
        const code = e instanceof RenderError ? e.code : 'render-failed';
        deps.logger?.warn('present render failed', { code, durationMs: Date.now() - started });
        throw e instanceof RenderError ? e : new RenderError('render-failed');
      } finally {
        aborted = true;
        if (timer) clearTimeout(timer);
        const b = held.browser;
        if (b) {
          // 必ず閉じる。close が固まったら子プロセスを kill（Chromium を残さない）
          const closed = await Promise.race([b.close().then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 5_000))]);
          if (!closed) {
            try {
              b.process()?.kill('SIGKILL');
            } catch {
              /* すでに終了 */
            }
          }
        }
      }
    },
  };
}
