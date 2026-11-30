// 今のページ（公開ページの HTML＋同じサイトの CSS）から、①一覧で見せる「Before」（sandbox で安全に開ける静的 HTML）と
// ②AI へ送る「構造＋見えている文字」の要約（outline）と「サイト共通部分（ヘッダー・ナビ・フッター・色・書体）」の要約（chrome）と
// ③出力が保つべき「主要な要素」（keyElements）を作る純関数（PRM-DES-002 用。通信しない。取得は snapshot.mjs）。
// HTML パーサーは足さない（依存なし）。字句の目安で読む [INFERENCE] ブラウザの DOM と同じではない
import { colorsInCss, forbiddenOf, parseColor, toHex } from './checks.mjs';

/** 送る量の上限 [TARGET]（根拠: 1 回の入力を 2 万字程度に抑える＝費用と精度。超えた分は「…以下省略」） */
export const SNAPSHOT_LIMITS = {
  mainChars: 9_000, // 対象ページの本体（構造＋文字）
  chromeChars: 3_500, // ヘッダー・ナビ・フッター・色・書体
  listItems: 14, // 1 つのリストで残す項目の数（残りは「…他 N 件」）
  repeatedBlocks: 5, // 同じ形の繰り返し（article＝求人カードなど）で残す数
  selectOptions: 12,
  lineChars: 160,
};
/** Before の画像の上限（data URI で埋め込む。超えたら灰色の枠） */
export const BEFORE_LIMITS = { imageBytes: 400_000, totalImageBytes: 6_000_000 };

const BLOCK = new Set(['div', 'p', 'li', 'ul', 'ol', 'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dl', 'dt', 'dd', 'table', 'tr', 'th', 'td', 'form', 'label', 'figure', 'figcaption', 'fieldset', 'legend', 'tbody', 'thead', 'small', 'picture']);
const LANDMARK = new Set(['header', 'nav', 'main', 'footer', 'section', 'article', 'form', 'aside', 'table', 'dl']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'svg', 'head', 'title', 'option', 'textarea']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** タグの属性の並び（ブラウザと同じく、引用符は = の直後のときだけ値の始まり。href="x")" のような崩れた属性でタグを読み違えない） */
const ATTRS = String.raw`(?:=\s*"[^"]*"|=\s*'[^']*'|[^>])*`;
const TAG_RE = () => new RegExp(String.raw`<(\/?)([a-zA-Z][\w-]*)\b(${ATTRS})>|([^<]+)`, 'g');
const ZW = /[​-‍﻿]/g;
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const clean = (s) => decode(s).replace(ZW, '').replace(/\s+/g, ' ').trim();
const attr = (a, name) => { const m = a.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null; };
const short = (s, n = SNAPSHOT_LIMITS.lineChars) => ([...s].length > n ? `${[...s].slice(0, n).join('')}…` : s);

/**
 * HTML → 行の列 [{ zone: 'chrome'|'main', depth, kind, text, ...印 }]。
 * zone: header / footer 要素、id="header" / id="footer" の中は chrome。kind: landmark / heading / link / button / label / text / img / select / input / more
 */
