/**
 * ライブ提案の通信口の見本実装（メモリの中だけ。外部へ送らない・費用なし）。
 * 使い道: U5 の callable ができる前の画面の開発（dev サーバーで VITE_PRESENT_UI_MOCK=1）と単体テスト。
 * 本番の mock（PRESENT_AI_MODE=mock）はサーバ側（U5 mock.ts）で、画面は presentApi.ts のまま。
 * 架空のサイト・架空の文言だけ（実在の会社・個人のデータを入れない。§9）
 */
import {
  PRESENT_AFTER_CSP,
  PRESENT_FREE_DESIGN_LIMITS,
  PRESENT_PHOTO_UPLOAD_MIME,
  isSetPresentPhotoInput,
  presentFreeDesignOf,
  sniffImageMime,
  validatePresentFreeDesign,
  validatePresentPhotoUsage,
  type PresentPhotoMeta,
  PRESENT_VARIANT_INDEXES,
  isPresentId,
  presentMonthKey,
  presentReferenceUrl,
  presentRunKind,
  presentWantsMobile,
  type PresentMobileDoc,
  isPresentDesignPickDoc,
  validateAnswers,
  validateNewSiteInput,
  validatePresentDesign,
  type PresentBeforeImage,
  type PresentDesignPickDoc,
  type PresentNewSiteDoc,
  type PresentErrorCode,
  type PresentUsageDoc,
  type PresentVariantDoc,
  type PresentVariantIndex,
} from '@/shared/ai/presentContract';
import { presentAnswerHex, resolvePresentVariantPalettes, type PresentVariantPalette } from '@/shared/ai/presentPalette';
import { redactText } from '@/shared/ai/redact';
import { checkAvatarInput } from '@/shared/ai/siteAvatar';
import type { PresentLivePort, PresentRunView } from './presentPort';

export interface MockOptions {
  /** 時間を進める（テストは即時。既定は setTimeout） */
  schedule?: (fn: () => void, ms: number) => void;
  now?: () => number;
  /** 初回に失敗させる案（「残りを作り直す」の確認用） */
  failOnce?: PresentVariantIndex[];
  /** 0.66.0: 初回に失敗させるスマホ案（「スマホ版を作れませんでした」と作り直しの確認用） */
  failMobileOnce?: PresentVariantIndex[];
  uid?: string;
}

/** HttpsError と同じ形（details.code）で投げる */
function fail(code: PresentErrorCode): never {
  throw Object.assign(new Error(code), { code: `functions/failed-precondition`, details: { code } });
}

