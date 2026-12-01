/**
 * ライブ提案の PDF の中身（ページごとの HTML 断片）を作る純粋関数（PRESENT_LIVE_PLAN §2 AC6・§7・§8 U7）。
 * - 描画（html2canvas-pro → jsPDF）は presentPdfRender.ts。ここは DOM を使わないので単体テストできる
 * - 文字はすべて esc を通す。画像は先頭のバイトを sniffImageMime で確かめたものだけ data URL にする（§7）
 * - Stitch の HTML は使わない（サンドボックスの iframe は画像にできない。§12）。スクリーンショットが無ければ概要カード
 * - 色・形・書体はデモと同じトークン（src/theme/tokens.ts のライト配色の hex。PDF は CSS 変数を解釈しない描画なので生の値を使う）
 */
import {
  PRESENT_QUESTIONS, PRESENT_SIZE_LIMITS, presentAnswerText, sniffImageMime,
  type PresentAnswers, type PresentBrief, type PresentCheck, type PresentCheckStatus, type PresentOutline, type PresentVariantIndex,
} from '@/shared/ai/presentContract';
import { esc } from '@/features/requirements/aiDraft/proposalV2Format';
import { palette, tokens } from '@/theme/tokens';

/** 1 案（UI が presentVariants と presentBlobs の塊をつないで渡す） */
export interface PresentPdfVariant {
  index: PresentVariantIndex;
  /** 作成できたか（status === 'ready'） */
  ok: boolean;
  /** スクリーンショットの生のバイト（塊をつないだもの）。無ければ null → 概要カード */
  screenshot: Uint8Array | null;
  checkStatus: PresentCheckStatus;
  check: PresentCheck | null;
}

export interface PresentPdfInput {
  /** 表示用のホスト名（URL なしで進めたときは null） */
  targetHost: string | null;
  /** run の作成時刻（epoch ミリ秒）。表紙の日付 */
  createdAt: number;
  outline: PresentOutline | null;
  insights: string[] | null;
  answers: PresentAnswers | null;
  brief: PresentBrief | null;
  /** 3 案（index の順でなくてよい。足りない案は「作成できませんでした」） */
  variants: PresentPdfVariant[];
  /** Before/After で選んだ案。null なら作成できた最初の案 */
  chosenIndex: PresentVariantIndex | null;
  /** 画面でアップロードした今のページのスクリーンショット（サーバへは送らない。§3）。無ければ outline の概要カード */
  beforeImage: Uint8Array | null;
}

/** A4 横を 96dpi の px で（297mm × 210mm） */
export const PDF_PAGE_W_PX = 1123;
export const PDF_PAGE_H_PX = 794;

/** PDF が作れなかったときの文言（AC18。画面は「もう一度」と並べる） */
export const PRESENT_PDF_ERROR_MESSAGE = 'PDFを作成できませんでした。もう一度お試しください。';

const p = palette.light;
const ROOT = 'ppdf-root';

