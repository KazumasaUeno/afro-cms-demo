/**
 * ライブ提案の通信口の見本実装（メモリの中だけ。外部へ送らない・費用なし）。
 * 使い道: U5 の callable ができる前の画面の開発（dev サーバーで VITE_PRESENT_UI_MOCK=1）と単体テスト。
 * 本番の mock（PRESENT_AI_MODE=mock）はサーバ側（U5 mock.ts）で、画面は presentApi.ts のまま。
 * 架空のサイト・架空の文言だけ（実在の会社・個人のデータを入れない。§9）
 */
import {
  PRESENT_VARIANT_INDEXES,
  isPresentId,
  presentMonthKey,
  validateAnswers,
  type PresentErrorCode,
  type PresentUsageDoc,
  type PresentVariantDoc,
  type PresentVariantIndex,
} from '@/shared/ai/presentContract';
import type { PresentLivePort, PresentRunView } from './presentPort';

export interface MockOptions {
  /** 時間を進める（テストは即時。既定は setTimeout） */
  schedule?: (fn: () => void, ms: number) => void;
  now?: () => number;
  /** 初回に失敗させる案（「残りを作り直す」の確認用） */
  failOnce?: PresentVariantIndex[];
  uid?: string;
}

/** HttpsError と同じ形（details.code）で投げる */
function fail(code: PresentErrorCode): never {
  throw Object.assign(new Error(code), { code: `functions/failed-precondition`, details: { code } });
}