/** 0.58.0: 見本の Before の画像（合成した PNG。架空のロゴ・写真。実在のサイトの画像ではない） */
const MOCK_IMG = {
  logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAAAoCAIAAAD2TmbPAAAAe0lEQVR42u3awQ0AEBBE0e1GiYpVDE2YbML7cZyTdxO1xmw/W7EKMGDAgAEDBgxYgAVYgAFn7h0wYAEWYAEGDBhwAtjm7gYwYMCAAQN26YBtANsAtgEMGDBgwIC9RXuLBgxYgAUYMOD/gP2LBgwYMGDAGAALsAADBvxaB1ccB1ak6xzXAAAAAElFTkSuQmCC',
  photo1: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAeAAAAEsCAIAAACUnPcNAAAGQElEQVR42u3U100dABBEUaqjCCpxzjjiHHA2DiVsTVuHW3g/oNHoSKeAq11pjq7NAhDoyAkADDQABhqgYKCvzwIQyEADGGgADDRAw0DfmAUgkIEGMNAAGGiAhoG+OQtAIAMNYKABMNAADQN9axaAQAYawEADYKABGgb69iwAgQw0gIEGwEADNAz0nVkAAhloAAMNgIEGaBjou7MABDLQAAYaAAMN0DDQ92YBCGSgAQw0AAYaoGGg788CEMhAAxhoAAw0QMNAP5gFIJCBBjDQABhogIaBfjgLQCADDWCgATDQAA0D/WgWgEAGGsBAA2CgARoG+nQWgEAGGsBAA2CgARoG+vEsAIEMNICBBsBAAzQM9JNZAAIZaAADDYCBBmgY6KezAAQy0AAGGgADDdAw0M9mAQhkoAEMNAAGGqBhoJ/PAhDIQAMYaAAMNEDDQL+YBSCQgQYw0AAYaICGgT6bBSCQgQYw0AAYaICGgX45C0AgAw1goAEw0AANA/1qFoBABhrAQANgoAEaBvr1LACBDDSAgQbAQAM0DPSbWQACGWgAAw2AgQZoGOi3swAEMtAABhoAAw3QMNDvZgEIZKABDDQABhqgYaDfzwIQyEADGGgADDRAw0B/mAUgkIEGMNAAGGiAhoH+OAtAIAMNYKABMNAADQP9aRaAQAYawEADYKABGgb6fBaAQAYawEADYKABGgb68ywAgQw0gIEGwEADNAz0l1kAAhloAAMNgIEGaBjor7MABDLQAAYaAAMN0DDQ32YBCGSgAQw0AAYaoGGgv88CEMhAAxhoAAw0QMNA/5gFIJCBBjDQABhogIaB/jkLQCADDWCgATDQAA0D/WsWgEAGGsBAA2CgARoG+mIWgEAGGsBAA2CgARoG+vcsAIEMNICBBsBAAzQM9J9ZAAIZaAADDYCBBmgY6L+zAAQy0AAGGgADDdAw0P9mAQhkoAEMNAAGGqBhoE8uTi7V8dnxpdKvX7/+1n4DrV+/fv0G2oP169ev30Dr169fv4H2YP369es30B6sX79+A+1A+vXr12+gPVi/fv36DbR+/fr1G2gP1q9fv34D7cH69es30B6sX79+/Vc/0B6gX79+/Zn9Blq/fv36DbQH69evX7+B1q9fv34D7cH69evXb6A9WL9+/QbagfTr16/fQHuwfv369Rto/fr16zfQHqxfv379BtqD9evXb6A9WL9+/foNtAfr169fv4HWr1+/fgPtwfr169dvoPXr16/fQHuwfv369RtoD9avX7+BdiD9+vXrN9AerF+/fv0GWr9+/foNtAfr169fv4H2YP369RtoD9avX79+A+3B+vXr12+g9evXr99Ae7B+/fr1G2j9+vXrN9AerF+/fv0G2oP169dvoB1Iv379+g20B+vXr1//YQPtAfr169ef2W+g9evXr99Ae7B+/fr1G2j9+vXrN9AerF+/fv0G2oP169dvoB1Iv379+g20B+vXr1+/gdavX79+A+3B+vXr12+gPVi/fv0G2oP169ev30B7sH79+vUbaP369es30B6sX79+/QZav379+g20B+vXr1+/gfZg/fr1G2gH0q9fv34D7cH69evXb6D169ev30B7sH79+vUbaA/Wr1+/gfZg/fr16zfQHqxfv379Blq/fv36DbQH69evX7+B1q9fv34D7cH69evXb6A9WL9+/QbagfTr16/fQHuwfv369R820B6gX79+/Zn9Blq/fv36DbQH69evX7+B1q9fv34D7cH69evXb6A9WL9+/QbagfTr16/fQHuwfv369Rto/fr16zfQHqxfv379BtqD9evXb6A9WL9+/foNtAfr169fv4HWr1+/fgPtwfr169dvoPXr16/fQHuwfv369RtoD9avX7+BdiD9+vXrN9AerF+/fv0GWr9+/foNtAfr169fv4H2YP369RtoD9avX79+A+3B+vXr12+g9evXr99Ae7B+/fr1G2j9+vXrN9AerF+/fv0G2oP169dvoB1Iv379+g20B+vXr1//YQPtAfr169ef2W+g9evXr99Ae7B+/fr1G2j9+vXrN9AerF+/fv0G2oP169dvoB1Iv379+g20B+vXr1+/gdavX79+A+3B+vXr12+gPVi/fv0G2oP169ev/8r7/wOG606Z9hCiKQAAAABJRU5ErkJggg==',
  photo2: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAZAAAAEsCAIAAABi1XKVAAAHC0lEQVR42u3QMQ2AAADEwEpEDsIQgRwkoIGE5ZNLOt/Q7vP41HOdn+Lz+fy//Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/oqfm3w+f8XPTT6fv+LnJp/PX/Fzk8/nr/i5yefzV/zc5PP5K35u8vn8FT83+Xz+ip+bfD5/xc9NPp+/4ucmn89f8XOTz+ev+LnJ5/NX/Nzk8/krfm7y+fwVPzf5fP6Kn5t8Pn/Fz00+n7/i5yafz1/xc5PP56/4ucnn81f83OTz+St+bvL5/BU/N/l8/or/Amf1un10lEzDAAAAAElFTkSuQmCC',
};