export function linesOf(html) {
  const src = String(html).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<!doctype[^>]*>/gi, ' ');
  const stack = []; // { tag, zone, landmark, navTop, articleIdx, li, skipped }
  const out = [];
  let buf = '';
  let inline = null; // { kind: 'link'|'button', text }
  let skipDepth = 0;
  let articleCount = 0;
  const zone = () => (stack.some((s) => s.chrome) ? 'chrome' : 'main');
  const depth = () => stack.filter((s) => s.landmark).length;
  const hidden = () => stack.some((s) => s.hide);
  const ctx = () => ({ inFooter: stack.some((s) => s.footer), inForm: stack.some((s) => s.tag === 'form'), inNav: stack.some((s) => s.tag === 'nav'), navLevel: stack.filter((s) => s.tag === 'ul' || s.tag === 'ol').length - (stack.findIndex((s) => s.tag === 'nav') < 0 ? 0 : stack.slice(0, stack.findIndex((s) => s.tag === 'nav')).filter((s) => s.tag === 'ul' || s.tag === 'ol').length), article: stack.find((s) => s.articleIdx)?.articleIdx ?? 0, heading: stack.find((s) => /^h[1-6]$/.test(s.tag))?.tag ?? null });
  // 空・区切りだけ（| や >）の行は送らない
  const push = (kind, text, extra = {}) => { if (hidden()) return; const t = clean(text); if (!['landmark', 'more', 'input'].includes(kind) && !/[\p{L}\p{N}]/u.test(t)) return; out.push({ zone: zone(), depth: depth(), kind, text: short(t), ...ctx(), ...extra }); };
  const flush = () => { if (buf.trim()) { const h = stack.find((s) => /^h[1-6]$/.test(s.tag)); const lab = stack.find((s) => ['th', 'dt', 'legend', 'label'].includes(s.tag)); push(h ? 'heading' : lab ? 'label' : 'text', buf, h ? { level: +h.tag[1] } : {}); } buf = ''; };
  for (const m of src.matchAll(TAG_RE())) {
    const [, close, tagRaw, a = '', text] = m;
    if (text !== undefined) {
      if (skipDepth) continue;
      if (inline) inline.text += text; else buf += text;
      continue;
    }
    const tag = tagRaw.toLowerCase();
    if (SKIP.has(tag)) {
      if (!close && !/\/\s*$/.test(a)) skipDepth++;
      else if (close && skipDepth) skipDepth--;
      continue;
    }
    if (skipDepth) continue;
    if (!close && tag === 'br') { if (inline) inline.text += ' '; else buf += ' '; continue; }
    if (!close && tag === 'img') { const alt = clean(attr(a, 'alt') ?? ''); if (alt) { flush(); push('img', alt, { logo: /logo/i.test(attr(a, 'src') ?? '') || /logo/i.test(attr(a, 'class') ?? '') }); } continue; }
    if (!close && tag === 'input') {
      const type = (attr(a, 'type') ?? 'text').toLowerCase();
      if (type === 'hidden') continue;
      flush();
      push('input', clean(attr(a, 'placeholder') ?? attr(a, 'value') ?? attr(a, 'alt') ?? ''), { inputType: type });
      continue;
    }
    if (VOID.has(tag)) continue;
    if (tag === 'a' || tag === 'button') {
      if (!close) { flush(); inline = { kind: tag === 'a' ? 'link' : 'button', text: '' }; } else if (inline) { const k = inline; inline = null; push(k.kind, k.text); }
      continue;
    }
    if (!BLOCK.has(tag)) continue;
    if (!close) {
      flush();
      const id = attr(a, 'id') ?? '';
      const cls = (attr(a, 'class') ?? '').split(/\s+/).filter(Boolean);
      const isChrome = tag === 'header' || tag === 'footer' || id === 'header' || id === 'footer';
      const entry = { tag, chrome: isChrome, footer: tag === 'footer' || id === 'footer', landmark: LANDMARK.has(tag) };
      if (tag === 'article') { articleCount++; entry.articleIdx = articleCount; if (articleCount > SNAPSHOT_LIMITS.repeatedBlocks) entry.hide = true; }
      if (tag === 'li') {
        const parent = [...stack].reverse().find((s) => s.tag === 'ul' || s.tag === 'ol');
        if (parent) { parent.li = (parent.li ?? 0) + 1; if (parent.li > SNAPSHOT_LIMITS.listItems) entry.hide = true; }
      }
      if (entry.landmark && !entry.hide) push('landmark', '', { tag, name: short([id && `#${id}`, cls[0] && `.${cls[0]}`].filter(Boolean).join(''), 40) });
      stack.push(entry);
    } else {
      flush();
      const i = stack.map((s) => s.tag).lastIndexOf(tag);
      if (i < 0) continue;
      const closed = stack.splice(i);
      const list = closed.find((s) => (s.tag === 'ul' || s.tag === 'ol') && s.li > SNAPSHOT_LIMITS.listItems);
      if (list && !hidden()) push('more', `…他 ${list.li - SNAPSHOT_LIMITS.listItems} 件（同じ形の項目）`);
    }
  }
  flush();
  if (articleCount > SNAPSHOT_LIMITS.repeatedBlocks) out.push({ zone: 'main', depth: 1, kind: 'more', text: `…同じ形の article（カード）が他 ${articleCount - SNAPSHOT_LIMITS.repeatedBlocks} 件（全 ${articleCount} 件）`, inFooter: false, inForm: false, inNav: false, navLevel: 0, article: 0, heading: null });
  // select は option をまとめて 1 行に（上のループでは option を SKIP しているので selectsOf で別に拾う）
  return { lines: out, articles: articleCount, selects: selectsOf(src) };
}

/** <select> ごとに { name, options[] }（option の文字） */
export function selectsOf(html) {
  return [...String(html).matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].map((m) => ({
    name: clean(attr(m[1], 'name') ?? attr(m[1], 'id') ?? ''),
    options: [...m[2].matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)].map((o) => clean(o[1])).filter(Boolean),
  }));
}

