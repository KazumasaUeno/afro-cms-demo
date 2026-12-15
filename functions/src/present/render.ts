/**
 * ライブ提案の HTML → スクリーンショット（0.67.0。Gemini が作る HTML は画像を持たないので、サーバで描いて PNG にする）。
 * puppeteer-core 26.1.0 + @sparticuz/chromium 158.0.1（Cloud Functions 第 2 世代の Linux 用の Chromium。ユーザー承認の新規依存）。
 * - ヘッドレス Chromium を 1 回の描画ごとに起動して必ず閉じる（worker は concurrency 1・1 タスク 1 案）
 * - ネットワークはリクエスト単位で遮断: 許可は cdn.tailwindcss.com・fonts.googleapis.com・fonts.gstatic.com（https だけ）と data:・about:blank。
 *   それ以外（メタデータサーバ 169.254.169.254・社内 IP・任意の画像）はすべて abort
 * - 全体の締め切り timeoutMs（既定 45 秒）。超えたら Chromium を閉じて 'render-timeout' を投げる
 * - 全ページの PNG。高さは maxHeight（既定 6000 CSS px）で切る。viewport は呼ぶ側が決める（MOBILE 390・それ以外 1280）
 * - 失敗は固定のコードだけを投げる（puppeteer のエラー文・HTML・URL をログ・結果に出さない）
 * - puppeteer / chromium は初回の描画で読む（functions の全関数が同じコードを読み込むため、起動時に読まない。sharp と同じ理由。resize.ts）
 */
import type { AiLogger } from '../ai/log';

export const RENDER_ALLOWED_HOSTS: readonly string[] = Object.freeze(['cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com']);
export const RENDER_TIMEOUT_MS = 45_000;
export const RENDER_MAX_HEIGHT_PX = 6000;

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
interface PptRequest { url(): string; abort(code?: string): Promise<void>; continue(): Promise<void> }
interface PptPage {
  setViewport(v: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  on(ev: 'request', fn: (r: PptRequest) => void): void;
  setContent(html: string, o: { waitUntil: string; timeout: number }): Promise<void>;
  evaluate<T>(fn: () => T): Promise<T>;
  screenshot(o: { type: 'png'; clip: { x: number; y: number; width: number; height: number }; captureBeyondViewport: boolean }): Promise<Uint8Array>;
}
interface PptBrowser { newPage(): Promise<PptPage>; close(): Promise<void>; process(): { kill(sig?: string): boolean } | null }
interface PptModule { launch(o: { args: string[]; executablePath: string; headless: boolean | 'shell' }): Promise<PptBrowser> }
interface ChromiumModule { args: string[]; executablePath(): Promise<string> }

export interface ChromiumRendererDeps {
  logger?: AiLogger;
  /** テスト・ローカル確認用。無ければ @sparticuz/chromium が展開した実行ファイル */
  executablePath?: string;
  /** 追加の起動引数（ローカル確認用） */
  extraArgs?: string[];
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
            args = ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', ...(deps.extraArgs ?? [])];
          } else {
            const mod = (await import('@sparticuz/chromium')) as unknown as { default?: ChromiumModule } & ChromiumModule;
            const chromium: ChromiumModule = mod.default ?? mod;
            exe = await chromium.executablePath();
            args = [...chromium.args, ...(deps.extraArgs ?? [])];
          }
          const launched = await ppt.launch({ args, executablePath: exe, headless: 'shell' });
          if (aborted) {
            // 締め切り後に起動が終わった: 誰も使わないので閉じる
            await launched.close().catch(() => undefined);
            throw new RenderError('render-timeout');
          }
          held.browser = launched;
        } catch (e) {
          throw e instanceof RenderError ? e : new RenderError('render-launch');
        }
        try {
          const page = await (held.browser as PptBrowser).newPage();
          await page.setViewport({ width: opts.width, height: 900, deviceScaleFactor: dsf });
          await page.setRequestInterception(true);
          page.on('request', (r) => {
            // 許可外は abort（失敗しても描画を続ける。URL はどこにも出さない）
            (renderRequestAllowed(r.url()) ? r.continue() : r.abort('blockedbyclient')).catch(() => undefined);
          });
          const left = () => Math.max(1_000, budget - (Date.now() - started));
          await page.setContent(html, { waitUntil: 'networkidle0', timeout: Math.min(left(), 30_000) });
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
          await Promise.race([b.close().catch(() => undefined), new Promise<void>((r) => setTimeout(r, 5_000))]);
          try {
            b.process()?.kill('SIGKILL');
          } catch {
            /* すでに終了 */
          }
        }
      }
    },
  };
}
