/**
 * PRESENT_AI_MODE=mock の固定データ（PRESENT_LIVE_PLAN §9 案 1・AC19）。**架空のサイト・架空の文言だけ**（実在の会社・個人・お客様のデータを入れない）。
 * HTML は script を持たない。mock.ts が CSP meta（PRESENT_BEFORE_CSP。script 不可）を <head> の最初に入れてから返す
 */
import type { PresentArtVariant, PresentBrief, PresentCheck, PresentOutline } from '../../ai/shared/presentContract';

export const MOCK_SITE_TITLE = 'みどり台こども園（架空のサイト）';

export const MOCK_OUTLINE: PresentOutline = {
  title: MOCK_SITE_TITLE,
  headings: ['園のご案内', '一日の流れ', '入園説明会のお知らせ', 'アクセス'],
  nav: ['ホーム', '園について', '入園案内', 'よくある質問', 'お問い合わせ'],
  body: 'みどり台こども園は架空の園です。自然の中でのびのび過ごす保育を大切にしています。入園説明会は毎月第2土曜日に行っています。見学のご予約はお問い合わせフォームから受け付けています。',
};

export const MOCK_BEFORE_HTML = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${MOCK_SITE_TITLE}</title>
<style>body{font-family:sans-serif;margin:0;color:#333;background:#f2f2f2}header{background:#557a3c;color:#fff;padding:10px 16px;font-size:14px}nav{background:#e4e4e4;padding:6px 16px;font-size:12px}main{padding:16px}.box{background:#fff;border:1px solid #ccc;padding:12px;margin-bottom:12px}h1{font-size:18px}h2{font-size:15px}</style></head>
<body><header>みどり台こども園（架空のサイト）</header><nav>ホーム ｜ 園について ｜ 入園案内 ｜ よくある質問 ｜ お問い合わせ</nav>
<main><div class="box"><h1>園のご案内</h1><p>自然の中でのびのび過ごす保育を大切にしています。</p></div>
<div class="box"><h2>入園説明会のお知らせ</h2><p>毎月第2土曜日に行っています。見学のご予約はお問い合わせフォームから。</p></div>
<div class="box"><h2>アクセス</h2><p>（架空の住所）</p></div></main></body></html>`;

/** 3 案の色と方向（案1〜3） */
export const MOCK_TONES = ['#2563eb', '#0f766e', '#c2410c'] as const;
export const MOCK_DIRECTIONS: [string, string, string] = ['清潔感のあるブルーで信頼を伝える', '自然を感じるグリーンで安心を伝える', 'あたたかいオレンジで親しみを伝える'];

/** 2026-12-15 BRF-001@1.3.0: 3 案の「なぜこのデザインにしたか」の見本（架空の園。各 3〜5 文・≤320 字） */
export const MOCK_RATIONALES: [string, string, string] = [
  '今のページの落ち着いた雰囲気を残しつつ、清潔感のあるブルーと広めの余白で情報を整理しました。はじめての保護者の方でも迷わず見学予約までたどり着けるよう、ボタンの位置をそろえています。文字は読みやすい大きさのゴシック体にし、先生や園庭の写真を上部に置いて雰囲気が伝わるようにしました。ページのどこからでも見学予約へ進めるよう、予約ボタンを繰り返し配置しています。',
  '自然を感じるグリーンをベースに、写真を大きく使って園での一日が伝わる構成にしました。やわらかい丸ゴシックで、安心して預けられる園の印象を伝えます。入園説明会の日程は目立つ帯にまとめ、保護者が知りたい情報を上から順に並べました。予約への導線は短くして、迷わず問い合わせできるようにしています。',
  'あたたかいオレンジと手描き風のあしらいで、親しみやすさを大胆に打ち出しました。見出しを大きくし、スマホでもひと目で園の特長が分かるようにしています。写真は表情の分かる大きなものを選び、色数を絞って情報が散らからないようにしました。予約ボタンは画面の下にも固定し、気になった瞬間に押せます。',
];

export const MOCK_BRIEF_BASE: Omit<PresentBrief, 'goal' | 'impressions' | 'imagery' | 'density' | 'device' | 'colorPolicy' | 'brandColor'> = {
  summary: '見学の予約を増やすための、やさしく信頼できるトップページ（架空の園の見本）',
  audience: '近くに住む、はじめて園を探す保護者',
  mustKeep: ['入園説明会の日程', 'アクセス', 'お問い合わせ'],
  sections: ['ヒーロー（見学予約）', '園の特長', '一日の流れ', '入園説明会', 'アクセス'],
  directions: MOCK_DIRECTIONS,
  rationales: MOCK_RATIONALES,
};

export const MOCK_CHECK: PresentCheck = {
  reflects: 'ok',
  concerns: ['見本のため、写真は仮の画像です'],
  unknownFacts: [],
};

/**
 * 0.61.0: 3 案分のアートディレクションの固定値（mock の artDirection が返す形の手本。ルール層を通る値だけ:
 * 英語・CJK なし・許可外の数字なし・引用符なし・案1/案2 は色名と書体の固有名なし・hero は互いに違い案1 は keep-current・typeScale は役割の範囲）
 */
export const MOCK_ART_VARIANTS: [PresentArtVariant, PresentArtVariant, PresentArtVariant] = [
  {
    concept: 'Keep the familiar layout and make it calmer and easier to scan',
    hero: 'keep-current',
    typeScale: '1.2',
    typography: 'rounded gothic for headings, plain gothic for body, generous line height',
    colorUse: 'Use the current main color only for buttons and section labels on a light background',
    imagery: 'Keep existing photos, crop them to a consistent ratio and add soft rounded corners',
    sectionRhythm: 'Short sections with even 64px spacing and one clear call to action per section',
    avoid: ['Dense text blocks', 'Too many competing buttons'],
    refs: ['principles#type-scale', 'roles#resemble'],
  },
  {
    concept: 'A warm split layout that puts the visit booking next to the main photo',
    hero: 'split',
    typeScale: '1.25',
    typography: 'rounded gothic headings with a slightly larger weight contrast',
    colorUse: 'Keep the current main color as a wide band behind key sections and on primary buttons',
    imagery: 'Large photos of daily life paired with short captions',
    sectionRhythm: 'Alternate image and text sections, wider spacing before the booking section',
    avoid: ['Stock photos without people', 'Small tap targets under 44px'],
    refs: ['layouts#first-view', 'roles#middle'],
  },
  {
    concept: 'An oversized headline band with a playful photo mosaic below it',
    hero: 'mosaic',
    typeScale: '1.5',
    typography: 'Zen Maru Gothic for headings with tight tracking, readable gothic for body',
    colorUse: 'Fresh leaf green with a soft cream background and one sunny accent',
    imagery: 'Mosaic of bright candid photos with hand drawn shapes as decoration',
    sectionRhythm: 'Bold full width bands, then compact cards, ending with a large booking panel',
    avoid: ['Thin low contrast text', 'Auto playing carousels'],
    refs: ['layouts#first-view', 'roles#bold', 'personas#storybook'],
  },
];

/** 1 案の HTML（script なし・外部の読み込みなし） */
/** 1208 U4: mock の 1 案の配色（prompts.ts stitchVariantPalette と同じ値。無ければ MOCK_TONES の見本の色） */
export interface MockVariantPalette {
  background: string;
  text: string;
  primary: string;
  onPrimary: string;
}

export function mockVariantHtml(index: number, palette: MockVariantPalette | null = null): string {
  const tone = palette?.primary ?? MOCK_TONES[index % MOCK_TONES.length];
  const heroBg = palette?.background ?? tone;
  const heroInk = palette?.text ?? '#fff';
  const ctaBg = palette ? palette.primary : '#fff';
  const ctaInk = palette ? palette.onPrimary : tone;
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>案${index + 1}（見本）</title>
<script src="https://cdn.tailwindcss.com"></script><script id="tailwind-config">tailwind.config = { darkMode: "class", theme: { extend: { colors: { primary: "${tone}", "surface-container": "#f3f4f6" }, borderRadius: { DEFAULT: "0.5rem" } } } }</script>
<style>body{margin:0;font-family:sans-serif;color:#1f2937}.hero{padding:40px 24px;background:${heroBg};color:${heroInk}}.hero h1{margin:0 0 8px;font-size:28px}.cta{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:999px;background:${ctaBg};color:${ctaInk};font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:24px}.card{border:1px solid #e5e7eb;border-radius:12px;padding:16px}</style></head>
<body><header class="flex items-center gap-3 px-6 py-3 bg-surface-container"><img alt="logo" class="h-10 w-10" src="https://lh3.googleusercontent.com/mock-logo"><span class="material-symbols-outlined">menu</span></header><section class="hero"><img alt="園庭の写真" class="w-full h-64 object-cover rounded" src="https://lh3.googleusercontent.com/mock-hero"><h1>のびのび、自然の中で育つ毎日。</h1><p>${MOCK_DIRECTIONS[index % 3]}（架空の見本 案${index + 1}）</p><a class="cta">見学を予約する</a></section>
<div class="grid"><div class="card h-40 bg-cover" style="background-image: url('https://lh3.googleusercontent.com/mock-bg')">園の特長</div><div class="card">一日の流れ</div><div class="card">入園説明会</div><div class="card">アクセス</div></div></body></html>`;
}

/** 1 案の見える文字（Claude チェックの入力の見本） */
export function mockVisibleText(index: number): string {
  return `のびのび、自然の中で育つ毎日。${MOCK_DIRECTIONS[index % 3]} 見学を予約する 園の特長 一日の流れ 入園説明会 アクセス`;
}