const LABEL = { heading: (l) => `${'#'.repeat(l.level ?? 2)} `, link: () => 'リンク: ', button: () => 'ボタン: ', label: () => '項目名: ', img: (l) => (l.logo ? '画像（ロゴ）: ' : '画像: '), input: (l) => `入力欄(${l.inputType}): `, text: () => '', more: () => '' };
/** 行の列 → 読める文字（同じ行の連続は 1 つに。上限で切る） */
export function renderLines(lines, maxChars) {
  const parts = [];
  let len = 0;
  let prev = null;
  let cut = 0;
  for (const l of lines) {
    const s = l.kind === 'landmark' ? `${'  '.repeat(Math.max(0, l.depth))}[${l.tag}${l.name ? ` ${l.name}` : ''}]` : `${'  '.repeat(l.depth)}${LABEL[l.kind]?.(l) ?? ''}${l.text}`;
    if (s === prev) continue;
    prev = s;
    if (len + s.length + 1 > maxChars) { cut++; continue; }
    parts.push(s);
    len += s.length + 1;
  }
  if (cut) parts.push(`…以下省略（上限 ${maxChars} 字。残り ${cut} 行）`);
  return parts.join('\n');
}

/* ---------------- CSS（色・書体） ---------------- */

/** CSS の宣言を { prop, value } で列挙（@font-face は除く） */
function declsOf(css) {
  const body = String(css).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\s*\{[^}]*\}/gi, '');
  const out = [];
  for (const m of body.matchAll(/([\w-]+)\s*:\s*([^;{}]+)/g)) out.push({ prop: m[1].toLowerCase(), value: m[2].trim() });
  return out;
}
/** 色・書体の頻度（サイトらしさの要約）。色は文字色・背景色・線の色で別に数える */
export function styleSummaryOf(css) {
  const count = { text: new Map(), background: new Map(), border: new Map() };
  const fonts = new Map();
  for (const { prop, value } of declsOf(css)) {
    const bucket = prop === 'color' ? 'text' : /^background/.test(prop) ? 'background' : /^border/.test(prop) ? 'border' : null;
    if (bucket) for (const c of colorsInCss(value)) { if (c.a === 0) continue; const h = toHex(c); count[bucket].set(h, (count[bucket].get(h) ?? 0) + 1); }
    if (prop === 'font-family') { const v = value.replace(/!important/i, '').replace(/\s+/g, ' ').trim(); if (v && !/^inherit$/i.test(v)) fonts.set(v, (fonts.get(v) ?? 0) + 1); }
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ value: k, count: v }));
  return { text: top(count.text, 5), background: top(count.background, 6), border: top(count.border, 4), fonts: top(fonts, 3) };
}

/* ---------------- 主要な要素（出力が保つべきもの） ---------------- */

const norm = (s) => String(s ?? '').normalize('NFKC').replace(ZW, '').replace(/\s+/g, '').toLowerCase();
const uniq = (xs) => [...new Set(xs.filter(Boolean))];
const ratio = (n, r) => Math.max(1, Math.ceil(n * r));

/**
 * 今のページの行から「改善版でも残すべき要素」を決める（消毒後の行から作る＝AI が見た文字と同じ）。
 * 規則（評価前に固定・結果を見て緩めない。割合は [TARGET]）:
 *  nav      … ヘッダーのナビの第 1 階層の文字（80% 以上）
 *  filters  … 検索フォームの中の項目名（th / dt / label）と select の名前の代わりに選択肢の先頭（60% 以上）。フォームが無いページは無し
 *  cards    … 同じ形の繰り返し（article）の見出し＝送った求人カードの名前（全部）
 *  entries  … 本体のリンク・ボタンの文字（カード・フォームの外。先頭 20 個の 60% 以上）
 *  cta      … 最も重要なコンバージョンの語（1 つ以上。ctaWords）
 *  footer   … フッターのリンク・文字（50% 以上）
 */
