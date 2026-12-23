// U3e render: Renderer port + Chromium adapter (puppeteer-core 26.1.0 + @sparticuz/chromium 158.0.1 loader; the Chromium binary comes from the Lambda layer).
// 1:1 port of functions/src/present/render.ts: JS off, request interception (renderRequestAllowed), child env allow-list, popups closed, kill on timeout, max height, PNG.
// Failures throw a fixed code only (no puppeteer text / HTML / URL in logs or results).
import { policyFromEnv, renderArgs, renderChildEnv, renderRequestAllowed } from './policy.ts';
import type { RenderPolicy } from './policy.ts';

// evaluated inside Chromium (page.evaluate); the backend tsconfig has no DOM lib
declare const document: { fonts: { ready: Promise<unknown> }; documentElement: { scrollHeight: number }; body: { scrollHeight: number } | null };

export const RENDER_TIMEOUT_MS = 45_000;
export const RENDER_MAX_HEIGHT_PX = 6000;
export type RenderErrorCode = 'render-timeout' | 'render-launch' | 'render-failed' | 'render-empty';
export class RenderError extends Error {
  code: RenderErrorCode;
  constructor(code: RenderErrorCode) { super(code); this.name = 'RenderError'; this.code = code; }
}
export interface RenderOptions { width: number; deviceScaleFactor?: number; maxHeight?: number; timeoutMs?: number }
export interface Renderer { render(html: string, opts: RenderOptions): Promise<{ bytes: Uint8Array; mime: 'image/png'; heightPx: number }> }

interface PptTarget { opener(): PptTarget | null; page(): Promise<{ close(): Promise<void> } | null> }
interface PptRequest { url(): string; abort(code?: string): Promise<void>; continue(): Promise<void> }
export interface PptPage {
  setViewport(v: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  setJavaScriptEnabled(on: boolean): Promise<void>;
  setRequestInterception(on: boolean): Promise<void>;
  on(ev: 'request', fn: (r: PptRequest) => void): void;
  setContent(html: string, o: { waitUntil: string; timeout: number }): Promise<void>;
  evaluate<T>(fn: () => T): Promise<T>;
  screenshot(o: { type: 'png'; clip: { x: number; y: number; width: number; height: number }; captureBeyondViewport: boolean }): Promise<Uint8Array>;
}
export interface PptBrowser { newPage(): Promise<PptPage>; close(): Promise<void>; process(): { kill(sig?: string): boolean } | null; on(ev: 'targetcreated', fn: (t: PptTarget) => void): void }
export interface PptModule { launch(o: { args: string[]; executablePath: string; headless: boolean | 'shell'; env: Record<string, string> }): Promise<PptBrowser> }
interface ChromiumModule { args: string[]; executablePath(): Promise<string> }

export interface ChromiumRendererDeps {
  logger?: { warn(msg: string, f?: Record<string, unknown>): void };
  env?: Record<string, string | undefined>;
  policy?: RenderPolicy;
  loadPuppeteer?: () => Promise<PptModule>;
  loadChromium?: () => Promise<ChromiumModule>;
}
/** Lambda: layer content lives at /opt/nodejs/node_modules (ESM import does not use NODE_PATH; spike 2026-12-24). */
const LAYER = '/opt/nodejs/node_modules/@sparticuz/chromium/build/index.js';
async function defaultChromium(): Promise<ChromiumModule> {
  let m: { default?: ChromiumModule } & Partial<ChromiumModule>;
  try { m = (await import('@sparticuz/chromium')) as typeof m; } catch { m = (await import(/* @vite-ignore */ LAYER)) as typeof m; }
  return (m.default ?? m) as ChromiumModule;
}
async function defaultPuppeteer(): Promise<PptModule> {
  const m = (await import('puppeteer-core')) as unknown as { default?: PptModule } & PptModule;
  return m.default ?? m;
}

export function createChromiumRenderer(deps: ChromiumRendererDeps = {}): Renderer {
  const env = deps.env ?? process.env;
  const policy = deps.policy ?? policyFromEnv(env);
  return {
    async render(html, opts) {
      const budget = Math.max(1_000, Math.min(opts.timeoutMs ?? RENDER_TIMEOUT_MS, RENDER_TIMEOUT_MS));
      const maxHeight = Math.min(opts.maxHeight ?? RENDER_MAX_HEIGHT_PX, RENDER_MAX_HEIGHT_PX);
      const dsf = opts.deviceScaleFactor ?? 1;
      const started = Date.now();
      const held: { browser: PptBrowser | null } = { browser: null };
      let timer: ReturnType<typeof setTimeout> | undefined;
      let aborted = false;
      const work = async (): Promise<{ bytes: Uint8Array; mime: 'image/png'; heightPx: number }> => {
        try {
          const ppt = await (deps.loadPuppeteer ?? defaultPuppeteer)();
          const chromium = await (deps.loadChromium ?? defaultChromium)();
          const exe = await chromium.executablePath();
          const launched = await ppt.launch({ args: renderArgs(chromium.args), executablePath: exe, headless: 'shell', env: renderChildEnv(env) });
          if (aborted) { await launched.close().catch(() => undefined); throw new RenderError('render-timeout'); }
          held.browser = launched;
          launched.on('targetcreated', (t) => { try { if (t.opener()) void t.page().then((p) => p?.close()).catch(() => undefined); } catch { /* keep rendering */ } });
        } catch (e) { throw e instanceof RenderError ? e : new RenderError('render-launch'); }
        try {
          const page = await (held.browser as PptBrowser).newPage();
          await page.setViewport({ width: opts.width, height: 900, deviceScaleFactor: dsf });
          await page.setJavaScriptEnabled(false);
          await page.setRequestInterception(true);
          page.on('request', (r) => { (renderRequestAllowed(r.url(), policy) ? r.continue() : r.abort('blockedbyclient')).catch(() => undefined); });
          const left = (): number => Math.max(1_000, budget - (Date.now() - started));
          await page.setContent(html, { waitUntil: 'networkidle0', timeout: Math.min(left(), 30_000) });
          let fontTimer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([page.evaluate(() => document.fonts.ready.then(() => true)), new Promise<void>((r) => { fontTimer = setTimeout(r, Math.min(left(), 8_000)); })]).catch(() => undefined);
          if (fontTimer) clearTimeout(fontTimer);
          const full = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
          const heightPx = Math.max(1, Math.min(Math.ceil(Number(full) || 0), maxHeight));
          const bytes = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: opts.width, height: heightPx }, captureBeyondViewport: true });
          if (!bytes || bytes.length < 8) throw new RenderError('render-empty');
          return { bytes: new Uint8Array(bytes), mime: 'image/png', heightPx };
        } catch (e) { throw e instanceof RenderError ? e : new RenderError('render-failed'); }
      };
      const deadline = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new RenderError('render-timeout')), budget); });
      try {
        return await Promise.race([work(), deadline]);
      } catch (e) {
        const err = e instanceof RenderError ? e : new RenderError('render-failed');
        deps.logger?.warn('render failed', { code: err.code, durationMs: Date.now() - started });
        throw err;
      } finally {
        aborted = true;
        if (timer) clearTimeout(timer);
        const b = held.browser;
        if (b) {
          const closed = await Promise.race([b.close().then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 5_000))]);
          if (!closed) { try { b.process()?.kill('SIGKILL'); } catch { /* already gone */ } }
        }
      }
    },
  };
}