/** バイト列 → base64（大きい画像でも引数の上限を超えないよう塊で変換） */
export function bytesToBase64(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 画像のバイト → data URL。先頭のバイトが PNG / JPEG / WebP でない・空・上限超は null（§7） */
export function imageDataUrl(b: Uint8Array | null | undefined): string | null {
  if (!(b instanceof Uint8Array) || b.length === 0 || b.length > PRESENT_SIZE_LIMITS.imageBytes) return null;
  const mime = sniffImageMime(b);
  return mime ? `data:${mime};base64,${bytesToBase64(b)}` : null;
}

const VARIANT_NAMES = ['案1', '案2', '案3'] as const;
const variantName = (i: PresentVariantIndex) => VARIANT_NAMES[i];

/** ページの体裁（.ppdf-root の中だけに効く。アプリの他の画面へ漏らさない） */
export const PRESENT_PDF_CSS = `
.${ROOT}{position:fixed;left:-20000px;top:0;width:${PDF_PAGE_W_PX}px;pointer-events:none}
.${ROOT} *{box-sizing:border-box;margin:0;padding:0}
.${ROOT} .pg{position:relative;width:${PDF_PAGE_W_PX}px;min-height:${PDF_PAGE_H_PX}px;padding:48px 56px 56px;background:${p.m3Surface};color:${p.ink};font-family:${tokens.font.sans};font-size:14px;line-height:1.7}
.${ROOT} .eyebrow{font-size:12px;font-weight:700;letter-spacing:.12em;color:${p.primary}}
.${ROOT} h1{font-size:44px;font-weight:700;letter-spacing:-.03em;line-height:1.2}
.${ROOT} h2{font-size:28px;font-weight:700;letter-spacing:-.02em;line-height:1.3;margin:4px 0 20px}
.${ROOT} h3{font-size:16px;font-weight:700;margin-bottom:8px}
.${ROOT} .muted{color:${p.muted}}
.${ROOT} .grad{background:${tokens.aiGradient};color:#fff}
.${ROOT} .card{background:${p.surface};border:1px solid ${p.border};border-radius:${tokens.radius.lg}px;padding:20px;box-shadow:${tokens.shadow.sm}}
.${ROOT} .cols{display:flex;gap:20px}
.${ROOT} .cols>*{flex:1;min-width:0}
.${ROOT} .qa{display:flex;flex-direction:column;gap:10px}
.${ROOT} .q{font-size:12px;color:${p.muted};font-weight:500}
.${ROOT} .a{font-size:14px;font-weight:500;word-break:break-word}
.${ROOT} ul{padding-left:1.2em}
.${ROOT} li{margin-bottom:6px;word-break:break-word}
.${ROOT} .shot{width:100%;height:440px;border-radius:${tokens.radius.md}px;border:1px solid ${p.border};background:${p.surfaceContainer};overflow:hidden}
.${ROOT} .shot img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}
.${ROOT} .shot.half{height:520px}
.${ROOT} .outline{padding:20px;display:flex;flex-direction:column;gap:10px}
.${ROOT} .outline .nav{font-size:11px;letter-spacing:.08em;color:${p.muted}}
.${ROOT} .outline .t{font-size:20px;font-weight:700}
.${ROOT} .pill{display:inline-block;padding:2px 12px;border-radius:999px;font-size:12px;font-weight:700}
.${ROOT} .ok{background:${p.successSoft};color:${p.successInk}}
.${ROOT} .partial{background:${p.warningSoft};color:${p.warningInk}}
.${ROOT} .ng{background:${p.dangerSoft};color:${p.dangerInk}}
.${ROOT} .label{display:inline-block;padding:4px 14px;border-radius:${tokens.radius.sm}px;font-size:13px;font-weight:700;margin-bottom:10px}
.${ROOT} .before{background:${p.surfaceContainerHighest};color:${p.ink}}
.${ROOT} .after{background:${p.primary};color:${p.onPrimary}}
.${ROOT} .foot{position:absolute;left:56px;right:56px;bottom:20px;display:flex;justify-content:space-between;font-size:11px;color:${p.muted}}
.${ROOT} .step{display:flex;gap:16px;align-items:flex-start}
.${ROOT} .num{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:700;flex-shrink:0}
`;

const list = (items: readonly string[] | null | undefined, empty: string) =>
  items && items.length ? `<ul>${items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : `<p class="muted">${esc(empty)}</p>`;

/** 画像が無いときの概要カード（今のページ = outline の見出し ／ 案 = 方向性） */
function outlineCard(o: PresentOutline | null, fallback: string): string {
  if (!o) return `<div class="outline"><p class="muted">${esc(fallback)}</p></div>`;
  return `<div class="outline">${o.nav.length ? `<p class="nav">${o.nav.slice(0, 6).map(esc).join('　')}</p>` : ''}<p class="t">${esc(o.title || '（タイトルなし）')}</p>${list(o.headings.slice(0, 8), '見出しは取得できませんでした')}</div>`;
}

const shot = (url: string | null, cls: string, alt: string, fallbackHtml: string) =>
  `<div class="shot ${cls}">${url ? `<img src="${url}" alt="${esc(alt)}">` : fallbackHtml}</div>`;

function checkPill(v: PresentPdfVariant | undefined): string {
  if (!v || !v.ok) return '<span class="pill ng">作成できませんでした</span>';
  if (v.checkStatus !== 'ok' || !v.check) return '<span class="pill partial">AIチェックできませんでした</span>';
  return v.check.reflects === 'ok' ? '<span class="pill ok">要件の反映 ○</span>' : '<span class="pill partial">要件の反映 △</span>';
}

/** 表紙・ヒアリング要約・気づき・3 案・Before/After・AIチェック・次の一歩（AC6 の順）。各要素は 1 ページの HTML */
export function buildPresentPdfPages(input: PresentPdfInput): string[] {
  const byIndex = new Map(input.variants.map((v) => [v.index, v]));
  const variants = ([0, 1, 2] as const).map((i) => ({ i, v: byIndex.get(i) }));
  const site = input.targetHost ?? input.outline?.title ?? '';
  const date = new Date(input.createdAt).toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' });
  const brief = input.brief;
  const pages: string[] = [];

  pages.push(`<div class="grad" style="height:8px;border-radius:4px;width:120px;margin-bottom:40px"></div>
<p class="eyebrow">アフロCMS — AI Web Production Platform</p>
<h1 style="margin-top:16px">Webサイト改善のご提案</h1>
${site ? `<p style="font-size:22px;font-weight:500;margin-top:20px">${esc(site)}</p>` : ''}
<p class="muted" style="margin-top:8px">${esc(date)}</p>
<div class="card" style="margin-top:72px;max-width:640px"><p>ヒアリングの内容から、AI が 3 つのデザイン案を作成しました。<br>今のページとの比較と、AI による確認結果をまとめています。</p></div>`);

  const group = (g: 'requirements' | 'design') => PRESENT_QUESTIONS.filter((q) => q.group === g).map((q) => {
    const a = presentAnswerText(q, input.answers?.[q.id]);
    return `<div><p class="q">${esc(q.text)}</p><p class="a">${a ? esc(a) : '<span class="muted">未回答</span>'}</p></div>`;
  }).join('');
  pages.push(`<p class="eyebrow">HEARING</p><h2>ヒアリング要約</h2>
<div class="cols"><div class="card"><h3>要件</h3><div class="qa">${group('requirements')}</div></div><div class="card"><h3>デザイン</h3><div class="qa">${group('design')}</div></div></div>
${brief?.summary ? `<div class="card" style="margin-top:20px"><h3>AIによる要件整理</h3><p>${esc(brief.summary)}</p></div>` : ''}`);

  pages.push(`<p class="eyebrow">INSIGHTS</p><h2>今のページの気づき</h2>
<div class="cols"><div class="card" style="flex:3">${list(input.insights, 'AIの分析結果はありません')}</div>
<div class="card" style="flex:2"><h3>今のページ</h3>${outlineCard(input.outline, 'URLなしで進めたため、今のページの情報はありません')}</div></div>`);

  for (const { i, v } of variants) {
    const url = v?.ok ? imageDataUrl(v.screenshot) : null;
    const direction = brief?.directions[i] ?? '';
    const fallback = v?.ok
      ? `<div class="outline"><p class="t">${esc(direction || variantName(i))}</p><p class="muted">画面イメージは、当日の「操作して見る」でご確認いただいたものです。</p></div>`
      : '<div class="outline"><p class="muted">この案は作成できませんでした。</p></div>';
    pages.push(`<p class="eyebrow">DESIGN ${i + 1}</p><h2>${variantName(i)}${direction ? `：${esc(direction)}` : ''}</h2>
<div class="cols"><div style="flex:3">${shot(url, '', `${variantName(i)}の画面`, fallback)}</div>
<div class="card" style="flex:1">${checkPill(v)}${v?.ok && v.check?.concerns.length ? `<h3 style="margin-top:14px">気になる点</h3>${list(v.check.concerns, '')}` : ''}</div></div>`);
  }

  const picked = input.chosenIndex !== null ? byIndex.get(input.chosenIndex) : undefined;
  const chosenOk = picked?.ok ? picked : input.variants.filter((v) => v.ok).sort((a, b) => a.index - b.index)[0];
  const beforeUrl = imageDataUrl(input.beforeImage);
  const afterUrl = chosenOk ? imageDataUrl(chosenOk.screenshot) : null;
  const afterName = chosenOk ? variantName(chosenOk.index) : '';
  pages.push(`<p class="eyebrow">BEFORE / AFTER</p><h2>今のページと${afterName ? esc(afterName) : '新しい案'}の比較</h2>
<div class="cols"><div><span class="label before">Before（今のページ）</span>${shot(beforeUrl, 'half', '今のページ', outlineCard(input.outline, 'URLなしで進めたため、今のページの情報はありません'))}</div>
<div><span class="label after">After（${afterName ? esc(afterName) : '新しい案'}）</span>${shot(afterUrl, 'half', `${afterName}の画面`, `<div class="outline"><p class="t">${esc(chosenOk && brief ? brief.directions[chosenOk.index] : '')}</p><p class="muted">${chosenOk ? '画面イメージはありません' : '作成できた案がありません'}</p></div>`)}</div></div>`);

  pages.push(`<p class="eyebrow">AI CHECK</p><h2>AIチェック</h2>
<div class="cols">${variants.map(({ i, v }) => `<div class="card"><h3>${variantName(i)}</h3>${checkPill(v)}${v?.ok && v.checkStatus === 'ok' && v.check ? `<h3 style="margin-top:14px">気になる点</h3>${list(v.check.concerns, '特になし')}<h3 style="margin-top:10px">入力に無い数字・連絡先</h3>${list(v.check.unknownFacts, '特になし')}` : ''}</div>`).join('')}</div>
<p class="muted" style="margin-top:16px;font-size:12px">AI が作成した案です。数字・連絡先・固有名詞は公開前に必ずご確認ください。</p>`);

  const steps = [
    ['案を選んで仕上げる', '選んだ案をもとに、文言・写真・導線を整えて公開します。'],
    ['4か月ごとに自動で改善提案', '4か月ごとに、AI が次の改善案をお届けします。'],
    ['育てるサイトへ', '作って終わりではなく、成果に合わせて少しずつ良くしていきます。'],
  ];
  pages.push(`<p class="eyebrow">NEXT STEP</p><h2>次の一歩</h2>
<div class="qa" style="gap:20px;max-width:760px">${steps.map(([t, d], n) => `<div class="card step"><div class="num grad">${n + 1}</div><div><h3>${esc(t)}</h3><p class="muted">${esc(d)}</p></div></div>`).join('')}</div>
<p style="margin-top:36px;font-size:22px;font-weight:700">4か月ごとに自動で改善提案、<span style="color:${p.primary}">育てるサイト</span>。</p>`);

  return pages.map((body, n) => `<section class="pg">${body}<div class="foot"><span>アフロCMS</span><span>${n + 1} / ${pages.length}</span></div></section>`);
}

/** .ppdf-root の中身全体（style + ページ） */
export function buildPresentPdfHtml(input: PresentPdfInput): string {
  return `<style>${PRESENT_PDF_CSS}</style>${buildPresentPdfPages(input).join('')}`;
}

export const PRESENT_PDF_ROOT_CLASS = ROOT;

/** ファイル名（ライブ提案_ホスト_yyyy-mm-dd.pdf。OS で使えない文字は _） */
export function presentPdfFileName(input: Pick<PresentPdfInput, 'targetHost' | 'createdAt'>): string {
  const d = new Date(input.createdAt).toLocaleDateString('sv-SE');
  return `ライブ提案_${input.targetHost ?? 'URLなし'}_${d}.pdf`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_');
}