/** Before の目録（サーバーの imageInventory と同じ形。3 は skip＝After に使わない） */
const MOCK_BEFORE_IMAGES: PresentBeforeImage[] = [
  { id: 0, role: 'logo', w: 160, h: 40, bytes: MOCK_IMG.logo.length },
  { id: 1, role: 'photo', w: 480, h: 300, bytes: MOCK_IMG.photo1.length },
  { id: 2, role: 'photo', w: 400, h: 300, bytes: MOCK_IMG.photo2.length },
  { id: 3, role: 'skip', w: 160, h: 40, bytes: MOCK_IMG.logo.length },
];

const MOCK_BEFORE = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>さくら歯科（架空）</title>
<style>body{font-family:sans-serif;margin:0;color:#333;background:#f4f4f4}header{background:#2b5d8a;color:#fff;padding:12px 16px;display:flex;align-items:center;gap:12px}main{padding:16px}.box{background:#fff;border:1px solid #ccc;padding:12px;margin-bottom:12px}.box img{max-width:100%;height:auto;display:block}</style></head>
<body><header><img data-pid="0" src="${MOCK_IMG.logo}" alt="さくら歯科">さくら歯科クリニック（架空のサイト）</header><main><div class="box"><h1>診療のご案内</h1><img data-pid="1" src="${MOCK_IMG.photo1}" alt="院内"><p>月〜土 9:00-18:00</p></div><div class="box"><h2>お知らせ</h2><img data-pid="2" src="${MOCK_IMG.photo2}" alt="待合室"><p>年末年始の休診について</p><img data-pid="3" src="${MOCK_IMG.logo}" alt="バナー"></div></main></body></html>`;

/**
 * 0.58.0: 見本の After の HTML（サーバーの afterHtml と同じ形: script なし・CSP meta・画像の枠は data-pimg と src="data:,"）。
 * 3 は skip、"" は割り当てなし（どちらもプレースホルダーのまま）。案3 は afterHtml なし（0.58.0 より前の案と同じ＝スクリーンショット表示）
 */
const afterHtmlOf = (i: number, tone: string): string | null => (i === 2 ? null : `<!DOCTYPE html><html lang="ja"><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><meta charset="utf-8"><title>案${i + 1}</title>
<style>.relative{position:relative}body{margin:0;font-family:sans-serif;color:#1f2937}header{display:flex;align-items:center;gap:12px;padding:12px 24px;border-bottom:1px solid #e5e7eb}header img{height:40px;width:auto;object-fit:contain}.hero{display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:center;padding:40px 24px;background:${tone};color:#fff}.hero h1{margin:0 0 8px;font-size:28px}.hero img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:16px;background:#e5e7eb}.cta{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:999px;background:#fff;color:${tone};font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:24px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px}.card img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px;background:#e5e7eb;display:block;margin-bottom:8px}</style></head>
<body><header class="relative" data-hs="1" data-hs-title="予約への導線" data-hs-reason="ご予約のリンクを右上に固定し、どのページを読んでいても探さずに押せるようにしました。はじめて来院を考える方が、迷ったその場で予約に進めるので、途中で離れてしまうことを減らせます。（架空）"><img data-pimg="0" src="data:," alt="logo"><a href="#">ご予約</a></header><section class="hero relative" data-hs="2" data-hs-title="最初に見える約束" data-hs-reason="見出しと予約ボタンを最初の画面に並べ、何をしてほしいかが一目で伝わるようにしました。スマホで開いた方も、下まで読まずに医院の雰囲気と次の行動が分かるので、比べている途中の方の背中を押せます。（架空）"><div><h1>やさしい歯科医療を、毎日の近くに。</h1><p>架空のデザイン案 ${i + 1}（今のサイトの画像）</p><a class="cta" href="#">Web予約</a></div><img data-pimg="1" src="data:," alt=""></section>
<div class="grid"><div class="card relative" data-hs="3" data-hs-title="診療案内を前へ" data-hs-reason="よく見られる診療案内を一番左に置き、迷わずたどり着けるようにしました。症状から自分に合う診療を探したい方が、項目を順に読むだけで内容を確かめられ、安心して予約に進めます。（架空）"><img data-pimg="2" src="data:," alt="">診療案内</div><div class="card"><img data-pimg="1" src="data:," alt="">はじめての方へ</div><div class="card"><img data-pimg="3" src="data:," alt="">アクセス</div><div class="card"><img data-pimg="" src="data:," alt="">お知らせ</div></div></body></html>`);

const variantHtml = (i: number, tone: string, pal: PresentVariantPalette | null = null): string => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>案${i + 1}</title>
<style>body{margin:0;font-family:sans-serif;color:#1f2937}.hero{padding:40px 24px;background:${pal?.background ?? tone};color:${pal?.text ?? '#fff'}}.hero h1{margin:0 0 8px;font-size:28px}.cta{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:999px;background:${pal?.primary ?? '#fff'};color:${pal?.onPrimary ?? tone};font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:24px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px}</style></head>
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
  const failMobileOnce = new Set(opt.failMobileOnce ?? []);
  const runs = new Map<string, PresentRunView>();
  const variants = new Map<string, PresentVariantDoc[]>();
  /** 0.66.0: スマホ案（presentVariants/m{i} の代わり。brief.device が both のときだけ） */
  const mobiles = new Map<string, PresentMobileDoc[]>();
  const byRequest = new Map<string, string>();
  /** 0.66.0: 写真の画像（runId → slot → data URL。presentParts/photo-{slot} の代わり） */
  const photoBytes = new Map<string, Map<number, string>>();
  const runSubs = new Map<string, Set<(r: PresentRunView | null) => void>>();
  const varSubs = new Map<string, Set<(v: PresentVariantDoc[], m: PresentMobileDoc[]) => void>>();
  const usageSubs = new Set<(u: PresentUsageDoc | null) => void>();
  let usage: PresentUsageDoc = { spentJpy: 0, reservedJpy: 0, stitchUnits: 0, runs: 0, byDay: {}, startsByUidHour: {} };
  let seq = 0;

  const emitRun = (id: string) => runSubs.get(id)?.forEach((f) => f(runs.get(id) ?? null));
  const emitVars = (id: string) => varSubs.get(id)?.forEach((f) => f([...(variants.get(id) ?? [])], [...(mobiles.get(id) ?? [])]));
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

  const setMobile = (id: string, m: PresentMobileDoc) => {
    if (!runs.has(id)) return;
    const list = (mobiles.get(id) ?? []).filter((x) => x.index !== m.index);
    mobiles.set(id, [...list, m].sort((a, b) => a.index - b.index));
    emitVars(id);
  };

  /** 0.66.0: スマホ案（サーバと同じ: queued → generating → ready / failed。Claude チェックなし・run の ready は待たない） */
  const runMobile = (id: string, i: PresentVariantIndex, attempt: number) => {
    const base: PresentMobileDoc = {
      by: uid, expireAt: now() + 48 * 3600_000, index: i, status: 'queued', attempt, errorCode: null, execToken: null, leaseUntil: null,
      html: null, afterHtml: null, screenshot: null,
    };
    setMobile(id, base);
    schedule(() => {
      setMobile(id, { ...base, status: 'generating' });
      schedule(() => {
        if (failMobileOnce.has(i) && attempt === 0) {
          setMobile(id, { ...base, status: 'failed', errorCode: 'stitch-failed' });
          return;
        }
        spend(id, 50);
        const tone = TONES[i];
        setMobile(id, { ...base, status: 'ready', html: variantHtml(i, tone), afterHtml: afterHtmlOf(i, tone), screenshot: { mime: 'image/png', bytes: mockShot(i).length, chunks: 1 } });
      }, 1200 + i * 300);
    }, 300);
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
      // 1208 U4: サーバ（prompts.ts stitchVariantPalette）と同じ resolvePresentVariantPalettes（担当者の色 → brief.brandColor → 今のサイトの主色。無ければ見本の色）
      const r = runs.get(id);
      const pick = isPresentDesignPickDoc(r?.designPick) ? r.designPick.primaryColor : null;
      const pal = resolvePresentVariantPalettes({ pick, brandColor: r?.brief?.brandColor ?? null, siteStyle: r?.siteStyle, kind: presentRunKind(r) })?.palettes[i] ?? null;
      const tone = pal?.primary ?? TONES[i];
      setVariant(id, { ...base, status: 'checking', html: variantHtml(i, tone, pal) });
      schedule(() => {
        spend(id, 6);
        setVariant(id, {
          ...base, status: 'ready', html: variantHtml(i, tone, pal), afterHtml: afterHtmlOf(i, tone), checkStatus: 'ok', screenshot: { mime: 'image/png', bytes: mockShot(i).length, chunks: 1 },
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
    async start({ requestId, url, newSite }) {
      if (!isPresentId(requestId)) fail('bad-request');
      const prev = byRequest.get(requestId);
      if (prev) return { runId: prev, state: runs.get(prev)?.state ?? 'fetched', created: false };
      // 0.63.0 新設: URL に "unreachable" を含む参考は読めない扱い（全部読めなければ refs-unreachable）・"nostyle" を含めば色が取れない扱い
      if (newSite !== undefined) {
        if (url !== null) fail('bad-request');
        const chk = validateNewSiteInput(newSite);
        if (!chk.ok) fail('bad-request');
        const references = chk.value.references.flatMap((href) => {
          const r = presentReferenceUrl(href);
          return r ? [{ ...r, ok: !href.includes('unreachable') }] : [];
        });
        if (!references.some((r) => r.ok)) fail('refs-unreachable');
        const doc: PresentNewSiteDoc = { siteType: chk.value.siteType, info: chk.value.info, references, styleFound: !chk.value.references.some((h) => h.includes('nostyle')) };
        const id = `mockrun${String(++seq).padStart(4, '0')}`;
        const t = now();
        runs.set(id, {
          id, by: uid, requestId, createdAt: t, expireAt: t + 48 * 3600_000, state: 'hearing', stage: 'analyze', gen: 0, errorCode: null, targetHost: null,
          outline: null, insights: [], insightsStatus: 'ok', answers: null, brief: null, spentJpy: 0, reservedJpy: 0, execToken: null, leaseUntil: null,
          beforeImages: null, kind: 'new', newSite: doc,
        });
        byRequest.set(requestId, id);
        usage = { ...usage, runs: usage.runs + 1 };
        emitUsage();
        return { runId: id, state: 'hearing', created: true };
      }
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
        // 2026-12-08: 今のページの気づき（analyze）は廃止。サーバと同じく insights [] / ok を最初から入れる（AI も費用も無し）
        insights: [], insightsStatus: 'ok', answers: null, brief: null, spentJpy: 0, reservedJpy: 0, execToken: null, leaseUntil: null,
        beforeImages: host ? MOCK_BEFORE_IMAGES : null,
      });
      byRequest.set(requestId, id);
      usage = { ...usage, runs: usage.runs + 1 };
      emitUsage();
      return { runId: id, state: 'hearing', created: true };
    },
    async submitHearing({ runId, answers, design, freeDesign }) {
      // 0.66.0: サーバ（request.ts presentFreeDesignFor）と同じ: 検査 → redact → trim。空は書かない
      let free: string | null = null;
      if (freeDesign !== undefined) {
        const f = validatePresentFreeDesign(freeDesign);
        if (!f.ok) fail('bad-request');
        free = f.value ? redactText(f.value).trim() || null : null;
      }
      // 1208 U4: サーバ（request.ts presentDesignPickOf）と同じ: 形が違えば bad-request・補足は redact
      let pick: PresentDesignPickDoc | null = null;
      if (design !== undefined) {
        const d = validatePresentDesign(design);
        if (!d.ok) fail('bad-request');
        pick = { primaryColor: d.value.primaryColor, styleNote: d.value.styleNote ? redactText(d.value.styleNote).trim() || null : null };
      }
      const r = own(runId);
      const v = validateAnswers(answers, presentRunKind(r));
      if (!v.ok) fail('bad-answers');
      // サーバと同じ: 案を作った後は同じ回答・同じ design なら何もしない（同じ gen）・違えば answers-locked（2026-12-08）
      if (r.state !== 'hearing' && r.state !== 'fetched') {
        const same = (x: unknown) => JSON.stringify(isPresentDesignPickDoc(x) ? x : null);
        if (JSON.stringify(r.answers) === JSON.stringify(v.answers) && same(r.designPick) === same(pick) && presentFreeDesignOf(r.freeDesign) === free) return { runId, gen: r.gen };
        fail('answers-locked');
      }
      const gen = r.gen + 1;
      patch(runId, { state: 'generating', stage: 'brief', gen, answers: v.answers, ...(pick ? { designPick: pick } : {}), ...(free ? { freeDesign: free } : {}) });
      schedule(() => {
        spend(runId, 12);
        patch(runId, {
          stage: 'variants',
          brief: {
            summary: '予約を増やすための、やさしく信頼できるトップページ', goal: '予約', audience: '近くに住む家族', mustKeep: ['診療時間', 'アクセス'],
            impressions: ['信頼', 'あたたかい'], colorPolicy: 'change', brandColor: presentAnswerHex(v.answers['d2-color']?.text), imagery: 'photo', density: 'glance',
            // 12-17: 重視する画面は回答どおり（サーバの brief と同じ。both のときだけスマホ案を作る）
            device: (['mobile', 'pc', 'both'] as const).find((d) => d === v.answers['d5-device']?.choices?.[0]) ?? 'both',
            sections: ['ヒーロー', '診療案内', 'はじめての方へ', 'アクセス'], directions: ['清潔感のあるブルー', '落ち着いたグリーン', '親しみのあるローズ'],
            // 2026-12-15: 3 案の「なぜこのデザインにしたか」（AI デザイナーの吹き出し・PDF。見本の文）
            rationales: [
              '今のページの雰囲気を残しつつ、清潔感のあるブルーと広めの余白で診療案内を整理しました。見せる順番は「診療時間」「はじめての方へ」「予約」とし、はじめての方でも迷わず予約ボタンにたどり着けます。文字は大きめの読みやすい書体にし、見出しと本文の差をはっきりさせて流し読みでも要点が拾えるようにしました。院内の写真を上部に置いて、はじめての方の不安をやわらげます。予約ボタンは各段落の終わりにも置き、読み終えたその場で進めます。',
              '落ち着いたグリーンを基調に、写真を大きく使って院内の雰囲気が伝わる構成にしました。やわらかな丸みのある書体で、通いやすい安心感を伝えます。診療案内は項目を絞って上から順に並べ、予約までの流れを 3 つの段階に短くしました。写真の上には短い言葉だけを重ね、文字を読まなくても雰囲気が伝わるようにしています。電話と予約ボタンはどの位置からも押せるようにし、迷ったときにすぐ相談できます。',
              '親しみのあるローズを大胆に使い、見出しを大きくして印象に残るページにしました。最初の画面に診療時間と予約をまとめ、ひと目で次の行動が分かる配置です。写真は表情の見えるものを大きく使い、色数はローズと白と灰色の 3 色に抑えて情報が散らからないようにしました。見出しには動きを少しだけ付けて、読み進める楽しさを出しています。予約ボタンは画面の下にも置いて、迷わず進めます。',
            ],
          },
        });
        for (const i of PRESENT_VARIANT_INDEXES) runVariant(runId, i, 0);
        // 0.66.0: both ならスマホ案も 3 つ（それ以外は古いスマホ案を消す。サーバの runBrief と同じ）
        if (presentWantsMobile(runs.get(runId)?.brief)) for (const i of PRESENT_VARIANT_INDEXES) runMobile(runId, i, 0);
        else mobiles.delete(runId);
      }, 500);
      return { runId, gen };
    },
    async retry({ runId, target }) {
      const r = own(runId);
      if (target === 'variants') {
        const failed = (variants.get(runId) ?? []).filter((v) => v.status === 'failed');
        // 0.66.0: 失敗したスマホ案も積み直す。run を generating に戻すのは PC 案を積み直すときだけ（スマホ案だけなら ready のまま）
        const failedM = (mobiles.get(runId) ?? []).filter((m) => m.status === 'failed');
        if (failed.length === 0 && failedM.length === 0) fail('bad-state');
        if (failed.length) patch(runId, { state: 'generating', errorCode: null });
        for (const v of failed) runVariant(runId, v.index, v.attempt + 1);
        for (const m of failedM) runMobile(runId, m.index, m.attempt + 1);
        return { runId, gen: r.gen, variants: failed.map((v) => v.index), ...(failedM.length ? { mobiles: failedM.map((m) => m.index) } : {}) };
      }
      if (target === 'analyze') {
        // サーバと同じ: 積まずに ok（気づき 0 件）で閉じる
        if (r.insightsStatus !== 'ok') patch(runId, { insightsStatus: 'ok', insights: [] });
        return { runId, gen: r.gen, variants: [] };
      }
      fail('bad-state');
    },
    async remove({ runId }) {
      own(runId);
      runs.delete(runId);
      variants.delete(runId);
      mobiles.delete(runId);
      photoBytes.delete(runId);
      emitRun(runId);
      return { deleted: true };
    },
    async setPresentAvatar({ runId, publicId }) {
      own(runId);
      const chk = checkAvatarInput(publicId);
      if (!chk.ok) fail('bad-request');
      const avatar = chk.ok && chk.publicId ? { publicId: chk.publicId, by: 'mock', at: Date.now() } : null;
      patch(runId, { avatar });
      return { avatar };
    },
    async setPhoto(input) {
      // サーバ（photo.ts handleSetPresentPhoto）と同じ順の検査。寸法は測らない（見本は 1200×800 と仮に置く）
      if (!isSetPresentPhotoInput(input)) fail('bad-request');
      const r = own(input.runId);
      if (r.state !== 'fetched' && r.state !== 'hearing') fail('answers-locked');
      const store = photoBytes.get(input.runId) ?? new Map<number, string>();
      let meta: PresentPhotoMeta | null = null;
      if (input.data !== null) {
        const u = validatePresentPhotoUsage(input.usage);
        if (!u.ok || !input.kind) fail('bad-request');
        let bytes: Uint8Array;
        try {
          bytes = Uint8Array.from(atob(input.data), (ch) => ch.charCodeAt(0));
        } catch {
          fail('bad-request');
        }
        const mime = sniffImageMime(bytes);
        // サーバーと同じく WebP だけ（画面は必ず WebP に作り直して送る）
        if (mime !== PRESENT_PHOTO_UPLOAD_MIME || bytes.length > PRESENT_FREE_DESIGN_LIMITS.photoBytes) fail('bad-request');
        meta = { slot: input.slot, kind: input.kind, usage: u.value ? redactText(u.value).trim() : '', mime, w: 1200, h: 800, bytes: bytes.length };
        store.set(input.slot, `data:${mime};base64,${input.data}`);
      } else store.delete(input.slot);
      photoBytes.set(input.runId, store);
      const next = [...(r.photos ?? []).filter((p) => p.slot !== input.slot), ...(meta ? [meta] : [])].sort((a, b) => a.slot - b.slot);
      patch(input.runId, { photos: next.length ? next : undefined });
      return { photos: next };
    },
    async loadPhotos(runId, photos) {
      const store = photoBytes.get(runId);
      const out = new Map<number, string>();
      for (const p of photos) {
        const src = store?.get(p.slot);
        if (src) out.set(p.slot, src);
      }
      return out;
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
      schedule(() => next([...(variants.get(runId) ?? [])], [...(mobiles.get(runId) ?? [])]), 0);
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
    async listRecent(_uid, after) {
      // 見本は 1 人だけ（呼び出し側の uid は見ない）
      return [...runs.values()].sort((a, b) => b.createdAt - a.createdAt).filter((r) => after == null || r.createdAt < after).slice(0, 20);
    },
  };
}