export function keyElementsOf(lines, { ctaWords = [] } = {}) {
  const els = [];
  const add = (id, label, words, minRatio) => { const w = uniq(words.map((x) => x.trim())); if (w.length) els.push({ id, label, words: w, min: minRatio === 'all' ? w.length : ratio(w.length, minRatio) }); };
  add('nav', 'ヘッダーのナビ（第 1 階層）', lines.filter((l) => l.zone === 'chrome' && l.inNav && l.navLevel === 1 && (l.kind === 'link' || l.kind === 'button')).map((l) => l.text), 0.8);
  add('filters', '絞り込みの項目', lines.filter((l) => l.zone === 'main' && l.inForm && l.kind === 'label').map((l) => l.text), 0.6);
  const cardNames = [];
  for (const l of lines) if (l.zone === 'main' && l.article && (l.kind === 'heading' || (l.kind === 'link' && l.heading)) && !cardNames.some((c) => c.article === l.article)) cardNames.push(l);
  add('cards', '求人カード（送った分の名前）', cardNames.map((l) => l.text), 'all');
  add('entries', '本体のリンク・ボタン（探し方の入口）', lines.filter((l) => l.zone === 'main' && !l.article && !l.inForm && (l.kind === 'link' || l.kind === 'button') && [...l.text].length <= 30).map((l) => l.text).slice(0, 20), 0.6);
  add('cta', '応募の導線（q-cv）', ctaWords, 1 / Math.max(1, ctaWords.length));
  add('footer', 'フッター', lines.filter((l) => l.inFooter && ['link', 'text'].includes(l.kind)).map((l) => l.text).slice(0, 6), 0.5);
  return els;
}

/** 出力の画面の文字で、主要な要素が残っているか → { ok, missing:[{ id, found, min, missingWords }] } */
export function keyElementsCheck(text, els) {
  const t = norm(text);
  const results = els.map((e) => { const found = e.words.filter((w) => t.includes(norm(w))); return { id: e.id, label: e.label, found: found.length, min: e.min, total: e.words.length, ok: found.length >= e.min, missingWords: e.words.filter((w) => !t.includes(norm(w))).slice(0, 8) }; });
  return { ok: results.every((r) => r.ok), results };
}

/* ---------------- Before（一覧で開く静的 HTML） ---------------- */

/** Before 用に、スクリプト・追跡・フォームの送信先・外部 URL を消す。CSS は呼び出し側が <style> で差し込む（cssFor(href)） */
export function beforeHtmlOf(html, { cssFor = () => null, imageFor = () => null } = {}) {
  let budget = BEFORE_LIMITS.totalImageBytes;
  const dataUri = (ref) => { const img = imageFor(ref); if (!img || img.bytes > BEFORE_LIMITS.imageBytes || img.bytes > budget) return null; budget -= img.bytes; return img.dataUri; };
  const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAMzMzAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  let h = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|noscript|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed|base|frame)\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '');
  // CSS: <link rel=stylesheet> をその場で <style> に。それ以外の <link> は消す
  h = h.replace(/<link\b([^>]*)>(?:\s*<\/link>)?/gi, (_, a) => {
    if (!/stylesheet/i.test(attr(a, 'rel') ?? '')) return '';
    const css = cssFor(attr(a, 'href') ?? '');
    return css ? `<style>${css}</style>` : '';
  });
  // 属性: on* ・ target ・ xmlns:* ・ srcset・ action を消し、href は # に、src は同じサイトの画像なら data URI
  h = h.replace(new RegExp(String.raw`<([a-zA-Z][\w-]*)\b(${ATTRS})>`, 'g'), (_all, tag, a) => {
    let x = a
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+(?:target|xmlns:[\w-]+|srcset|action|formaction|ping|data-[\w-]+|property|typeof|rel|resource|about)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+href\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' href="#"');
    x = x.replace(/\s+src\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_m, _q, d1, d2, d3) => ` src="${dataUri((d1 ?? d2 ?? d3 ?? '').trim()) ?? PLACEHOLDER}"`);
    x = x.replace(/\sstyle\s*=\s*"([^"]*)"/gi, (_m, s) => ` style="${cssUrls(s, dataUri)}"`);
    return `<${tag}${x}>`;
  });
  h = h.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, a, css) => `<style${a}>${cssUrls(css, dataUri)}</style>`);
  // スクリプトで外す前提の「隠し」（読み込み中の白い幕・動きの初期状態）を戻す。スライダーは先頭だけ
  const OVERRIDE = '<style>body::before{content:none!important;display:none!important}[class*="Anim"],[class*="js-"]{opacity:1!important;visibility:visible!important;transform:none!important}#kv-slider>div:not(:first-child){display:none!important}</style>';
  h = h.replace(/<\/head>/i, `${OVERRIDE}</head>`);
  // 文中の URL（読み込みではないが、残すと外部 URL の検査に掛かる）
  h = h.replace(/https?:\/\/[^\s"'<>)]+/gi, (u) => (/^https?:\/\/www\.w3\.org\//i.test(u) ? u : '#'));
  return h;
}
/** CSS の url() → data URI（同じサイトの画像で上限内）か none。@import・@font-face は消す */
export function cssUrls(css, dataUri) {
  return String(css)
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/@font-face\s*\{[^}]*\}/gi, '')
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, ref) => (/^data:/i.test(ref.trim()) ? m : (() => { const d = dataUri(ref.trim()); return d ? `url("${d}")` : 'none'; })()));
}
/** Before が安全か（checks.mjs の禁止の検査で 0 件。data URI は許す） */
export const beforeForbidden = (html) => forbiddenOf(html);