const MOCK_BEFORE = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>さくら歯科（架空）</title>
<style>body{font-family:sans-serif;margin:0;color:#333;background:#f4f4f4}header{background:#2b5d8a;color:#fff;padding:12px 16px}main{padding:16px}.box{background:#fff;border:1px solid #ccc;padding:12px;margin-bottom:12px}</style></head>
<body><header>さくら歯科クリニック（架空のサイト）</header><main><div class="box"><h1>診療のご案内</h1><p>月〜土 9:00-18:00</p></div><div class="box"><h2>お知らせ</h2><p>年末年始の休診について</p></div></main></body></html>`;

const variantHtml = (i: number, tone: string): string => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>案${i + 1}</title>
<style>body{margin:0;font-family:sans-serif;color:#1f2937}.hero{padding:40px 24px;background:${tone};color:#fff}.hero h1{margin:0 0 8px;font-size:28px}.cta{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:999px;background:#fff;color:${tone};font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:24px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px}</style></head>
<body><section class="hero"><h1>やさしい歯科医療を、毎日の近くに。</h1><p>架空のデザイン案 ${i + 1}</p><a class="cta">Web予約</a></section>
<div class="grid"><div class="card">診療案内</div><div class="card">はじめての方へ</div><div class="card">アクセス</div></div></body></html>`;

const TONES = ['#2563eb', '#0f766e', '#9d174d'];

/** 見本のスクリーンショット（TONES の色で塗った 16×12 の PNG。§15: 画面は画像だけで案を出す） */
const MOCK_SHOTS = [
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAFUlEQVR4nGNQTX5NEmIY1TCqATsCAA39FlAtr6r7AAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAFUlEQVR4nGPgL8sjCTGMahjVgB0BABTLtkEe0YFUAAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAFUlEQVR4nGOYK+5LEmIY1TCqATsCAKe/wMFjSxQMAAAAAElFTkSuQmCC',
];
const mockShot = (i: number): Uint8Array => Uint8Array.from(atob(MOCK_SHOTS[i]), (ch) => ch.charCodeAt(0));

export function createMockPresentPort(opt: MockOptions = {}): PresentLivePort {
  const schedule = opt.schedule ?? ((fn: () => void, ms: number) => void setTimeout(fn, ms));
  const now = opt.now ?? (() => Date.now());
  const uid = opt.uid ?? 'mock-admin';
  const failOnce = new Set(opt.failOnce ?? []);
  const runs = new Map<string, PresentRunView>();
  const variants = new Map<string, PresentVariantDoc[]>();
  const byRequest = new Map<string, string>();
  const runSubs = new Map<string, Set<(r: PresentRunView | null) => void>>();
  const varSubs = new Map<string, Set<(v: PresentVariantDoc[]) => void>>();
  const usageSubs = new Set<(u: PresentUsageDoc | null) => void>();
  let usage: PresentUsageDoc = { spentJpy: 0, reservedJpy: 0, stitchUnits: 0, runs: 0, byDay: {}, startsByUidHour: {} };
  let seq = 0;

  const emitRun = (id: string) => runSubs.get(id)?.forEach((f) => f(runs.get(id) ?? null));
  const emitVars = (id: string) => varSubs.get(id)?.forEach((f) => f([...(variants.get(id) ?? [])]));
  const emitUsage = () => usageSubs.forEach((f) => f({ ...usage }));
  const patch = (id: string, p: Partial<PresentRunView>) => {
    const r = runs.get(id);
    if (!r || r.state === 'deleting') return;
    runs.set(id, { ...r, ...p });
    emitRun(id);
  };
  const spend = (id: string, jpy: number) => {
    const r = runs.get(id);
    if (!r) return;
    patch(id, { spentJpy: r.spentJpy + jpy });
    usage = { ...usage, spentJpy: usage.spentJpy + jpy };
    emitUsage();
  };
  const setVariant = (id: string, v: PresentVariantDoc) => {
    if (!runs.has(id)) return;
    const list = (variants.get(id) ?? []).filter((x) => x.index !== v.index);
    variants.set(id, [...list, v].sort((a, b) => a.index - b.index));
    emitVars(id);
  };

  const runVariant = (id: string, i: PresentVariantIndex, attempt: number) => {
    const base: PresentVariantDoc = {
      by: uid, expireAt: now() + 48 * 3600_000, index: i, status: 'generating', attempt, errorCode: null, execToken: null, leaseUntil: null,
      html: null, checkStatus: 'pending', check: null, screenshot: null,
    };
    setVariant(id, base);
    schedule(() => {
      if (failOnce.has(i) && attempt === 0) {
        setVariant(id, { ...base, status: 'failed', errorCode: 'stitch-failed' });
        settle(id);
        return;
      }
      spend(id, 50);
      setVariant(id, { ...base, status: 'checking', html: variantHtml(i, TONES[i]) });
      schedule(() => {
        spend(id, 6);
        setVariant(id, {
          ...base, status: 'ready', html: variantHtml(i, TONES[i]), checkStatus: 'ok', screenshot: { mime: 'image/png', bytes: mockShot(i).length, chunks: 1 },
          check: { reflects: i === 1 ? 'partial' : 'ok', concerns: i === 1 ? ['予約ボタンが画面の下の方にあります'] : [], unknownFacts: i === 2 ? ['「創業30年」は入力にありません'] : [] },
        });
        settle(id);
      }, 400);
    }, 600 + i * 300);
  };

  const settle = (id: string) => {
    const list = variants.get(id) ?? [];
    if (list.length < PRESENT_VARIANT_INDEXES.length || list.some((v) => v.status !== 'ready' && v.status !== 'failed')) return;
    if (list.every((v) => v.status === 'failed')) patch(id, { state: 'failed', stage: 'variants', errorCode: 'stitch-failed' });
    else patch(id, { state: 'ready', errorCode: null });
  };

  const own = (runId: string): PresentRunView => {
    const r = runs.get(runId);
    if (!r) fail('not-found');
    if (r.state === 'deleting') fail('deleting');
    return r;
  };

  return {
    async start({ requestId, url }) {
      if (!isPresentId(requestId)) fail('bad-request');
      const prev = byRequest.get(requestId);
      if (prev) return { runId: prev, state: runs.get(prev)?.state ?? 'fetched', created: false };
      let host: string | null = null;
      if (url !== null) {
        let u: URL;
        try {
          u = new URL(url);
        } catch {
          fail('url-invalid');
        }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') fail('url-invalid');
        if (u.hostname.includes('unreachable')) fail('url-unreachable');
        if (u.hostname === 'localhost' || /^(10|127|192\.168)\./.test(u.hostname)) fail('url-blocked');
        host = u.hostname;
      }
      const id = `mockrun${String(++seq).padStart(4, '0')}`;
      const t = now();
      runs.set(id, {
        id, by: uid, requestId, createdAt: t, expireAt: t + 48 * 3600_000, state: 'hearing', stage: 'analyze', gen: 0, errorCode: null, targetHost: host,
        outline: { title: 'さくら歯科クリニック（架空）', headings: ['診療のご案内', 'お知らせ'], nav: ['ホーム', '診療案内', 'アクセス'], body: '' },
        insights: null, insightsStatus: 'pending', answers: null, brief: null, spentJpy: 0, reservedJpy: 0, execToken: null, leaseUntil: null,
      });
      byRequest.set(requestId, id);
      usage = { ...usage, runs: usage.runs + 1 };
      emitUsage();
      schedule(() => {
        spend(id, 8);
        patch(id, { insightsStatus: 'ok', insights: ['予約の入口がページの下の方にあり、見つけにくい', 'スマホで文字が小さく、横に動かさないと読めない', 'お知らせが古いまま上に残っている'] });
      }, 800);
      return { runId: id, state: 'hearing', created: true };
    },
    async submitHearing({ runId, answers }) {
      const r = own(runId);
      if (r.state !== 'hearing' && r.state !== 'fetched') fail('bad-state');
      const v = validateAnswers(answers);
      if (!v.ok) fail('bad-answers');
      const gen = r.gen + 1;
      patch(runId, { state: 'generating', stage: 'brief', gen, answers: v.answers });
      schedule(() => {
        spend(runId, 12);
        patch(runId, {
          stage: 'variants',
          brief: {
            summary: '予約を増やすための、やさしく信頼できるトップページ', goal: '予約', audience: '近くに住む家族', mustKeep: ['診療時間', 'アクセス'],
            impressions: ['信頼', 'あたたかい'], colorPolicy: 'change', brandColor: null, imagery: 'photo', density: 'glance', device: 'both',
            sections: ['ヒーロー', '診療案内', 'はじめての方へ', 'アクセス'], directions: ['清潔感のあるブルー', '落ち着いたグリーン', '親しみのあるローズ'],
          },
        });
        for (const i of PRESENT_VARIANT_INDEXES) runVariant(runId, i, 0);
      }, 500);
      return { runId, gen };
    },
    async retry({ runId, target }) {
      const r = own(runId);
      if (target === 'variants') {
        const failed = (variants.get(runId) ?? []).filter((v) => v.status === 'failed');
        if (failed.length === 0) fail('bad-state');
        patch(runId, { state: 'generating', errorCode: null });
        for (const v of failed) runVariant(runId, v.index, v.attempt + 1);
        return { runId, gen: r.gen, variants: failed.map((v) => v.index) };
      }
      if (target === 'analyze') {
        patch(runId, { insightsStatus: 'pending' });
        return { runId, gen: r.gen, variants: [] };
      }
      fail('bad-state');
    },
    async remove({ runId }) {
      own(runId);
      runs.delete(runId);
      variants.delete(runId);
      emitRun(runId);
      return { deleted: true };
    },
    watchRun(runId, next) {
      const set = runSubs.get(runId) ?? new Set();
      set.add(next);
      runSubs.set(runId, set);
      schedule(() => next(runs.get(runId) ?? null), 0);
      return () => set.delete(next);
    },
    watchVariants(runId, next) {
      const set = varSubs.get(runId) ?? new Set();
      set.add(next);
      varSubs.set(runId, set);
      schedule(() => next([...(variants.get(runId) ?? [])]), 0);
      return () => set.delete(next);
    },
    watchMonthUsage(monthKey, next) {
      const f = (u: PresentUsageDoc | null) => next(monthKey === presentMonthKey(now()) ? u : null);
      usageSubs.add(f);
      schedule(() => f({ ...usage }), 0);
      return () => usageSubs.delete(f);
    },
    async loadBefore(runId) {
      const r = runs.get(runId);
      return r && r.targetHost ? MOCK_BEFORE : null;
    },
    async loadScreenshot(runId, index) {
      return runs.has(runId) ? mockShot(index) : null;
    },
    async listRecent() {
      // 見本は 1 人だけ（呼び出し側の uid は見ない）
      return [...runs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
    },
  };
}