/* ---------------- まとめ ---------------- */

/**
 * 1 ページ分の要約: { main, chrome, keyElements, stats }。
 * - page = 対象ページ { html, css }、site = サイト共通部分を取るページ（例: トップ。q-brand「既存ページにそろえる」の基準）{ html, css }。省略時は page 自身
 * - sendText(s) は送る前の消毒（redact-real.mjs と同じ部品）。行ごとに掛けてから文字にする（keyElements も消毒後の文字で作る＝AI が見た文字と同じ）
 * - chrome は site のヘッダー・ナビ・フッター（重複行は 1 つ）＋ site の CSS の色・書体。対象ページのヘッダーが site と違えば、その要約も短く添える
 */
export function summarizePage(page, { site = null, sendText = (s) => s, ctaWords = [] } = {}) {
  const redactLines = (ls) => ls.map((l) => ({ ...l, text: sendText(l.text), ...(l.name ? { name: sendText(l.name) } : {}) })); // 文字もランドマーク名（id/class）も消毒
  const own = linesOf(page.html);
  const lines = redactLines(own.lines);
  const siteLines = site ? redactLines(linesOf(site.html).lines) : lines;
  const main = lines.filter((l) => l.zone === 'main');
  const dedupe = (ls) => { const seen = new Set(); return ls.filter((l) => { const k = `${l.kind}|${l.text}|${l.tag ?? ''}`; if (l.kind !== 'landmark' && seen.has(k)) return false; seen.add(k); return true; }); };
  const siteChrome = dedupe(siteLines.filter((l) => l.zone === 'chrome'));
  const ownChrome = dedupe(lines.filter((l) => l.zone === 'chrome'));
  const sameChrome = !site || ownChrome.map((l) => l.text).join('|') === siteChrome.map((l) => l.text).join('|');
  const selectText = own.selects.filter((s) => s.options.length).map((s) => `選択肢（${sendText(s.name) || '名前なし'}）: ${s.options.slice(0, SNAPSHOT_LIMITS.selectOptions).map(sendText).join(' / ')}${s.options.length > SNAPSHOT_LIMITS.selectOptions ? ` …他 ${s.options.length - SNAPSHOT_LIMITS.selectOptions} 件` : ''}`).join('\n');
  const style = styleSummaryOf(site ? site.css : page.css);
  const fmt = (xs) => xs.map((x) => `${x.value}（${x.count}）`).join(', ') || '（読めず）';
  const styleText = [`文字色: ${fmt(style.text)}`, `背景色: ${fmt(style.background)}`, `線の色: ${fmt(style.border)}`, `書体: ${style.fonts.map((f) => sendText(f.value)).join(' ／ ') || '（指定なし）'}`].join('\n');
  const mainText = renderLines(main, SNAPSHOT_LIMITS.mainChars - selectText.length - 1) + (selectText ? `\n${selectText}` : '');
  const ownNote = sameChrome ? '' : `\n[このページの今のヘッダー・フッター（共通部分とずれている）]\n${renderLines(ownChrome, 600)}`;
  const chromeBudget = SNAPSHOT_LIMITS.chromeChars - styleText.length - ownNote.length - 40;
  const chromeText = `${renderLines(siteChrome, Math.max(500, chromeBudget))}${ownNote}\n[よく使われている色と書体（CSS の出現回数）]\n${styleText}`;
  // nav・footer は共通部分（site）から、残りは対象ページから
  const keyElements = [...keyElementsOf(siteLines, { ctaWords }).filter((e) => e.id === 'nav' || e.id === 'footer'), ...keyElementsOf(lines, { ctaWords }).filter((e) => e.id !== 'nav' && e.id !== 'footer')];
  return { main: mainText, chrome: chromeText, keyElements, style, stats: { lines: lines.length, articles: own.articles, selects: own.selects.length, mainChars: mainText.length, chromeChars: chromeText.length, sameChrome } };
}

export const _test = { clean, attr, norm, parseColor };
